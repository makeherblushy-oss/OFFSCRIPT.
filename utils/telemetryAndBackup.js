const { InputFile } = require('grammy');
const env = require('../config/env');
const { query } = require('../database/db');
const { getBotInstance, sendSafeMessage } = require('../bot/notifier');

// Gunakan ERROR_LOG_CHAT_ID (ID grup log, misal: -1001234567890) atau fallback ke OWNER_TELEGRAM_ID
const LOG_TARGET_CHAT_ID = process.env.ERROR_LOG_CHAT_ID || env.OWNER_TELEGRAM_ID;
const BACKUP_TARGET_CHAT_ID = process.env.BACKUP_CHAT_ID || env.OWNER_TELEGRAM_ID;

// Anti-spam cache agar error berulang dalam 60 detik tidak membanjiri grup
const recentErrorCache = new Map();
const DEDUPE_WINDOW_MS = 60 * 1000;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
}

function shouldSendError(fingerprint) {
  const now = Date.now();
  const lastSent = recentErrorCache.get(fingerprint);
  if (lastSent && now - lastSent < DEDUPE_WINDOW_MS) {
    return false;
  }
  recentErrorCache.set(fingerprint, now);
  if (recentErrorCache.size > 200) {
    const oldestKey = recentErrorCache.keys().next().value;
    recentErrorCache.delete(oldestKey);
  }
  return true;
}

/**
 * Mengirim detail error ke grup Telegram khusus log
 */
async function reportErrorToTelegram({
  source = 'API',
  method = '-',
  path = '-',
  statusCode = 500,
  requestId = '-',
  userId = '-',
  userRole = '-',
  message = 'Unknown error',
  stack = '',
  body = null
}) {
  const bot = getBotInstance();
  if (!bot || !LOG_TARGET_CHAT_ID) return;

  const fingerprint = `${source}:${method}:${path}:${statusCode}:${message}`;
  if (!shouldSendError(fingerprint)) return;

  const cleanStack = String(stack || '')
    .split('\n')
    .slice(0, 5)
    .join('\n')
    .slice(0, 900);

  let payloadPreview = '';
  if (body && typeof body === 'object' && Object.keys(body).length > 0) {
    const sanitized = { ...body };
    delete sanitized.initData;
    delete sanitized.password;
    payloadPreview = JSON.stringify(sanitized).slice(0, 350);
  }

  const lines = [
    `🚨 <b>[OFFSCRIPT ERROR ALERT — ${escapeHtml(source)}]</b>`,
    `• <b>Status:</b> <code>${statusCode}</code> | <b>ReqID:</b> <code>${escapeHtml(requestId)}</code>`,
    `• <b>Endpoint:</b> <code>${escapeHtml(method)} ${escapeHtml(path)}</code>`,
    `• <b>Actor:</b> <code>${escapeHtml(userId)}</code> (${escapeHtml(userRole)})`,
    `• <b>Message:</b> <code>${escapeHtml(message)}</code>`,
    payloadPreview ? `• <b>Payload:</b> <pre>${escapeHtml(payloadPreview)}</pre>` : '',
    cleanStack ? `• <b>Stack:</b>\n<pre>${escapeHtml(cleanStack)}</pre>` : ''
  ].filter(Boolean);

  try {
    await bot.api.sendMessage(String(LOG_TARGET_CHAT_ID), lines.join('\n'), {
      parse_mode: 'HTML',
      disable_web_page_preview: true
    });
  } catch (sendErr) {
    // Hindari infinite loop jika Telegram API sendiri sedang gagal
    process.stderr.write(`[TELEMETRY SEND FAIL] ${sendErr.message}\n`);
  }
}

/**
 * Middleware Express untuk menangkap 404 endpoint yang tidak ditemukan & 500 error
 */
function installExpressErrorTelemetry(app) {
  // 1. Intercept response JSON error (status >= 404 atau 500)
  app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (payload) => {
      if (res.statusCode >= 500 || (res.statusCode === 404 && req.originalUrl.startsWith('/api/'))) {
        const errMsg = payload?.error?.message || payload?.message || `HTTP ${res.statusCode}`;
        const errCode = payload?.error?.code || `HTTP_${res.statusCode}`;
        reportErrorToTelegram({
          source: res.statusCode === 404 ? '404_ENDPOINT_MISSING' : 'ROUTE_500',
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          requestId: req.requestId || '-',
          userId: req.user?.telegram_id || 'anonymous',
          userRole: req.user?.role || '-',
          message: `[${errCode}] ${errMsg}`,
          body: req.body
        });
      }
      return originalJson(payload);
    };
    next();
  });
}

/**
 * Pasang di bagian PALING BAWAH server.js (setelah semua app.use('/api/...'))
 */
