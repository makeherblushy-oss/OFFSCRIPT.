const express = require('express');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const {
  mutateMuseBalance,
  claimDailyMuse,
  redeemPromoCode
} = require('../database/ledger');
const { requireTermsAccepted, requireAdultVerified } = require('../middleware/rbac');
const { notifyTalentGiftReceived } = require('../bot/notifier');

const router = express.Router();

/**
 * GET /api/wallet
 * Mengambil saldo MUSE terkini & 25 riwayat ledger terakhir
 */
router.get('/', requireTermsAccepted, async (req, res) => {
  try {
    const ledgerRes = await query(
      `SELECT id, amount, balance_after, tx_type, reference_id, description, created_at
       FROM wallet_ledger
       WHERE telegram_id = $1
       ORDER BY created_at DESC
       LIMIT 25`,
      [req.user.telegram_id]
    );

    return res.json({
      ok: true,
      balance: req.user.muse_balance,
      currencySymbol: env.CURRENCY_SYMBOL,
      lastDailyClaim: req.user.last_daily_claim,
      dailyRewardAmount: env.DAILY_CLAIM_MUSE,
      history: ledgerRes.rows
    });
  } catch (err) {
    console.error('[WALLET GET]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat data dompet.' });
  }
});

/**
 * POST /api/wallet/daily
 * Klaim reward harian MUSE (1x per 24 jam)
 */
router.post('/daily', requireTermsAccepted, async (req, res) => {
  try {
    const result = await claimDailyMuse(req.user.telegram_id);
    return res.json({
      ok: true,
      balance: result.balance,
      added: env.DAILY_CLAIM_MUSE,
      message: `Berhasil klaim +${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL}!`
    });
  } catch (err) {
    if (err.message === 'DAILY_COOLDOWN') {
      const hours = Math.floor(err.remainingMinutes / 60);
      const mins = err.remainingMinutes % 60;
      return res.status(429).json({
        ok: false,
        message: `Klaim harian berikutnya tersedia dalam ${hours} jam ${mins} menit.`
      });
    }
    console.error('[WALLET DAILY]', err.message);
    return res.status(400).json({ ok: false, message: 'Gagal memproses klaim harian.' });
  }
});

/**
 * POST /api/wallet/promo
 * Tukar kode promo untuk mendapatkan bonus MUSE Credits
 */
router.post('/promo', requireTermsAccepted, async (req, res) => {
  try {
    const { code } = req.body;
    const result = await redeemPromoCode(req.user.telegram_id, code);
    return res.json({
      ok: true,
      balance: result.balance,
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
    const msg = map[err.message] || 'Gagal menukarkan kode promo.';
    return res.status(400).json({ ok: false, message: msg });
  }
});

/**
 * GET /api/wallet/gifts
 * Mengambil katalog custom .webm gift yang aktif
 */
router.get('/gifts', requireTermsAccepted, async (req, res) => {
  try {
    const giftsRes = await query(
      `SELECT id, name, category, webm_url, price_muse, price_stars, is_fullscreen
       FROM gifts
       WHERE is_active = TRUE
       ORDER BY price_muse ASC, id ASC`
    );

    return res.json({ ok: true, gifts: giftsRes.rows });
  } catch (err) {
    console.error('[WALLET GIFTS]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat katalog gift.' });
  }
});

/**
 * POST /api/wallet/gifts/send
 * Mengirim custom .webm gift ke talent menggunakan MUSE Credits
 */
router.post('/gifts/send', requireTermsAccepted, requireAdultVerified, async (req, res) => {
  try {
    const { giftId, talentId, message = '', isPublic = true } = req.body;
    const cleanMessage = String(message || '').trim().slice(0, 180);

    const txData = await withTransaction(async (client) => {
      const giftRes = await client.query(
        'SELECT * FROM gifts WHERE id = $1 AND is_active = TRUE',
        [giftId]
      );
      if (giftRes.rowCount === 0) throw new Error('GIFT_NOT_FOUND');
      const gift = giftRes.rows[0];

      const talentRes = await client.query(
        `SELECT id, telegram_id, stage_name FROM talents
         WHERE id = $1 AND availability NOT IN ('suspended', 'archived')`,
        [talentId]
      );
      if (talentRes.rowCount === 0) throw new Error('TALENT_NOT_FOUND');
      const talent = talentRes.rows[0];

      if (String(talent.telegram_id) === String(req.user.telegram_id)) {
        throw new Error('SELF_GIFT_FORBIDDEN');
      }

      const ledgerResult = await mutateMuseBalance(client, {
        telegramId: req.user.telegram_id,
        amount: -gift.price_muse,
        txType: 'gift_sent',
        referenceId: `GIFT-${gift.id}-T${talent.id}`,
        description: `Kirim gift ${gift.name} ke ${talent.stage_name}`
      });

      const giftTxRes = await client.query(
        `INSERT INTO gift_transactions (gift_id, sender_id, talent_id, currency, amount, message, is_public)
         VALUES ($1, $2, $3, 'MUSE', $4, $5, $6)
         RETURNING *`,
        [gift.id, req.user.telegram_id, talent.id, gift.price_muse, cleanMessage || null, Boolean(isPublic)]
      );

      return {
        gift,
        talent,
        balance: ledgerResult.balance,
        giftTx: giftTxRes.rows[0]
      };
    });

    const senderDisplay = isPublic ? req.user.first_name : 'Pengagum Rahasia';
    await notifyTalentGiftReceived(
      txData.talent.telegram_id,
      { ...txData.gift, amount: txData.gift.price_muse },
      senderDisplay,
      cleanMessage
    );

    return res.json({
      ok: true,
      balance: txData.balance,
      gift: txData.gift,
      talentName: txData.talent.stage_name,
      message: `Gift ${txData.gift.name} berhasil dikirim ke ${txData.talent.stage_name}!`
    });
  } catch (err) {
    const map = {
      GIFT_NOT_FOUND: 'Koleksi gift tidak ditemukan.',
      TALENT_NOT_FOUND: 'Talent tujuan tidak ditemukan.',
      SELF_GIFT_FORBIDDEN: 'Anda tidak dapat mengirim gift ke profil sendiri.',
      INSUFFICIENT_MUSE: `Saldo ${env.CURRENCY_NAME} Anda tidak mencukupi.`
    };
    const msg = map[err.message] || 'Gagal mengirim gift.';
    return res.status(400).json({ ok: false, message: msg });
  }
});

module.exports = router;
