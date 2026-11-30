require('dotenv').config();

const rawOwners = process.env.OWNER_ID || '';
const OWNER_IDS = rawOwners
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

if (!process.env.BOT_TOKEN) {
  console.warn('[WARN] BOT_TOKEN belum diatur di environment variables.');
}

if (!process.env.DATABASE_URL) {
  console.warn('[WARN] DATABASE_URL belum diatur. Pastikan PostgreSQL sudah terhubung.');
}

module.exports = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  BOT_TOKEN: process.env.BOT_TOKEN || '',
  OWNER_IDS,
  WEBAPP_URL: (process.env.WEBAPP_URL || '').replace(/\/+$/, ''),
  DATABASE_URL: process.env.DATABASE_URL || '',
  AGENCY_NAME: process.env.AGENCY_NAME || 'OFFSCRIPT.',
  CURRENCY_NAME: process.env.CURRENCY_NAME || 'MUSE',
  CURRENCY_SYMBOL: process.env.CURRENCY_SYMBOL || '◈',
  WELCOME_BONUS_MUSE: 150,
  DAILY_CLAIM_MUSE: 10,
  REQUEST_TIMEOUT_MINUTES: 15
};
