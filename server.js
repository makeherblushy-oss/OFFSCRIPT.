const crypto = require('crypto');
const path = require('path');
const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const { initDatabase, withTransaction, checkDbHealth, pool } = require('./database/db');
const { releaseEscrowMuse } = require('./database/ledger');
const { telegramAuth } = require('./middleware/telegramAuth');
const { createBot } = require('./bot/bot');
const { sendSafeMessage } = require('./bot/notifier');
const {
  reportErrorToTelegram,
  installExpressErrorTelemetry,
  startWeeklyBackupScheduler
} = require('./utils/telemetryAndBackup');

const publicRoutes = require('./routes/publicRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const walletRoutes = require('./routes/walletRoutes');
const talentRoutes = require('./routes/talentRoutes');
const ownerRoutes = require('./routes/ownerRoutes');

// Optional routes baru (aman dimuat bertahap saat file dibuat)
let giftRoutes = null;
let loungeRoutes = null;
try { giftRoutes = require('./routes/giftRoutes'); } catch (_) {}
try { loungeRoutes = require('./routes/loungeRoutes'); } catch (_) {}

const app = express();
app.disable('x-powered-by');

// Request ID & Security Headers
app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Pasang interceptor telemetry untuk menangkap seluruh error 404/500 & mengirim detail ke grup Telegram
installExpressErrorTelemetry(app);

app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads'), {
  maxAge: '7d'
}));
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

// Health Check Endpoint
app.get('/health', async (_req, res) => {
  try {
    const dbOk = await checkDbHealth();
    res.json({
      ok: dbOk,
      agency: env.AGENCY_NAME,
      db: dbOk ? 'connected' : 'degraded',
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      agency: env.AGENCY_NAME,
      db: 'unreachable',
      timestamp: new Date().toISOString()
    });
  }
});

// API Routes
app.use('/api/public', telegramAuth, publicRoutes);
app.use('/api/bookings', telegramAuth, bookingRoutes);
app.use('/api/wallet', telegramAuth, walletRoutes);
app.use('/api/talent', telegramAuth, talentRoutes);
app.use('/api/owner', telegramAuth, ownerRoutes);

if (giftRoutes) {
  app.use('/api/gifts', telegramAuth, giftRoutes);
}
if (loungeRoutes) {
  app.use('/api/lounge', telegramAuth, loungeRoutes);
}

