const crypto = require('crypto');
const env = require('../config/env');
const { withTransaction } = require('../database/db');
const { mutateMuseBalance } = require('../database/ledger');

const MAX_AUTH_AGE_SECONDS = 86400; // 24 jam

/**
 * Validasi kriptografi Telegram WebApp initData
 */
function verifyTelegramInitData(rawInitData) {
  if (!rawInitData || typeof rawInitData !== 'string') {
    return null;
  }

  const urlParams = new URLSearchParams(rawInitData);
  const hash = urlParams.get('hash');
  if (!hash) return null;

  const authDate = parseInt(urlParams.get('auth_date') || '0', 10);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!authDate || nowSeconds - authDate > MAX_AUTH_AGE_SECONDS) {
    return null;
  }

  const dataCheckArr = [];
  for (const [key, value] of urlParams.entries()) {
    if (key !== 'hash') {
      dataCheckArr.push(`${key}=${value}`);
    }
  }
  dataCheckArr.sort();
  const dataCheckString = dataCheckArr.join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(env.BOT_TOKEN)
    .digest();

  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const hashBuffer = Buffer.from(hash, 'hex');
  const computedBuffer = Buffer.from(computedHash, 'hex');
  if (
    hashBuffer.length !== computedBuffer.length ||
    !crypto.timingSafeEqual(hashBuffer, computedBuffer)
  ) {
    return null;
  }

  const userJson = urlParams.get('user');
  if (!userJson) return null;

  try {
    return JSON.parse(userJson);
  } catch {
    return null;
  }
}

/**
 * Middleware autentikasi utama untuk seluruh endpoint /api/*
 */
async function telegramAuth(req, res, next) {
  try {
    const rawInitData = req.headers['x-telegram-init-data'];
    const tgUser = verifyTelegramInitData(rawInitData);

    if (!tgUser || !tgUser.id) {
      return res.status(401).json({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Sesi Telegram tidak valid atau telah kedaluwarsa. Buka ulang aplikasi dari bot.'
      });
    }

    const telegramId = String(tgUser.id);
    const username = tgUser.username || null;
    const firstName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || 'Guest';
    const isOwner = env.OWNER_IDS.includes(telegramId);

    const userRecord = await withTransaction(async (client) => {
      const existing = await client.query(
        'SELECT * FROM users WHERE telegram_id = $1 FOR UPDATE',
        [telegramId]
      );

      if (existing.rowCount > 0) {
        const current = existing.rows[0];
        const nextRole = isOwner ? 'owner' : current.role;

        const updated = await client.query(
          `UPDATE users
           SET username = $1, first_name = $2, role = $3, updated_at = NOW()
           WHERE telegram_id = $4
           RETURNING *`,
          [username, firstName, nextRole, telegramId]
        );
        return updated.rows[0];
      }

      const initialRole = isOwner ? 'owner' : 'client';
      const inserted = await client.query(
        `INSERT INTO users (telegram_id, username, first_name, role, muse_balance)
         VALUES ($1, $2, $3, $4, 0)
         RETURNING *`,
        [telegramId, username, firstName, initialRole]
      );

      if (env.WELCOME_BONUS_MUSE > 0) {
        const bonusResult = await mutateMuseBalance(client, {
          telegramId,
          amount: env.WELCOME_BONUS_MUSE,
          txType: 'welcome_bonus',
          description: `Welcome bonus anggota baru (+${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL})`
        });
        inserted.rows[0].muse_balance = bonusResult.balance;
      }

      return inserted.rows[0];
    });

    if (userRecord.is_banned) {
      return res.status(403).json({
        ok: false,
        error: 'ACCOUNT_RESTRICTED',
        message: userRecord.ban_reason || 'Akun Anda sedang dibatasi oleh moderasi agensi.'
      });
    }

    req.user = userRecord;
    return next();
  } catch (err) {
    console.error('[AUTH ERROR]', err.message);
    return res.status(500).json({
      ok: false,
      error: 'AUTH_SERVER_ERROR',
      message: 'Terjadi kesalahan saat memverifikasi akun.'
    });
  }
}

module.exports = {
  verifyTelegramInitData,
  telegramAuth
};
