const express = require('express');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const { mutateMuseBalance } = require('../database/ledger');
const { requireTermsAccepted } = require('../middleware/rbac');
const { notifyTalentNewRequest, sendSafeMessage } = require('../bot/notifier');

const router = express.Router();

function generateContractCode() {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `SESSION-${num}`;
}

/**
 * GET /api/bookings
 * Mengambil riwayat kontrak sebagai Client maupun sebagai Talent
 */
router.get('/', requireTermsAccepted, async (req, res) => {
  try {
    const tgId = req.user.telegram_id;
    const result = await query(
      `SELECT c.*, t.stage_name, t.collection, t.photos[1] AS talent_photo,
              t.telegram_id AS talent_tg_id,
              CASE WHEN c.status IN ('confirmed', 'scheduled', 'active', 'paused', 'completed', 'settled')
                   THEN u_t.username ELSE NULL END AS unlocked_talent_username,
              u_c.first_name AS client_name,
              p.name AS package_name, p.duration_minutes,
              r.rating AS review_rating, r.comment AS review_comment
       FROM contracts c
       JOIN talents t ON t.id = c.talent_id
       JOIN users u_t ON u_t.telegram_id = t.telegram_id
       JOIN users u_c ON u_c.telegram_id = c.client_id
       JOIN service_packages p ON p.id = c.package_id
       LEFT JOIN reviews r ON r.contract_id = c.id
       WHERE c.client_id = $1 OR t.telegram_id = $1
       ORDER BY c.created_at DESC
       LIMIT 40`,
      [tgId]
    );

    return res.json({ ok: true, bookings: result.rows });
  } catch (err) {
    console.error('[BOOKINGS GET]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat daftar kontrak.' });
  }
});

/**
 * POST /api/bookings
 * Membuat booking baru, mengunci slot, dan menahan saldo MUSE Credits
 */
router.post('/', requireTermsAccepted, async (req, res) => {
  try {
    const {
      talentId,
      packageId,
      clientNotes = '',
      publicInteraction = false,
      publicationConsent = false,
      consentAccepted = false
    } = req.body;

    if (!consentAccepted) {
      return res.status(400).json({
        ok: false,
        message: 'Anda wajib menyetujui seluruh poin kontrak sesi dan boundaries sebelum checkout.'
      });
    }

    const created = await withTransaction(async (client) => {
      const talentRes = await client.query(
        'SELECT * FROM talents WHERE id = $1 FOR UPDATE',
        [talentId]
      );
      if (talentRes.rowCount === 0) throw new Error('TALENT_NOT_FOUND');
      const talent = talentRes.rows[0];

      if (String(talent.telegram_id) === String(req.user.telegram_id)) {
        throw new Error('SELF_BOOKING_FORBIDDEN');
      }
      if (talent.availability !== 'available') {
        throw new Error('TALENT_UNAVAILABLE');
      }

      const pkgRes = await client.query(
        'SELECT * FROM service_packages WHERE id = $1 AND talent_id = $2 AND is_active = TRUE',
        [packageId, talent.id]
      );
      if (pkgRes.rowCount === 0) throw new Error('PACKAGE_NOT_FOUND');
      const pkg = pkgRes.rows[0];

      if (pkg.is_adult_only && !req.user.is_adult_verified) {
        throw new Error('ADULT_ONLY_PACKAGE');
      }

      const activeCheck = await client.query(
        `SELECT 1 FROM contracts
         WHERE client_id = $1 AND status IN ('requested', 'confirmed', 'active', 'paused')`,
        [req.user.telegram_id]
      );
      if (activeCheck.rowCount >= 2) {
        throw new Error('MAX_ACTIVE_BOOKINGS');
      }

      const contractCode = generateContractCode();
      const expiresAt = new Date(Date.now() + env.REQUEST_TIMEOUT_MINUTES * 60 * 1000);

      if (pkg.price_muse > 0) {
        await mutateMuseBalance(client, {
          telegramId: req.user.telegram_id,
          amount: -pkg.price_muse,
          txType: 'booking_hold',
          referenceId: contractCode,
          description: `Hold saldo kontrak ${contractCode} (${talent.stage_name})`
        });
      }

      const contractRes = await client.query(
        `INSERT INTO contracts (
          contract_code, client_id, talent_id, package_id, status, currency, price,
          boundaries_snapshot, client_notes, public_interaction, publication_consent,
          client_accepted_at, request_expires_at
        ) VALUES ($1, $2, $3, $4, 'requested', 'MUSE', $5, $6, $7, $8, $9, NOW(), $10)
        RETURNING *`,
        [
          contractCode,
          req.user.telegram_id,
          talent.id,
          pkg.id,
          pkg.price_muse,
          talent.boundaries,
          String(clientNotes || '').trim().slice(0, 300) || null,
          Boolean(publicInteraction),
          Boolean(publicationConsent),
          expiresAt
        ]
      );

      return {
        contract: contractRes.rows[0],
        talent,
        pkg
      };
    });

    await notifyTalentNewRequest(
      created.talent.telegram_id,
      created.contract,
      created.pkg.name
    );

    return res.json({
      ok: true,
      contract: created.contract,
      message: `Kontrak ${created.contract.contract_code} terkirim. Menunggu konfirmasi talent.`
    });
  } catch (err) {
    const map = {
      TALENT_NOT_FOUND: 'Talent tidak ditemukan.',
      SELF_BOOKING_FORBIDDEN: 'Anda tidak dapat memesan profil sendiri.',
      TALENT_UNAVAILABLE: 'Talent sedang tidak membuka slot saat ini.',
      PACKAGE_NOT_FOUND: 'Paket layanan tidak tersedia.',
      ADULT_ONLY_PACKAGE: 'Paket ini khusus untuk anggota dewasa (18+) terverifikasi.',
      MAX_ACTIVE_BOOKINGS: 'Anda masih memiliki 2 sesi aktif/menunggu konfirmasi.',
      INSUFFICIENT_MUSE: `Saldo ${env.CURRENCY_NAME} Anda tidak mencukupi.`
    };
    return res.status(400).json({ ok: false, message: map[err.message] || 'Gagal membuat booking.' });
  }
});