function attachFinalErrorHandlers(app) {
  // Tangkap endpoint /api/* yang tidak cocok dengan route mana pun (404)
  app.use('/api/*', (req, res) => {
    reportErrorToTelegram({
      source: '404_UNMATCHED_ROUTE',
      method: req.method,
      path: req.originalUrl,
      statusCode: 404,
      requestId: req.requestId || '-',
      userId: req.user?.telegram_id || 'anonymous',
      userRole: req.user?.role || '-',
      message: `Endpoint tidak terdaftar: ${req.method} ${req.originalUrl}`,
      body: req.body
    });

    return res.status(404).json({
      ok: false,
      error: {
        code: 'ENDPOINT_NOT_FOUND',
        message: `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`
      },
      requestId: req.requestId
    });
  });

  // Global uncaught Express error handler
  app.use((err, req, res, _next) => {
    reportErrorToTelegram({
      source: 'UNCAUGHT_EXPRESS',
      method: req.method,
      path: req.originalUrl,
      statusCode: err.status || 500,
      requestId: req.requestId || '-',
      userId: req.user?.telegram_id || 'anonymous',
      userRole: req.user?.role || '-',
      message: err.message || 'Unhandled server exception',
      stack: err.stack,
      body: req.body
    });

    return res.status(err.status || 500).json({
      ok: false,
      error: {
        code: err.code || 'INTERNAL_SERVER_ERROR',
        message: 'Terjadi kesalahan internal pada server.'
      },
      requestId: req.requestId
    });
  });

  // Tangkap error async di luar Express
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[UNHANDLED REJECTION]', err);
    reportErrorToTelegram({
      source: 'PROCESS_UNHANDLED_REJECTION',
      message: err.message,
      stack: err.stack
    });
  });
}

/**
 * Ekspor seluruh tabel PostgreSQL ke file JSON & kirim ke Telegram Owner
 */
async function sendDatabaseBackup(triggerLabel = 'WEEKLY_AUTO') {
  const bot = getBotInstance();
  if (!bot || !BACKUP_TARGET_CHAT_ID) {
    throw new Error('Bot atau BACKUP_CHAT_ID / OWNER_TELEGRAM_ID belum dikonfigurasi.');
  }

  // Ambil daftar seluruh tabel di schema public secara dinamis
  const tablesRes = await query(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'
     ORDER BY tablename ASC`
  );

  const tables = tablesRes.rows.map((r) => r.tablename);
  const dump = {
    meta: {
      agency: env.AGENCY_NAME,
      exportedAt: new Date().toISOString(),
      trigger: triggerLabel,
      tableCount: tables.length
    },
    tables: {}
  };

  let totalRows = 0;
  for (const tableName of tables) {
    // Nama tabel berasal langsung dari pg_tables sistem
    const rowsRes = await query(`SELECT * FROM "${tableName}"`);
    dump.tables[tableName] = rowsRes.rows;
    totalRows += rowsRes.rowCount || 0;
  }

  const jsonBuffer = Buffer.from(JSON.stringify(dump, null, 2), 'utf8');
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `offscript-backup-${dateStamp}.json`;

  const caption = [
    `🗄 <b>DATABASE BACKUP — ${escapeHtml(env.AGENCY_NAME)}</b>`,
    `• <b>Mode:</b> <code>${escapeHtml(triggerLabel)}</code>`,
    `• <b>Waktu (UTC):</b> <code>${dump.meta.exportedAt}</code>`,
    `• <b>Total Tabel:</b> ${tables.length} tabel (${totalRows.toLocaleString('id-ID')} baris)`,
    `• <b>Ukuran:</b> ${(jsonBuffer.length / 1024).toFixed(1)} KB`,
    ``,
    `Simpan file ini untuk kebutuhan recovery atau migrasi server.`
  ].join('\n');

  await bot.api.sendDocument(
    String(BACKUP_TARGET_CHAT_ID),
    new InputFile(jsonBuffer, fileName),
    {
      caption,
      parse_mode: 'HTML'
    }
  );

  return { fileName, tableCount: tables.length, totalRows };
}

/**
 * Scheduler otomatis: cek setiap 6 jam apakah sudah lewat 7 hari sejak backup terakhir
 * (Tahan restart Railway karena waktu backup terakhir disimpan di tabel audit_logs)
 */
function startWeeklyBackupScheduler() {
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Cek tiap 6 jam

  async function checkAndRunBackup() {
    try {
      const lastRes = await query(
        `SELECT created_at
         FROM audit_logs
         WHERE action = 'database_weekly_backup'
         ORDER BY created_at DESC
         LIMIT 1`
      );

      const lastBackupAt = lastRes.rows[0]?.created_at
        ? new Date(lastRes.rows[0].created_at).getTime()
        : 0;

      if (Date.now() - lastBackupAt >= SEVEN_DAYS_MS) {
        const info = await sendDatabaseBackup('WEEKLY_AUTO');
        await query(
          `INSERT INTO audit_logs (actor_id, action, target_type, target_id, reason, details)
           VALUES ($1, 'database_weekly_backup', 'database', $2, 'Scheduled 7-day backup', $3::jsonb)`,
          [
            String(env.OWNER_TELEGRAM_ID || 'system'),
            info.fileName,
            JSON.stringify(info)
          ]
        );
      }
    } catch (err) {
      console.error('[WEEKLY BACKUP ERROR]', err.message);
      await reportErrorToTelegram({
        source: 'WEEKLY_BACKUP',
        message: err.message,
        stack: err.stack
      });
    }
  }

  // Jalankan pengecekan pertama 30 detik setelah bot siap, lalu rutin tiap 6 jam
  setTimeout(checkAndRunBackup, 30 * 1000);
  setInterval(checkAndRunBackup, CHECK_INTERVAL_MS);
}

module.exports = {
  reportErrorToTelegram,
  installExpressErrorTelemetry,
  attachFinalErrorHandlers,
  sendDatabaseBackup,
  startWeeklyBackupScheduler
};