// 404 Handler khusus endpoint /api/* agar tidak mengembalikan index.html & tercatat di grup log
app.use('/api/*', (req, res) => {
  res.status(404).json({
    ok: false,
    error: {
      code: 'ENDPOINT_NOT_FOUND',
      message: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`
    },
    requestId: req.requestId
  });
});

// SPA Fallback untuk Telegram Mini App
app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global Error Handler terstandarisasi + kirim stack trace ke grup log
app.use((err, req, res, _next) => {
  const statusCode = err.statusCode || err.status || 500;
  const code = err.code || 'INTERNAL_SERVER_ERROR';
  const message = statusCode >= 500
    ? 'Terjadi gangguan internal pada server. Silakan coba beberapa saat lagi.'
    : (err.message || 'Permintaan tidak valid.');

  console.error(`[API ERROR] [${req.requestId}] ${req.method} ${req.originalUrl}:`, err);

  reportErrorToTelegram({
    source: 'UNCAUGHT_EXPRESS',
    method: req.method,
    path: req.originalUrl,
    statusCode,
    requestId: req.requestId,
    userId: req.user?.telegram_id || 'anonymous',
    userRole: req.user?.role || '-',
    message: `[${code}] ${err.message || message}`,
    stack: err.stack,
    body: req.body
  });

  res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
});

/**
 * Worker persisten untuk memproses permintaan booking yang kedaluwarsa,
 * mengembalikan escrow hold secara atomik, dan mencatat event + outbox notifikasi.
 */
async function processExpiredRequests() {
  try {
    const refundedItems = await withTransaction(async (client) => {
      const expiredRes = await client.query(
        `SELECT id, contract_code, client_id, talent_id, currency, price, status, payment_status
         FROM contracts
         WHERE status IN ('requested', 'reschedule_proposed')
           AND request_expires_at IS NOT NULL
           AND request_expires_at < NOW()
         FOR UPDATE SKIP LOCKED`
      );

      const processed = [];
      for (const c of expiredRes.rows) {
        const shouldRefund = c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held';
        const nextPaymentStatus = shouldRefund ? 'refunded' : c.payment_status;

        await client.query(
          `UPDATE contracts
           SET status = 'expired',
               payment_status = $2,
               cancel_reason = 'Permintaan melewati batas waktu konfirmasi',
               updated_at = NOW()
           WHERE id = $1`,
          [c.id, nextPaymentStatus]
        );

        await client.query(
          `INSERT INTO contract_events (contract_id, actor_id, event_type, from_status, to_status, metadata)
           VALUES ($1, NULL, 'request_expired', $2, 'expired', $3::jsonb)`,
          [c.id, c.status, JSON.stringify({ refunded: shouldRefund, amount: c.price })]
        );

        if (shouldRefund) {
          await releaseEscrowMuse(client, {
            telegramId: c.client_id,
            amount: c.price,
            contractCode: c.contract_code,
            reason: 'Permintaan booking kedaluwarsa',
            idempotencyKey: `expiry_refund:${c.contract_code}`
          });
        }

        await client.query(
          `INSERT INTO notification_jobs (dedupe_key, recipient_telegram_id, event_type, payload)
           VALUES ($1, $2, 'booking_expired', $3::jsonb)
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            `booking_expired:${c.contract_code}`,
            c.client_id,
            JSON.stringify({
              contractCode: c.contract_code,
              amount: shouldRefund ? c.price : 0,
              currency: c.currency
            })
          ]
        );

        processed.push({ ...c, refunded: shouldRefund });
      }
      return processed;
    });

    for (const item of refundedItems) {
      const msg = item.refunded
        ? `BACK IN YOUR WALLET.\n\nPermintaan reservasi <code>${item.contract_code}</code> telah kedaluwarsa sebelum dikonfirmasi.\n<b>${item.price} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan ke saldo tersedia Anda.`
        : `RESERVATION EXPIRED.\n\nPermintaan reservasi <code>${item.contract_code}</code> telah kedaluwarsa sebelum dikonfirmasi.`;

      await sendSafeMessage(item.client_id, msg);
    }
  } catch (err) {
    console.error('[WORKER EXPIRY ERROR]', err.message);
    reportErrorToTelegram({
      source: 'WORKER_EXPIRY',
      message: err.message,
      stack: err.stack
    });
  }
}

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error('[UNHANDLED REJECTION]', err);
  reportErrorToTelegram({
    source: 'PROCESS_UNHANDLED_REJECTION',
    message: err.message,
    stack: err.stack
  });
});

let expiryInterval = null;
let httpServer = null;
let telegramBot = null;

async function bootstrap() {
  await initDatabase();

  // Rekonsiliasi hold yang kedaluwarsa segera saat server menyala
  await processExpiredRequests();

  telegramBot = createBot();
  if (telegramBot) {
    telegramBot.start({
      drop_pending_updates: true,
      onStart: (botInfo) => console.log(`[BOT] Aktif sebagai @${botInfo.username}`)
    });

    // Jalankan scheduler backup database otomatis setiap 7 hari ke Telegram Owner
    startWeeklyBackupScheduler();
  }

  expiryInterval = setInterval(processExpiredRequests, 60 * 1000);

  httpServer = app.listen(env.PORT, '0.0.0.0', () => {
    console.log(`[SERVER] ${env.AGENCY_NAME} berjalan di port ${env.PORT}`);
  });
}

async function shutdown(signal) {
  console.log(`[SERVER] Menerima ${signal}, menutup layanan dengan aman...`);
  if (expiryInterval) clearInterval(expiryInterval);
  if (telegramBot) {
    try { await telegramBot.stop(); } catch (_) {}
  }
  if (httpServer) {
    httpServer.close(async () => {
      await pool.end();
      process.exit(0);
    });
  } else {
    await pool.end();
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

bootstrap().catch((err) => {
  console.error('[FATAL BOOT ERROR]', err);
  process.exit(1);
});