/**
 * POST /api/bookings/:id/action
 * Transisi state sesi: cancel | start | pause | resume | complete | stop_safety
 */
router.post('/:id/action', requireTermsAccepted, async (req, res) => {
  try {
    const contractId = req.params.id;
    const { action, reason = '' } = req.body;
    const tgId = String(req.user.telegram_id);

    const updated = await withTransaction(async (client) => {
      const resContract = await client.query(
        `SELECT c.*, t.telegram_id AS talent_tg_id, t.stage_name, p.duration_minutes
         FROM contracts c
         JOIN talents t ON t.id = c.talent_id
         JOIN service_packages p ON p.id = c.package_id
         WHERE c.id = $1 FOR UPDATE`,
        [contractId]
      );
      if (resContract.rowCount === 0) throw new Error('CONTRACT_NOT_FOUND');
      const c = resContract.rows[0];

      const isClient = String(c.client_id) === tgId;
      const isTalent = String(c.talent_tg_id) === tgId;
      if (!isClient && !isTalent && req.user.role !== 'owner') {
        throw new Error('FORBIDDEN');
      }

      if (action === 'cancel') {
        if (!['requested', 'confirmed'].includes(c.status)) {
          throw new Error('CANNOT_CANCEL_ACTIVE');
        }
        await client.query(
          `UPDATE contracts SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
          [c.id]
        );
        if (c.currency === 'MUSE' && c.price > 0) {
          await mutateMuseBalance(client, {
            telegramId: String(c.client_id),
            amount: c.price,
            txType: 'booking_refund',
            referenceId: c.contract_code,
            description: `Pembatalan kontrak ${c.contract_code}`
          });
        }
        return { ...c, status: 'cancelled' };
      }

      if (action === 'start') {
        if (c.status !== 'confirmed') throw new Error('INVALID_STATE');
        const endsAt = new Date(Date.now() + c.duration_minutes * 60 * 1000);
        const r = await client.query(
          `UPDATE contracts
           SET status = 'active', started_at = NOW(), ends_at = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [endsAt, c.id]
        );
        return r.rows[0];
      }

      if (action === 'pause') {
        if (c.status !== 'active') throw new Error('INVALID_STATE');
        const rem = Math.max(0, Math.floor((new Date(c.ends_at).getTime() - Date.now()) / 1000));
        const r = await client.query(
          `UPDATE contracts
           SET status = 'paused', paused_at = NOW(), remaining_seconds = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [rem, c.id]
        );
        return r.rows[0];
      }

      if (action === 'resume') {
        if (c.status !== 'paused') throw new Error('INVALID_STATE');
        const rem = c.remaining_seconds || c.duration_minutes * 60;
        const newEndsAt = new Date(Date.now() + rem * 1000);
        const r = await client.query(
          `UPDATE contracts
           SET status = 'active', paused_at = NULL, ends_at = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [newEndsAt, c.id]
        );
        return r.rows[0];
      }

      if (action === 'complete') {
        if (!['active', 'paused', 'confirmed'].includes(c.status)) {
          throw new Error('INVALID_STATE');
        }
        const r = await client.query(
          `UPDATE contracts
           SET status = 'completed', completed_at = NOW(), updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [c.id]
        );
        return r.rows[0];
      }

      if (action === 'stop_safety') {
        const r = await client.query(
          `UPDATE contracts
           SET status = 'disputed', dispute_reason = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [String(reason || 'Sinyal STOP keselamatan diaktifkan').slice(0, 300), c.id]
        );
        return r.rows[0];
      }

      throw new Error('UNKNOWN_ACTION');
    });

    if (action === 'stop_safety') {
      const targetNotify = String(updated.client_id) === tgId ? updated.talent_tg_id : updated.client_id;
      await sendSafeMessage(
        targetNotify,
        `⚠️ <b>SINYAL STOP AKTIF</b> pada kontrak <code>${updated.contract_code}</code>. Sesi dihentikan sementara untuk peninjauan keselamatan oleh moderasi.`
      );
    }

    return res.json({ ok: true, contract: updated });
  } catch (err) {
    console.error('[BOOKING ACTION]', err.message);
    return res.status(400).json({ ok: false, message: `Aksi gagal: ${err.message}` });
  }
});

