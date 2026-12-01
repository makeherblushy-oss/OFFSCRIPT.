const crypto = require('crypto');
const express = require('express');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const {
  holdEscrowMuse,
  releaseEscrowMuse,
  settleEscrowMuse
} = require('../database/ledger');
const { requireTermsAccepted, ACTIVE_RULES_VERSION } = require('../middleware/rbac');
const { notifyTalentNewBooking, sendSafeMessage } = require('../bot/notifier');

const router = express.Router();

function sendError(req, res, statusCode, code, message) {
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

function generateContractCode() {
  const num = crypto.randomInt(100000, 999999);
  return `SESSION-${num}`;
}

async function logContractEvent(client, { contractId, actorId, eventType, fromStatus, toStatus, metadata = {} }) {
  await client.query(
    `INSERT INTO contract_events (contract_id, actor_id, event_type, from_status, to_status, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [contractId, actorId || null, eventType, fromStatus || null, toStatus || null, JSON.stringify(metadata)]
  );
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
              CASE WHEN c.status IN ('confirmed', 'scheduled', 'active', 'paused', 'completed')
                   THEN u_t.username ELSE NULL END AS unlocked_talent_username,
              u_c.first_name AS client_name,
              COALESCE(c.package_snapshot->>'name', p.name) AS package_name,
              COALESCE((c.package_snapshot->>'duration_minutes')::int, p.duration_minutes) AS duration_minutes,
              r.rating AS review_rating, r.comment AS review_comment
       FROM contracts c
       JOIN talents t ON t.id = c.talent_id
       JOIN users u_t ON u_t.telegram_id = t.telegram_id
       JOIN users u_c ON u_c.telegram_id = c.client_id
       JOIN service_packages p ON p.id = c.package_id
       LEFT JOIN reviews r ON r.contract_id = c.id
       WHERE c.client_id = $1 OR t.telegram_id = $1
       ORDER BY c.created_at DESC
       LIMIT 50`,
      [tgId]
    );

    return res.json({ ok: true, bookings: result.rows });
  } catch (err) {
    console.error(`[BOOKINGS GET] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'BOOKINGS_FETCH_FAILED', 'Gagal memuat daftar kontrak.');
  }
});

/**
 * GET /api/bookings/:id
 * Mengambil detail tiket digital, snapshot kontrak, dan log timeline untuk pihak berwenang
 */
router.get('/:id', requireTermsAccepted, async (req, res) => {
  try {
    const contractId = parseInt(req.params.id, 10);
    if (!contractId) return sendError(req, res, 400, 'INVALID_ID', 'ID kontrak tidak valid.');

    const tgId = String(req.user.telegram_id);
    const result = await query(
      `SELECT c.*, t.stage_name, t.collection, t.photos[1] AS talent_photo,
              t.telegram_id AS talent_tg_id, t.timezone AS talent_timezone,
              CASE WHEN c.status IN ('confirmed', 'scheduled', 'active', 'paused', 'completed')
                   THEN u_t.username ELSE NULL END AS unlocked_talent_username,
              u_c.first_name AS client_name,
              COALESCE(c.package_snapshot->>'name', p.name) AS package_name,
              COALESCE((c.package_snapshot->>'duration_minutes')::int, p.duration_minutes) AS duration_minutes,
              r.rating AS review_rating, r.comment AS review_comment
       FROM contracts c
       JOIN talents t ON t.id = c.talent_id
       JOIN users u_t ON u_t.telegram_id = t.telegram_id
       JOIN users u_c ON u_c.telegram_id = c.client_id
       JOIN service_packages p ON p.id = c.package_id
       LEFT JOIN reviews r ON r.contract_id = c.id
       WHERE c.id = $1`,
      [contractId]
    );

    if (result.rowCount === 0) {
      return sendError(req, res, 404, 'CONTRACT_NOT_FOUND', 'Tiket kontrak tidak ditemukan.');
    }

    const contract = result.rows[0];
    const isStaff = ['owner', 'manager', 'moderator'].includes(req.user.role);
    if (String(contract.client_id) !== tgId && String(contract.talent_tg_id) !== tgId && !isStaff) {
      return sendError(req, res, 403, 'FORBIDDEN', 'Anda tidak memiliki akses ke kontrak ini.');
    }

    const eventsRes = await query(
      `SELECT id, event_type, from_status, to_status, metadata, created_at
       FROM contract_events
       WHERE contract_id = $1
       ORDER BY created_at ASC`,
      [contractId]
    );

    return res.json({
      ok: true,
      contract,
      events: eventsRes.rows,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    console.error(`[BOOKING DETAIL] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'BOOKING_DETAIL_FAILED', 'Gagal memuat detail tiket.');
  }
});

