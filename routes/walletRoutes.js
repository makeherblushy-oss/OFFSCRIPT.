const express = require('express');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const {
  getBusinessDateString,
  mutateMuseBalance,
  claimDailyMuse,
  redeemPromoCode
} = require('../database/ledger');
const { requireTermsAccepted, requireEligibleMember } = require('../middleware/rbac');
const { notifyTalentGiftReceived } = require('../bot/notifier');

const router = express.Router();

function sendError(req, res, statusCode, code, message) {
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

/**
 * GET /api/wallet
 * Mengambil saldo available & reserved terkini + riwayat ledger terfilter
 */
router.get('/', requireTermsAccepted, async (req, res) => {
  try {
    const { type, limit = 30 } = req.query;
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);

    const params = [req.user.telegram_id];
    let filterSql = '';
    if (type && type !== 'all') {
      params.push(String(type));
      filterSql = `AND tx_type = $${params.length}`;
    }
    params.push(safeLimit);

    const ledgerRes = await query(
      `SELECT id, tx_group_id, balance_type, amount, balance_after, tx_type, reference_id, description, created_at
       FROM wallet_ledger
       WHERE telegram_id = $1 ${filterSql}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params
    );

    const todayDate = getBusinessDateString(new Date());
    const claimedToday = req.user.last_daily_claim_date === todayDate;

    return res.json({
      ok: true,
      balance: req.user.muse_balance,
      reservedBalance: req.user.reserved_balance || 0,
      currencySymbol: env.CURRENCY_SYMBOL,
      lastDailyClaim: req.user.last_daily_claim,
      lastDailyClaimDate: req.user.last_daily_claim_date,
      todayBusinessDate: todayDate,
      canClaimDaily: !claimedToday,
      dailyRewardAmount: env.DAILY_CLAIM_MUSE,
      history: ledgerRes.rows
    });
  } catch (err) {
    console.error(`[WALLET GET] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'WALLET_FETCH_FAILED', 'Gagal memuat data dompet.');
  }
});

/**
 * POST /api/wallet/daily (dan alias /check-in)
 * Klaim reward harian MUSE berbasis tanggal kalender klub
 */
async function handleDailyClaim(req, res) {
  try {
    const result = await claimDailyMuse(req.user.telegram_id);
    return res.json({
      ok: true,
      balance: result.balance,
      reservedBalance: result.reservedBalance,
      added: env.DAILY_CLAIM_MUSE,
      canClaimDaily: false,
      message: `Berhasil klaim +${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL}!`
    });
  } catch (err) {
    if (err.message === 'DAILY_ALREADY_CLAIMED') {
      return sendError(
        req,
        res,
        429,
        'DAILY_ALREADY_CLAIMED',
        'Reward check-in hari ini sudah diklaim. Kembali lagi besok.'
      );
    }
    console.error(`[WALLET DAILY] [${req.requestId}]`, err.message);
    return sendError(req, res, 400, 'DAILY_CLAIM_FAILED', 'Gagal memproses klaim harian.');
  }
}

router.post('/daily', requireTermsAccepted, handleDailyClaim);
router.post('/check-in', requireTermsAccepted, handleDailyClaim);

/**
 * POST /api/wallet/promo (dan alias /redeem)
 * Tukar kode promo untuk mendapatkan bonus MUSE Credits
 */
async function handlePromoRedeem(req, res) {
  try {
    const { code } = req.body;
    const result = await redeemPromoCode(req.user.telegram_id, code);
    return res.json({
      ok: true,
      balance: result.balance,
      reservedBalance: result.reservedBalance,
      entry: result.entry,
      message: result.entry.description
    });
  } catch (err) {
    const map = {
      EMPTY_CODE: 'Masukkan kode promo terlebih dahulu.',
      PROMO_NOT_FOUND: 'Kode promo tidak ditemukan.',
      PROMO_INACTIVE: 'Kode promo sudah tidak aktif.',
      PROMO_EXPIRED: 'Masa berlaku kode promo telah habis.',
      PROMO_QUOTA_EXCEEDED: 'Kuota kode promo sudah terpenuhi.',
      PROMO_ALREADY_REDEEMED: 'Anda sudah pernah menukarkan kode promo ini.'
    };
    const code = map[err.message] ? err.message : 'PROMO_REDEEM_FAILED';
    const msg = map[err.message] || 'Gagal menukarkan kode promo.';
    return sendError(req, res, 400, code, msg);
  }
}