/**
 * POST /api/bookings/:id/review
 * Mengirim ulasan opsional untuk kontrak yang telah selesai
 */
router.post('/:id/review', requireTermsAccepted, async (req, res) => {
  try {
    const contractId = req.params.id;
    const { rating, comment = '' } = req.body;
    const numRating = parseInt(rating, 10);

    if (!numRating || numRating < 1 || numRating > 5) {
      return res.status(400).json({ ok: false, message: 'Pilih rating bintang 1 sampai 5.' });
    }

    const contractRes = await query(
      `SELECT id, client_id, talent_id, status FROM contracts WHERE id = $1`,
      [contractId]
    );
    if (contractRes.rowCount === 0) {
      return res.status(404).json({ ok: false, message: 'Kontrak tidak ditemukan.' });
    }
    const c = contractRes.rows[0];

    if (String(c.client_id) !== String(req.user.telegram_id)) {
      return res.status(403).json({ ok: false, message: 'Hanya klien pemesan yang dapat menulis ulasan.' });
    }
    if (!['completed', 'settled'].includes(c.status)) {
      return res.status(400).json({ ok: false, message: 'Ulasan hanya dapat diberikan setelah sesi selesai.' });
    }

    await query(
      `INSERT INTO reviews (contract_id, client_id, talent_id, rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (contract_id) DO UPDATE SET rating = $4, comment = $5`,
      [c.id, req.user.telegram_id, c.talent_id, numRating, String(comment || '').trim().slice(0, 300) || null]
    );

    return res.json({ ok: true, message: 'Terima kasih atas ulasan Anda.' });
  } catch (err) {
    console.error('[BOOKING REVIEW]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menyimpan ulasan.' });
  }
});

module.exports = router;