/**
 * POST /api/bookings
 * Membuat booking baru, mengunci snapshot paket & boundaries, dan menahan saldo escrow MUSE
 */
router.post('/', requireTermsAccepted, async (req, res) => {
  try {
    const {
      talentId,
      packageId,
      scheduledStartAt = null,
      clientNotes = '',
      publicInteraction = false,
      publicationConsent = false,
      consentAccepted = false
    } = req.body;

    if (!consentAccepted) {
      return sendError(
        req,
        res,
        400,
        'CONSENT_REQUIRED',
        'Setujui seluruh poin kontrak sesi dan boundaries sebelum melanjutkan.'
      );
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
      if (!talent.is_approved || talent.vacation_mode || talent.availability !== 'available') {
        throw new Error('TALENT_UNAVAILABLE');
      }

      const blockRes = await client.query(
        `SELECT 1 FROM blocked_users
         WHERE (blocker_id = $1 AND blocked_id = $2)
            OR (blocker_id = $2 AND blocked_id = $1)`,
        [req.user.telegram_id, talent.telegram_id]
      );
      if (blockRes.rowCount > 0) {
        throw new Error('INTERACTION_BLOCKED');
      }

      const talentLoadRes = await client.query(
        `SELECT COUNT(*)::int AS active_count
         FROM contracts
         WHERE talent_id = $1 AND status IN ('confirmed', 'scheduled', 'active', 'paused')`,
        [talent.id]
      );
      if (talentLoadRes.rows[0].active_count >= (talent.max_concurrent_sessions || 1)) {
        throw new Error('TALENT_CAPACITY_FULL');
      }

      const pkgRes = await client.query(
        `SELECT * FROM service_packages
         WHERE id = $1 AND talent_id = $2 AND is_active = TRUE AND is_approved = TRUE`,
        [packageId, talent.id]
      );
      if (pkgRes.rowCount === 0) throw new Error('PACKAGE_NOT_FOUND');
      const pkg = pkgRes.rows[0];

      if (pkg.is_adult_only && !req.user.is_adult_verified) {
        throw new Error('ADULT_ONLY_PACKAGE');
      }

      const activeCheck = await client.query(
        `SELECT COUNT(*)::int AS total FROM contracts
         WHERE client_id = $1 AND status IN ('requested', 'reschedule_proposed', 'confirmed', 'scheduled', 'active', 'paused')`,
        [req.user.telegram_id]
      );
      if (activeCheck.rows[0].total >= 2) {
        throw new Error('MAX_ACTIVE_BOOKINGS');
      }

      const contractCode = generateContractCode();
      const expiresAt = new Date(Date.now() + env.REQUEST_TIMEOUT_MINUTES * 60 * 1000);
      const parsedStart = scheduledStartAt ? new Date(scheduledStartAt) : null;
      if (parsedStart && Number.isNaN(parsedStart.getTime())) {
        throw new Error('INVALID_SCHEDULE_TIME');
      }

      const packageSnapshot = {
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        deliverables: pkg.deliverables || [],
        exclusions: pkg.exclusions || [],
        duration_minutes: pkg.duration_minutes,
        price_muse: pkg.price_muse
      };

      const hasCharge = pkg.price_muse > 0;
      if (hasCharge) {
        await holdEscrowMuse(client, {
          telegramId: req.user.telegram_id,
          amount: pkg.price_muse,
          contractCode,
          idempotencyKey: `hold:${contractCode}`
        });
      }

      const contractRes = await client.query(
        `INSERT INTO contracts (
          contract_code, client_id, talent_id, package_id, status, payment_status,
          currency, price, package_snapshot, boundaries_snapshot, rules_version,
          client_notes, public_interaction, publication_consent,
          client_accepted_at, request_expires_at, scheduled_start_at
        ) VALUES ($1, $2, $3, $4, 'requested', $5, 'MUSE', $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12, NOW(), $13, $14)
        RETURNING *`,
        [
          contractCode,
          req.user.telegram_id,
          talent.id,
          pkg.id,
          hasCharge ? 'held' : 'unpaid',
          pkg.price_muse,
          JSON.stringify(packageSnapshot),
          JSON.stringify(talent.boundaries || {}),
          ACTIVE_RULES_VERSION,
          String(clientNotes || '').trim().slice(0, 300) || null,
          Boolean(publicInteraction),
          Boolean(publicationConsent),
          expiresAt,
          parsedStart
        ]
      );

      const newContract = contractRes.rows[0];
      await logContractEvent(client, {
        contractId: newContract.id,
        actorId: req.user.telegram_id,
        eventType: 'booking_requested',
        fromStatus: null,
        toStatus: 'requested',
        metadata: { price: pkg.price_muse, packageName: pkg.name }
      });

      await client.query(
        `INSERT INTO notification_jobs (dedupe_key, recipient_telegram_id, event_type, payload)
         VALUES ($1, $2, 'booking_requested', $3::jsonb)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          `booking_requested:${contractCode}`,
          talent.telegram_id,
          JSON.stringify({ contractCode, packageName: pkg.name, price: pkg.price_muse })
        ]
      );

      return { contract: newContract, talent, pkg };
    });

    await notifyTalentNewBooking(
      created.talent.telegram_id,
      created.contract,
      req.user.first_name || req.user.username || 'Member',
      created.pkg.name
    );

    return res.json({
      ok: true,
      contract: created.contract,
      message: `${created.contract.contract_code} terkirim · Menunggu konfirmasi Cast.`
    });
  } catch (err) {
    const map = {
      TALENT_NOT_FOUND: 'Cast tidak ditemukan.',
      SELF_BOOKING_FORBIDDEN: 'Tidak dapat memesan profil sendiri.',
      TALENT_UNAVAILABLE: 'Cast sedang tidak membuka slot saat ini.',
      TALENT_CAPACITY_FULL: 'Kapasitas sesi aktif Cast sedang penuh.',
      INTERACTION_BLOCKED: 'Interaksi dengan Cast ini tidak tersedia.',
      PACKAGE_NOT_FOUND: 'Paket layanan tidak tersedia.',
      ADULT_ONLY_PACKAGE: 'Paket ini khusus untuk anggota terverifikasi 18+.',
      MAX_ACTIVE_BOOKINGS: 'Batas maksimal 2 sesi aktif/menunggu konfirmasi telah tercapai.',
      INVALID_SCHEDULE_TIME: 'Format jadwal tidak valid.',
      INSUFFICIENT_MUSE: `Saldo ${env.CURRENCY_NAME} tersedia tidak mencukupi.`
    };
    const code = map[err.message] ? err.message : 'BOOKING_CREATE_FAILED';
    const msg = map[err.message] || 'Gagal membuat reservasi.';
    return sendError(req, res, 400, code, msg);
  }
});

/**
 * POST /api/bookings/:id/action
 * State machine sesi: cancel | reschedule | confirm_change | start | pause | resume | complete | stop_safety
 */
router.post('/:id/action', requireTermsAccepted, async (req, res) => {
  try {
    const contractId = parseInt(req.params.id, 10);
    const { action, reason = '', proposedStartAt = null } = req.body;
    const tgId = String(req.user.telegram_id);

    const updated = await withTransaction(async (client) => {
      const resContract = await client.query(
        `SELECT c.*, t.telegram_id AS talent_tg_id, t.stage_name,
                COALESCE((c.package_snapshot->>'duration_minutes')::int, p.duration_minutes) AS duration_minutes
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
      const isOwner = ['owner', 'manager'].includes(req.user.role);
      if (!isClient && !isTalent && !isOwner) {
        throw new Error('FORBIDDEN');
      }

      if (action === 'cancel') {
        if (!['requested', 'reschedule_proposed', 'confirmed', 'scheduled'].includes(c.status)) {
          throw new Error('CANNOT_CANCEL_ACTIVE');
        }

        const shouldRefund = c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held';
        const r = await client.query(
          `UPDATE contracts
           SET status = 'cancelled',
               payment_status = $2,
               cancel_reason = $3,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [c.id, shouldRefund ? 'refunded' : c.payment_status, String(reason || 'Dibatalkan pengguna').slice(0, 200)]
        );

        if (shouldRefund) {
          await releaseEscrowMuse(client, {
            telegramId: c.client_id,
            amount: c.price,
            contractCode: c.contract_code,
            reason: 'Pembatalan reservasi sebelum sesi berjalan',
            idempotencyKey: `cancel_refund:${c.contract_code}`
          });
        }

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'booking_cancelled',
          fromStatus: c.status,
          toStatus: 'cancelled',
          metadata: { refunded: shouldRefund, reason }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      if (action === 'reschedule') {
        if (!['requested', 'confirmed', 'scheduled'].includes(c.status)) {
          throw new Error('INVALID_STATE');
        }
        const nextDate = new Date(proposedStartAt);
        if (!proposedStartAt || Number.isNaN(nextDate.getTime())) {
          throw new Error('INVALID_SCHEDULE_TIME');
        }

        const payload = {
          proposedBy: tgId,
          proposedStartAt: nextDate.toISOString(),
          note: String(reason || '').trim().slice(0, 200)
        };
        const newExpiry = new Date(Date.now() + env.REQUEST_TIMEOUT_MINUTES * 60 * 1000);

        const r = await client.query(
          `UPDATE contracts
           SET status = 'reschedule_proposed',
               reschedule_payload = $2::jsonb,
               request_expires_at = $3,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [c.id, JSON.stringify(payload), newExpiry]
        );

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'reschedule_proposed',
          fromStatus: c.status,
          toStatus: 'reschedule_proposed',
          metadata: payload
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      if (action === 'confirm_change') {
        if (c.status !== 'reschedule_proposed' || !c.reschedule_payload) {
          throw new Error('INVALID_STATE');
        }
        if (String(c.reschedule_payload.proposedBy) === tgId) {
          throw new Error('CANNOT_CONFIRM_OWN_PROPOSAL');
        }

        const r = await client.query(
          `UPDATE contracts
           SET status = 'confirmed',
               scheduled_start_at = $2,
               reschedule_payload = NULL,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [c.id, c.reschedule_payload.proposedStartAt]
        );

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'reschedule_confirmed',
          fromStatus: 'reschedule_proposed',
          toStatus: 'confirmed',
          metadata: { confirmedStartAt: c.reschedule_payload.proposedStartAt }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      if (action === 'start') {
        if (!['confirmed', 'scheduled'].includes(c.status)) throw new Error('INVALID_STATE');
        const endsAt = new Date(Date.now() + c.duration_minutes * 60 * 1000);
        const r = await client.query(
          `UPDATE contracts
           SET status = 'active', started_at = NOW(), ends_at = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [endsAt, c.id]
        );

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'session_started',
          fromStatus: c.status,
          toStatus: 'active',
          metadata: { endsAt: endsAt.toISOString() }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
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

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'session_paused',
          fromStatus: 'active',
          toStatus: 'paused',
          metadata: { remainingSeconds: rem }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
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

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'session_resumed',
          fromStatus: 'paused',
          toStatus: 'active',
          metadata: { newEndsAt: newEndsAt.toISOString() }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      if (action === 'complete') {
        if (!['active', 'paused', 'confirmed'].includes(c.status)) {
          throw new Error('INVALID_STATE');
        }

        const shouldSettle = c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held';
        const r = await client.query(
          `UPDATE contracts
           SET status = 'completed',
               payment_status = $2,
               completed_at = NOW(),
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [c.id, shouldSettle ? 'settled' : c.payment_status]
        );

        if (shouldSettle) {
          await settleEscrowMuse(client, {
            clientId: c.client_id,
            talentTelegramId: c.talent_tg_id,
            totalAmount: c.price,
            talentPayoutAmount: c.price,
            contractCode: c.contract_code,
            idempotencyKey: `settle:${c.contract_code}`
          });
        }

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'session_completed',
          fromStatus: c.status,
          toStatus: 'completed',
          metadata: { settled: shouldSettle, payout: c.price }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      if (action === 'stop_safety') {
        const cleanReason = String(reason || 'Sinyal STOP keselamatan diaktifkan').slice(0, 300);
        const r = await client.query(
          `UPDATE contracts
           SET status = 'disputed', dispute_reason = $1, updated_at = NOW()
           WHERE id = $2 RETURNING *`,
          [cleanReason, c.id]
        );

        await client.query(
          `INSERT INTO disputes (contract_id, opened_by, reason, status)
           VALUES ($1, $2, $3, 'open')
           ON CONFLICT (contract_id) DO NOTHING`,
          [c.id, req.user.telegram_id, cleanReason]
        );

        await logContractEvent(client, {
          contractId: c.id,
          actorId: req.user.telegram_id,
          eventType: 'safety_stop_triggered',
          fromStatus: c.status,
          toStatus: 'disputed',
          metadata: { reason: cleanReason }
        });

        return { ...r.rows[0], talent_tg_id: c.talent_tg_id, stage_name: c.stage_name };
      }

      throw new Error('UNKNOWN_ACTION');
    });

    if (action === 'cancel') {
      const targetNotify = String(updated.client_id) === tgId ? updated.talent_tg_id : updated.client_id;
      await sendSafeMessage(
        targetNotify,
        `<b>RESERVASI DIBATALKAN</b>  ·  <code>${updated.contract_code}</code>\n\nKontrak sesi telah dibatalkan sebelum dimulai.`
      );
    }

    if (action === 'complete') {
      const targetNotify = String(updated.client_id) === tgId ? updated.talent_tg_id : updated.client_id;
      await sendSafeMessage(
        targetNotify,
        `<b>SESI SELESAI</b>  ·  <code>${updated.contract_code}</code>\n\nKontrak sesi telah ditutup. Terima kasih telah menjaga etika interaksi di ${env.AGENCY_NAME}.`
      );
    }

    if (action === 'stop_safety') {
      const targetNotify = String(updated.client_id) === tgId ? updated.talent_tg_id : updated.client_id;
      await sendSafeMessage(
        targetNotify,
        `<b>SAFETY STOP</b>  ·  <code>${updated.contract_code}</code>\n\nSesi dihentikan sementara dan diteruskan ke tim moderasi untuk peninjauan.`
      );
    }

    return res.json({ ok: true, contract: updated });
  } catch (err) {
    console.error(`[BOOKING ACTION] [${req.requestId}]`, err.message);
    return sendError(req, res, 400, err.message || 'BOOKING_ACTION_FAILED', `Aksi gagal: ${err.message}`);
  }
});

/**
 * POST /api/bookings/:id/review
 * Mengirim ulasan terverifikasi (maksimal 1 per sesi selesai)
 */
router.post('/:id/review', requireTermsAccepted, async (req, res) => {
  try {
    const contractId = parseInt(req.params.id, 10);
    const { rating, comment = '' } = req.body;
    const numRating = parseInt(rating, 10);

    if (!numRating || numRating < 1 || numRating > 5) {
      return sendError(req, res, 400, 'INVALID_RATING', 'Pilih penilaian 1 hingga 5.');
    }

    const contractRes = await query(
      `SELECT id, client_id, talent_id, status FROM contracts WHERE id = $1`,
      [contractId]
    );
    if (contractRes.rowCount === 0) {
      return sendError(req, res, 404, 'CONTRACT_NOT_FOUND', 'Kontrak tidak ditemukan.');
    }
    const c = contractRes.rows[0];

    if (String(c.client_id) !== String(req.user.telegram_id)) {
      return sendError(req, res, 403, 'FORBIDDEN', 'Hanya klien pemesan yang dapat memberikan ulasan.');
    }
    if (c.status !== 'completed') {
      return sendError(req, res, 400, 'SESSION_NOT_COMPLETED', 'Ulasan tersedia setelah sesi selesai.');
    }

    await query(
      `INSERT INTO reviews (contract_id, client_id, talent_id, rating, comment)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (contract_id) DO UPDATE SET rating = $4, comment = $5`,
      [c.id, req.user.telegram_id, c.talent_id, numRating, String(comment || '').trim().slice(0, 300) || null]
    );

    return res.json({ ok: true, message: 'Ulasan tersimpan.' });
  } catch (err) {
    console.error(`[BOOKING REVIEW] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'REVIEW_SAVE_FAILED', 'Gagal menyimpan ulasan.');
  }
});

module.exports = router;
