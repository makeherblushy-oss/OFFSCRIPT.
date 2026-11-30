const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const env = require('../config/env');

const isProduction = process.env.NODE_ENV === 'production' || env.DATABASE_URL.includes('railway');

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: isProduction && !env.DATABASE_URL.includes('localhost')
    ? { rejectUnauthorized: false }
    : false,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('[DB ERROR] Unexpected PostgreSQL pool error:', err.message);
});

/**
 * Migrasi kolom tambahan secara aman (idempotent) untuk tabel existing di production
 */
const SAFE_ALTER_MIGRATIONS = [
  // users
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS member_number SERIAL`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS title VARCHAR(48) NOT NULL DEFAULT 'The Guest'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_version VARCHAR(24)`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS reserved_balance INTEGER NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0)`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_daily_claim_date VARCHAR(10)`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{"language": "id", "notifications": true, "motion": "auto", "haptic": true, "sound": false, "gift_autoplay": true}'::jsonb`,

  // talents (lengkapi seluruh kolom baru sebelum CREATE INDEX dijalankan)
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS chat_preview JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS vibe_tags TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS languages TEXT[] NOT NULL DEFAULT '{"Indonesian"}'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS typing_style VARCHAR(64) DEFAULT 'Casual & Expressive'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS active_hours VARCHAR(64) DEFAULT '19.00 - 23.00 WIB'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS timezone VARCHAR(48) NOT NULL DEFAULT 'Asia/Jakarta'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS response_mode VARCHAR(24) NOT NULL DEFAULT 'casual'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS availability VARCHAR(24) NOT NULL DEFAULT 'available'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS max_concurrent_sessions INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS vacation_mode BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS boundaries JSONB NOT NULL DEFAULT '{"nsfw": false, "call": false, "voice_note": false, "ooc_disclosure": false, "public_interaction": false}'::jsonb`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS photos TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS rank VARCHAR(32) NOT NULL DEFAULT 'Rookie Cast'`,
  `ALTER TABLE talents ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE`,

  // service_packages
  `ALTER TABLE service_packages ADD COLUMN IF NOT EXISTS deliverables TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE service_packages ADD COLUMN IF NOT EXISTS exclusions TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE service_packages ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE service_packages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,

  // contracts
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS payment_status VARCHAR(24) NOT NULL DEFAULT 'unpaid'`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS extension_status VARCHAR(24) NOT NULL DEFAULT 'none'`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS package_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS reschedule_payload JSONB`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS rules_version VARCHAR(24) NOT NULL DEFAULT 'v1.0'`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ`,
  `ALTER TABLE contracts ADD COLUMN IF NOT EXISTS cancel_reason TEXT`,

  // wallet_ledger
  `ALTER TABLE wallet_ledger ADD COLUMN IF NOT EXISTS tx_group_id VARCHAR(64)`,
  `ALTER TABLE wallet_ledger ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128)`,
  `ALTER TABLE wallet_ledger ADD COLUMN IF NOT EXISTS balance_type VARCHAR(16) NOT NULL DEFAULT 'available'`,

  // gifts & gift_transactions
  `ALTER TABLE gifts ADD COLUMN IF NOT EXISTS poster_url TEXT`,
  `ALTER TABLE gifts ADD COLUMN IF NOT EXISTS asset_version VARCHAR(24) NOT NULL DEFAULT 'v1'`,
  `ALTER TABLE gift_transactions ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128)`,
  `ALTER TABLE gift_transactions ADD COLUMN IF NOT EXISTS talent_cabinet_visible BOOLEAN NOT NULL DEFAULT FALSE`,

  // moments & audit_logs
  `ALTER TABLE moments ADD COLUMN IF NOT EXISTS moment_type VARCHAR(24) NOT NULL DEFAULT 'post'`,
  `ALTER TABLE moments ADD COLUMN IF NOT EXISTS track_artist VARCHAR(120)`,
  `ALTER TABLE moments ADD COLUMN IF NOT EXISTS track_url TEXT`,
  `ALTER TABLE moments ADD COLUMN IF NOT EXISTS comments_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE moments ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS reason TEXT`
];

const POST_MIGRATION_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_talents_availability ON talents(availability) WHERE is_approved = TRUE`,
  `CREATE INDEX IF NOT EXISTS idx_talents_collection ON talents(collection)`,
  `CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id)`,
  `CREATE INDEX IF NOT EXISTS idx_contracts_talent ON contracts(talent_id)`,
  `CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status)`,
  `CREATE INDEX IF NOT EXISTS idx_contracts_expiry ON contracts(request_expires_at) WHERE status IN ('requested', 'reschedule_proposed')`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_user ON wallet_ledger(telegram_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notification_jobs_due ON notification_jobs(next_attempt_at) WHERE status IN ('pending', 'failed')`
];

async function initDatabase() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Buat tabel dasar (CREATE TABLE IF NOT EXISTS)
    await client.query(schemaSql);

    // 2. Tambahkan kolom baru jika tabel sudah ada dari versi lama
    for (const stmt of SAFE_ALTER_MIGRATIONS) {
      await client.query(stmt);
    }

    // 3. Buat indeks setelah seluruh kolom dipastikan ada
    for (const idxStmt of POST_MIGRATION_INDEXES) {
      await client.query(idxStmt);
    }

    await client.query('COMMIT');
    console.log('[DB] Schema PostgreSQL & migrasi kolom berhasil dijalankan.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[DB] Gagal migrasi schema:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

async function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function checkDbHealth() {
  const res = await pool.query('SELECT 1 AS ok');
  return res.rows[0]?.ok === 1;
}

module.exports = {
  pool,
  query,
  withTransaction,
  initDatabase,
  checkDbHealth
};
