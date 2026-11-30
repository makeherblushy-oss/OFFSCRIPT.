const path = require('path');
const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const { initDatabase, withTransaction } = require('./database/db');
const { mutateMuseBalance } = require('./database/ledger');
const { telegramAuth } = require('./middleware/telegramAuth');
const { createBot } = require('./bot/bot');
const { sendSafeMessage } = require('./bot/notifier');

const publicRoutes = require('./routes/publicRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const walletRoutes = require('./routes/walletRoutes');
const ownerRoutes = require('./routes/ownerRoutes');

const app = express();

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || origin.includes('telegram.org') || origin.includes('railway.app') || origin.includes('localhost')) {
      return callback(null, true);
    }
    return callback(null, true);
  },
  credentials: true
}));

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

app.get('/health', (_req, res) => {
  res.json({ ok: true, agency: env.AGENCY_NAME, timestamp: new Date().toISOString() });
});

app.use('/api/public', telegramAuth, publicRoutes);
app.use('/api/bookings', telegramAuth, bookingRoutes);
app.use('/api/wallet', telegramAuth, walletRoutes);
app.use('/api/owner', telegramAuth, ownerRoutes);

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function processExpiredRequests() {
  try {
    const refundedItems = await withTransaction(async (client) => {
      const expiredRes = await client.query(
        `SELECT id, contract_code, client_id, currency, price
         FROM contracts
         WHERE status = 'requested' AND request_expires_at < NOW()
         FOR UPDATE`
      );

      const processed = [];
      for (const c of expiredRes.rows) {
        await client.query(
          `UPDATE contracts SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
          [c.id]
        );

        if (c.currency === 'MUSE' && c.price > 0) {
          await mutateMuseBalance(client, {
            telegramId: String(c.client_id),
            amount: c.price,
            txType: 'booking_refund',
            referenceId: c.contract_code,
            description: `Auto-refund request kedaluwarsa (${c.contract_code})`
          });
        }
        processed.push(c);
      }
      return processed;
    });

    for (const item of refundedItems) {
      await sendSafeMessage(
        item.client_id,
        `⏳ Permintaan booking <code>${item.contract_code}</code> telah kedaluwarsa karena belum dikonfirmasi talent. Saldo <b>${item.price} ${env.CURRENCY_SYMBOL}</b> dikembalikan otomatis.`
      );
    }
  } catch (err) {
    console.error('[SCHEDULER ERROR]', err.message);
  }
}

async function bootstrap() {
  await initDatabase();

  const bot = createBot();
  if (bot) {
    bot.start({
      drop_pending_updates: true,
      onStart: (botInfo) => console.log(`[BOT] Aktif sebagai @${botInfo.username}`)
    });
  }

  setInterval(processExpiredRequests, 60 * 1000);

  app.listen(env.PORT, '0.0.0.0', () => {
    console.log(`[SERVER] ${env.AGENCY_NAME} berjalan di port ${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[FATAL BOOT ERROR]', err);
  process.exit(1);
});
