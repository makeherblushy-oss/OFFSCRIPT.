const crypto = require('crypto');
const env = require('../config/env');
const { withTransaction } = require('./db');

/**
 * Helper untuk mendapatkan tanggal bisnis (YYYY-MM-DD) berdasarkan timezone klub (default Asia/Jakarta)
 */
function getBusinessDateString(date = new Date()) {
  const tz = env.CLUB_TIMEZONE || 'Asia/Jakarta';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

/**
 * Mengubah saldo MUSE Credits ('available' atau 'reserved') secara atomic
 * dengan dukungan idempotencyKey dan pencatatan append-only ke wallet_ledger.
 */
async function mutateMuseBalance(client, {
  telegramId,
  amount,
  balanceType = 'available',
  txType,
  referenceId = null,
  description = '',
  idempotencyKey = null,
  txGroupId = null
}) {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new Error('INVALID_AMOUNT');
  }
  if (!['available', 'reserved'].includes(balanceType)) {
    throw new Error('INVALID_BALANCE_TYPE');
  }

  // 1. Cek idempotency jika key disertakan
  if (idempotencyKey) {
    const existingLedger = await client.query(
      'SELECT * FROM wallet_ledger WHERE idempotency_key = $1',
      [idempotencyKey]
    );
    if (existingLedger.rowCount > 0) {
      const userSnap = await client.query(
        'SELECT muse_balance, reserved_balance FROM users WHERE telegram_id = $1',
        [telegramId]
      );
      return {
        balance: userSnap.rows[0]?.muse_balance ?? 0,
        reservedBalance: userSnap.rows[0]?.reserved_balance ?? 0,
        entry: existingLedger.rows[0],
        idempotentReplay: true
      };
    }
  }

  // 2. Lock baris user
  const userRes = await client.query(
    'SELECT muse_balance, reserved_balance, is_banned FROM users WHERE telegram_id = $1 FOR UPDATE',
    [telegramId]
  );

  if (userRes.rowCount === 0) {
    throw new Error('USER_NOT_FOUND');
  }

  const user = userRes.rows[0];
  if (user.is_banned && amount > 0 && txType !== 'escrow_release') {
    throw new Error('USER_BANNED');
  }

  let newAvailable = user.muse_balance;
  let newReserved = user.reserved_balance;
  let balanceAfter = 0;

  if (balanceType === 'available') {
    newAvailable = user.muse_balance + amount;
    if (newAvailable < 0) {
      throw new Error('INSUFFICIENT_MUSE');
    }
    balanceAfter = newAvailable;
  } else {
    newReserved = user.reserved_balance + amount;
    if (newReserved < 0) {
      throw new Error('INSUFFICIENT_RESERVED_MUSE');
    }
    balanceAfter = newReserved;
  }

  await client.query(
    `UPDATE users 
     SET muse_balance = $1, reserved_balance = $2, updated_at = NOW() 
     WHERE telegram_id = $3`,
    [newAvailable, newReserved, telegramId]
  );

  const ledgerRes = await client.query(
    `INSERT INTO wallet_ledger (
       tx_group_id, idempotency_key, telegram_id, balance_type, 
       amount, balance_after, tx_type, reference_id, description
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [txGroupId, idempotencyKey, telegramId, balanceType, amount, balanceAfter, txType, referenceId, description]
  );

  return {
    balance: newAvailable,
    reservedBalance: newReserved,
    entry: ledgerRes.rows[0],
    idempotentReplay: false
  };
}

/**
 * Menahan saldo MUSE saat booking diajukan (Debit available -> Credit reserved)
 */
async function holdEscrowMuse(client, { telegramId, amount, contractCode, idempotencyKey }) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('INVALID_AMOUNT');
  }

  const groupId = crypto.randomUUID();
  const baseKey = idempotencyKey || `hold:${contractCode}:${telegramId}`;

  const debitRes = await mutateMuseBalance(client, {
    telegramId,
    amount: -amount,
    balanceType: 'available',
    txType: 'escrow_hold',
    referenceId: contractCode,
    description: `Escrow hold untuk reservasi ${contractCode}`,
    idempotencyKey: `${baseKey}:debit`,
    txGroupId: groupId
  });

  const creditRes = await mutateMuseBalance(client, {
    telegramId,
    amount: amount,
    balanceType: 'reserved',
    txType: 'escrow_hold',
    referenceId: contractCode,
    description: `Dana ditahan untuk reservasi ${contractCode}`,
    idempotencyKey: `${baseKey}:credit`,
    txGroupId: groupId
  });

  return {
    balance: creditRes.balance,
    reservedBalance: creditRes.reservedBalance,
    txGroupId: groupId
  };
}

/**
 * Melepaskan saldo escrow kembali ke available (Decline / Expired / Refund)
 */
async function releaseEscrowMuse(client, { telegramId, amount, contractCode, reason = 'Reservasi dibatalkan', idempotencyKey }) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('INVALID_AMOUNT');
  }

  const groupId = crypto.randomUUID();
  const baseKey = idempotencyKey || `release:${contractCode}:${telegramId}`;

  await mutateMuseBalance(client, {
    telegramId,
    amount: -amount,
    balanceType: 'reserved',
    txType: 'escrow_release',
    referenceId: contractCode,
    description: `Pelepasan escrow ${contractCode}: ${reason}`,
    idempotencyKey: `${baseKey}:debit`,
    txGroupId: groupId
  });

  const creditRes = await mutateMuseBalance(client, {
    telegramId,
    amount: amount,
    balanceType: 'available',
    txType: 'escrow_release',
    referenceId: contractCode,
    description: `Pengembalian dana ${contractCode}: ${reason}`,
    idempotencyKey: `${baseKey}:credit`,
    txGroupId: groupId
  });

  return {
    balance: creditRes.balance,
    reservedBalance: creditRes.reservedBalance,
    txGroupId: groupId
  };
}

/**
 * Menyelesaikan pembayaran sesi selesai (Debit reserved client -> Credit available talent)
 */
async function settleEscrowMuse(client, {
  clientId,
  talentTelegramId,
  totalAmount,
  talentPayoutAmount,
  contractCode,
  idempotencyKey
}) {
  if (!Number.isInteger(totalAmount) || totalAmount <= 0 || !Number.isInteger(talentPayoutAmount) || talentPayoutAmount < 0) {
    throw new Error('INVALID_AMOUNT');
  }
  if (talentPayoutAmount > totalAmount) {
    throw new Error('PAYOUT_EXCEEDS_ESCROW');
  }

  const groupId = crypto.randomUUID();
  const baseKey = idempotencyKey || `settle:${contractCode}`;

  const clientDebit = await mutateMuseBalance(client, {
    telegramId: clientId,
    amount: -totalAmount,
    balanceType: 'reserved',
    txType: 'booking_settlement',
    referenceId: contractCode,
    description: `Penyelesaian sesi ${contractCode}`,
    idempotencyKey: `${baseKey}:client_debit`,
    txGroupId: groupId
  });

  let talentCredit = null;
  if (talentPayoutAmount > 0) {
    talentCredit = await mutateMuseBalance(client, {
      telegramId: talentTelegramId,
      amount: talentPayoutAmount,
      balanceType: 'available',
      txType: 'booking_settlement',
      referenceId: contractCode,
      description: `Pendapatan sesi ${contractCode}`,
      idempotencyKey: `${baseKey}:talent_credit`,
      txGroupId: groupId
    });
  }

  return {
    clientBalance: clientDebit.balance,
    clientReservedBalance: clientDebit.reservedBalance,
    talentBalance: talentCredit ? talentCredit.balance : null,
    txGroupId: groupId
  };
}

/**
 * Klaim bonus harian MUSE berbasis tanggal kalender klub (tanpa penalti streak)
 */
async function claimDailyMuse(telegramId) {
  return withTransaction(async (client) => {
    const userRes = await client.query(
      'SELECT last_daily_claim, last_daily_claim_date, is_banned FROM users WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );

    if (userRes.rowCount === 0) throw new Error('USER_NOT_FOUND');
    const user = userRes.rows[0];
    if (user.is_banned) throw new Error('USER_BANNED');

    const todayStr = getBusinessDateString(new Date());
    if (user.last_daily_claim_date === todayStr) {
      const err = new Error('DAILY_ALREADY_CLAIMED');
      err.businessDate = todayStr;
      throw err;
    }

    await client.query(
      'UPDATE users SET last_daily_claim = NOW(), last_daily_claim_date = $1 WHERE telegram_id = $2',
      [todayStr, telegramId]
    );

    return mutateMuseBalance(client, {
      telegramId,
      amount: env.DAILY_CLAIM_MUSE,
      balanceType: 'available',
      txType: 'daily_claim',
      referenceId: todayStr,
      description: `Daily check-in reward (+${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL})`,
      idempotencyKey: `daily:${telegramId}:${todayStr}`
    });
  });
}

/**
 * Penukaran kode promo (1x per user, validasi kuota & masa berlaku secara atomic)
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
      balanceType: 'available',
      txType: 'promo_redeem',
      referenceId: code,
      description: `Redeem kode promo ${code} (+${promo.reward_muse} ${env.CURRENCY_SYMBOL})`,
      idempotencyKey: `promo:${code}:${telegramId}`
    });
  });
}

module.exports = {
  getBusinessDateString,
  mutateMuseBalance,
  holdEscrowMuse,
  releaseEscrowMuse,
  settleEscrowMuse,
  claimDailyMuse,
  redeemPromoCode
};