router.post('/promo', requireTermsAccepted, handlePromoRedeem);
router.post('/redeem', requireTermsAccepted, handlePromoRedeem);

/**
 * GET /api/wallet/gifts
 * Mengambil katalog Animated Gift yang aktif beserta poster fallback
 */
router.get('/gifts', requireTermsAccepted, async (req, res) => {
  try {
    const giftsRes = await query(
      `SELECT id, name, category, webm_url, poster_url, asset_version, price_muse, price_stars, is_fullscreen
       FROM gifts
       WHERE is_active = TRUE
       ORDER BY price_muse ASC, id ASC`
    );

    return res.json({ ok: true, gifts: giftsRes.rows });
  } catch (err) {
    console.error(`[WALLET GIFTS] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'GIFTS_FETCH_FAILED', 'Gagal memuat katalog gift.');
  }
});

/**
 * POST /api/wallet/gifts/send
 * Mengirim Animated Gift ke talent secara atomik dengan idempotency & block check
 */
router.post('/gifts/send', requireEligibleMember, async (req, res) => {
  try {
    const {
      giftId,
      talentId,
      contractId = null,
      message = '',
      isPublic = false
    } = req.body;

    const cleanMessage = String(message || '').trim().slice(0, 180);
    const rawIdemKey = req.headers['idempotency-key'] || req.body.idempotencyKey;
    const idempotencyKey = rawIdemKey
      ? `gift:${req.user.telegram_id}:${String(rawIdemKey).slice(0, 80)}`
      : null;

    const txData = await withTransaction(async (client) => {
      // Cek replay idempotency jika key dikirim klien
      if (idempotencyKey) {
        const existingTx = await client.query(
          `SELECT gt.*, g.name AS gift_name, g.category, g.webm_url, g.poster_url, g.price_muse, g.is_fullscreen,
                  t.stage_name, t.telegram_id AS talent_tg_id
           FROM gift_transactions gt
           JOIN gifts g ON g.id = gt.gift_id
           JOIN talents t ON t.id = gt.talent_id
           WHERE gt.idempotency_key = $1`,
          [idempotencyKey]
        );
        if (existingTx.rowCount > 0) {
          const row = existingTx.rows[0];
          const userSnap = await client.query(
            'SELECT muse_balance, reserved_balance FROM users WHERE telegram_id = $1',
            [req.user.telegram_id]
          );
          return {
            replay: true,
            balance: userSnap.rows[0].muse_balance,
            reservedBalance: userSnap.rows[0].reserved_balance,
            gift: {
              id: row.gift_id,
              name: row.gift_name,
              category: row.category,
              webm_url: row.webm_url,
              poster_url: row.poster_url,
              price_muse: row.price_muse,
              is_fullscreen: row.is_fullscreen
            },
            talent: { id: row.talent_id, stage_name: row.stage_name, telegram_id: row.talent_tg_id },
            giftTx: row
          };
        }
      }

      const giftRes = await client.query(
        'SELECT * FROM gifts WHERE id = $1 AND is_active = TRUE',
        [giftId]
      );
      if (giftRes.rowCount === 0) throw new Error('GIFT_NOT_FOUND');
      const gift = giftRes.rows[0];

      const talentRes = await client.query(
        `SELECT id, telegram_id, stage_name FROM talents
         WHERE id = $1 AND is_approved = TRUE AND availability NOT IN ('suspended', 'archived')`,
        [talentId]
      );
      if (talentRes.rowCount === 0) throw new Error('TALENT_NOT_FOUND');
      const talent = talentRes.rows[0];

      if (String(talent.telegram_id) === String(req.user.telegram_id)) {
        throw new Error('SELF_GIFT_FORBIDDEN');
      }

      // Cek apakah ada blokir antara pengirim dan talent
      const blockRes = await client.query(
        `SELECT 1 FROM blocked_users
         WHERE (blocker_id = $1 AND blocked_id = $2)
            OR (blocker_id = $2 AND blocked_id = $1)`,
        [req.user.telegram_id, talent.telegram_id]
      );
      if (blockRes.rowCount > 0) {
        throw new Error('INTERACTION_BLOCKED');
      }

      const ledgerResult = await mutateMuseBalance(client, {
        telegramId: req.user.telegram_id,
        amount: -gift.price_muse,
        balanceType: 'available',
        txType: 'gift_sent',
        referenceId: `GIFT-${gift.id}-T${talent.id}`,
        description: `Kirim gift ${gift.name} ke ${talent.stage_name}`,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:ledger` : null
      });

      const giftTxRes = await client.query(
        `INSERT INTO gift_transactions (
           idempotency_key, gift_id, sender_id, talent_id, contract_id,
           currency, amount, message, is_public, talent_cabinet_visible
         )
         VALUES ($1, $2, $3, $4, $5, 'MUSE', $6, $7, $8, FALSE)
         RETURNING *`,
        [
          idempotencyKey,
          gift.id,
          req.user.telegram_id,
          talent.id,
          contractId || null,
          gift.price_muse,
          cleanMessage || null,
          Boolean(isPublic)
        ]
      );

      // Catat ke outbox notifikasi
      await client.query(
        `INSERT INTO notification_jobs (dedupe_key, recipient_telegram_id, event_type, payload)
         VALUES ($1, $2, 'gift_received', $3::jsonb)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          `gift_received:${giftTxRes.rows[0].id}`,
          talent.telegram_id,
          JSON.stringify({
            giftName: gift.name,
            amount: gift.price_muse,
            senderName: isPublic ? req.user.first_name : 'Pengagum Rahasia',
            message: cleanMessage
          })
        ]
      );

      return {
        replay: false,
        gift,
        talent,
        balance: ledgerResult.balance,
        reservedBalance: ledgerResult.reservedBalance,
        giftTx: giftTxRes.rows[0]
      };
    });

    if (!txData.replay) {
      const senderDisplay = isPublic ? req.user.first_name : 'Pengagum Rahasia';
      await notifyTalentGiftReceived(
        txData.talent.telegram_id,
        { ...txData.gift, amount: txData.gift.price_muse },
        senderDisplay,
        cleanMessage
      );
    }

    return res.json({
      ok: true,
      balance: txData.balance,
      reservedBalance: txData.reservedBalance,
      receiptId: txData.giftTx.id,
      gift: txData.gift,
      talentName: txData.talent.stage_name,
      message: `Gift ${txData.gift.name} berhasil dikirim ke ${txData.talent.stage_name}!`
    });
  } catch (err) {
    const map = {
      GIFT_NOT_FOUND: 'Koleksi gift tidak ditemukan.',
      TALENT_NOT_FOUND: 'Talent tujuan tidak ditemukan atau sedang tidak aktif.',
      SELF_GIFT_FORBIDDEN: 'Anda tidak dapat mengirim gift ke profil sendiri.',
      INTERACTION_BLOCKED: 'Interaksi dengan pengguna ini tidak tersedia.',
      INSUFFICIENT_MUSE: `Saldo ${env.CURRENCY_NAME} tersedia Anda tidak mencukupi.`
    };
    const code = map[err.message] ? err.message : 'GIFT_SEND_FAILED';
    const msg = map[err.message] || 'Gagal mengirim gift.';
    return sendError(req, res, 400, code, msg);
  }
});

module.exports = router;
