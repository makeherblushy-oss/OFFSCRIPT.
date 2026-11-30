const env = require('../config/env');
const { withTransaction } = require('./db');

/**
 * Mengubah saldo MUSE Credits secara atomic (bisa positif untuk tambah, negatif untuk potong)
 * dan mencatat mutasi ke tabel immutable wallet_ledger.
 */
async function mutateMuseBalance(client, {
  telegramId,
  amount,
  txType,
  referenceId = null,
  description = ''
}) {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new Error('INVALID_AMOUNT');
  }

  const userRes = await client.query(
    'SELECT muse_balance, is_banned FROM users WHERE telegram_id = $1 FOR UPDATE',
    [telegramId]
  );

  if (userRes.rowCount === 0) {
    throw new Error('USER_NOT_FOUND');
  }

  const user = userRes.rows[0];
  if (user.is_banned) {
    throw new Error('USER_BANNED');
  }

  const newBalance = user.muse_balance + amount;
  if (newBalance < 0) {
    throw new Error('INSUFFICIENT_MUSE');
  }

  await client.query(
    'UPDATE users SET muse_balance = $1, updated_at = NOW() WHERE telegram_id = $2',
    [newBalance, telegramId]
  );

  const ledgerRes = await client.query(
    `INSERT INTO wallet_ledger (telegram_id, amount, balance_after, tx_type, reference_id, description)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [telegramId, amount, newBalance, txType, referenceId, description]
  );

  return {
    balance: newBalance,
    entry: ledgerRes.rows[0]
  };
}

/**
 * Klaim bonus harian MUSE (1x per 24 jam, tanpa penalti streak jika terlewat)
 */
async function claimDailyMuse(telegramId) {
  return withTransaction(async (client) => {
    const userRes = await client.query(
      'SELECT last_daily_claim, is_banned FROM users WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );

    if (userRes.rowCount === 0) throw new Error('USER_NOT_FOUND');
    const user = userRes.rows[0];
    if (user.is_banned) throw new Error('USER_BANNED');

    if (user.last_daily_claim) {
      const lastClaim = new Date(user.last_daily_claim).getTime();
      const cooldownMs = 24 * 60 * 60 * 1000;
      const elapsed = Date.now() - lastClaim;

      if (elapsed < cooldownMs) {
        const remainingMinutes = Math.ceil((cooldownMs - elapsed) / 60000);
        const err = new Error('DAILY_COOLDOWN');
        err.remainingMinutes = remainingMinutes;
        throw err;
      }
    }

    await client.query(
      'UPDATE users SET last_daily_claim = NOW() WHERE telegram_id = $1',
      [telegramId]
    );

    return mutateMuseBalance(client, {
      telegramId,
      amount: env.DAILY_CLAIM_MUSE,
      txType: 'daily_claim',
      description: `Daily check-in reward (+${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL})`
    });
  });
}

/**
 * Penukaran kode promo (1x per user, validasi kuota & masa berlaku)
 */
async function redeemPromoCode(telegramId, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new Error('EMPTY_CODE');

  return withTransaction(async (client) => {
    const promoRes = await client.query(
      'SELECT * FROM promo_codes WHERE code = $1 FOR UPDATE',
      [code]
    );

    if (promoRes.rowCount === 0) throw new Error('PROMO_NOT_FOUND');
    const promo = promoRes.rows[0];

    if (!promo.is_active) throw new Error('PROMO_INACTIVE');
    if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
      throw new Error('PROMO_EXPIRED');
    }
    if (promo.used_count >= promo.max_uses) {
      throw new Error('PROMO_QUOTA_EXCEEDED');
    }

    const existingRedeem = await client.query(
      'SELECT 1 FROM promo_redemptions WHERE code = $1 AND telegram_id = $2',
      [code, telegramId]
    );
    if (existingRedeem.rowCount > 0) {
      throw new Error('PROMO_ALREADY_REDEEMED');
    }

    await client.query(
      'INSERT INTO promo_redemptions (code, telegram_id) VALUES ($1, $2)',
      [code, telegramId]
    );

    await client.query(
      'UPDATE promo_codes SET used_count = used_count + 1 WHERE code = $1',
      [code]
    );

    return mutateMuseBalance(client, {
      telegramId,
      amount: promo.reward_muse,
      txType: 'promo_redeem',
      referenceId: code,
      description: `Redeem kode promo ${code} (+${promo.reward_muse} ${env.CURRENCY_SYMBOL})`
    });
  });
}

module.exports = {
  mutateMuseBalance,
  claimDailyMuse,
  redeemPromoCode
};
