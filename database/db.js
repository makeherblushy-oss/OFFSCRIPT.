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
  idleTimeoutMillis: 30000
});

pool.on('error', (err) => {
  console.error('[DB ERROR] Unexpected PostgreSQL pool error:', err.message);
});

async function initDatabase() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();

  try {
    await client.query(schemaSql);
    console.log('[DB] Schema PostgreSQL berhasil dimigrasi.');
  } catch (err) {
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

module.exports = {
  pool,
  query,
  withTransaction,
  initDatabase
};
