const { Bot, InlineKeyboard } = require('grammy');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const { mutateMuseBalance } = require('../database/ledger');
const {
  setBotInstance,
  sendSafeMessage,
  notifyBookingConfirmed
} = require('./notifier');

function createBot() {
  if (!env.BOT_TOKEN) return null;

  const bot = new Bot(env.BOT_TOKEN);
  setBotInstance(bot);

  const openAppKeyboard = () => {
    const kb = new InlineKeyboard();
    if (env.WEBAPP_URL) {
      kb.webApp(`✦ Buka ${env.AGENCY_NAME}`, env.WEBAPP_URL);
    }
    return kb;
  };

  bot.command('start', async (ctx) => {
    const firstName = ctx.from?.first_name || 'Guest';
    const welcomeText = [
      `Selamat datang di <b>${env.AGENCY_NAME}</b>, ${firstName}.`,
      `<i>Curated RP Companion Agency & Private Social Club.</i>`,
      ``,
      `• Jelajahi katalog karakter & <b>Chemistry Finder</b>`,
      `• Klaim <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL}</b> welcome bonus & daily reward`,
      `• Kontrak sesi transparan dengan perlindungan boundaries`,
      ``,
      `Tekan tombol di bawah untuk membuka aplikasi.`
    ].join('\n');

    await ctx.reply(welcomeText, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard()
    });
  });

  bot.command('help', async (ctx) => {
    const helpText = [
      `<b>Panduan Perintah ${env.AGENCY_NAME}</b>`,
      `/start — Buka Mini App agensi`,
      `/bookings — Cek status pesanan aktif Anda`,
      `/availability — Ubah status tersedia (khusus Talent)`,
      `/terms — Ringkasan House Rules & ketentuan layanan`,
      `/privacy — Kebijakan privasi & perlindungan data`,
      `/support — Pusat bantuan & pelaporan sengketa`
    ].join('\n');

    await ctx.reply(helpText, { parse_mode: 'HTML' });
  });

  bot.command('terms', async (ctx) => {
    const text = [
      `<b>HOUSE RULES — ${env.AGENCY_NAME}</b>`,
      `1. Seluruh aktivitas berlangsung dalam konteks roleplay fiktif.`,
      `2. Booking adalah layanan terbatas waktu, bukan kepemilikan atas talent.`,
      `3. Dilarang NSFW, sexting, pelecehan, doxing, atau pemaksaan informasi OOC.`,
      `4. Layanan romantis privat hanya untuk pengguna dan talent dewasa (18+).`,
      `5. Gift bersifat sukarela dan tidak menambah kewajiban emosional.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML' });
  });

  bot.command('privacy', async (ctx) => {
    const text = [
      `<b>KEBIJAKAN PRIVASI — ${env.AGENCY_NAME}</b>`,
      `• Kami hanya menyimpan Telegram ID, alias, preferensi, kontrak sesi, dan riwayat ledger internal.`,
      `• Username talent tidak ditampilkan di katalog publik sebelum transaksi dikonfirmasi.`,
      `• Anda berhak meminta penghapusan akun melalui aplikasi atau dukungan resmi.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML' });
  });

  bot.command('support', async (ctx) => {
    await ctx.reply(
      `<b>Pusat Bantuan & Laporan</b>\nUntuk kendala transaksi, sengketa sesi, atau pelanggaran boundaries, gunakan tombol <b>Support / Report</b> di tab <i>Sessions</i> pada Mini App dengan menyertakan kode kontrak Anda.`,
      { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
    );
  });

  bot.command('bookings', async (ctx) => {
    const tgId = String(ctx.from.id);
    const res = await query(
      `SELECT c.contract_code, c.status, c.price, t.stage_name, p.name AS package_name
       FROM contracts c
       JOIN talents t ON t.id = c.talent_id
       JOIN service_packages p ON p.id = c.package_id
       WHERE c.client_id = $1 OR t.telegram_id = $1
       ORDER BY c.created_at DESC
       LIMIT 5`,
      [tgId]
    );

    if (res.rowCount === 0) {
      return ctx.reply('Belum ada riwayat booking.', { reply_markup: openAppKeyboard() });
    }

    const lines = res.rows.map(
      (r) => `• <code>${r.contract_code}</code> — <b>${r.stage_name}</b> (${r.package_name}) [${r.status.toUpperCase()}]`
    );

    return ctx.reply(`<b>5 Booking Terakhir Anda:</b>\n\n${lines.join('\n')}`, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard()
    });
  });

  bot.command('availability', async (ctx) => {
    const tgId = String(ctx.from.id);
    const talentRes = await query('SELECT id, stage_name, availability FROM talents WHERE telegram_id = $1', [tgId]);

    if (talentRes.rowCount === 0) {
      return ctx.reply('Perintah ini hanya tersedia untuk akun Talent terdaftar.');
    }

    const t = talentRes.rows[0];
    const kb = new InlineKeyboard()
      .text('🟢 Available', `avail:available:${t.id}`)
      .text('🌙 Rest Mode', `avail:rest:${t.id}`)
      .text('⏳ Away', `avail:away:${t.id}`);

    return ctx.reply(
      `Status <b>${t.stage_name}</b> saat ini: <b>${t.availability.toUpperCase()}</b>\nPilih status baru:`,
      { parse_mode: 'HTML', reply_markup: kb }
    );
  });

  bot.callbackQuery(/^avail:(available|rest|away):(\d+)$/, async (ctx) => {
    const [, nextStatus, talentId] = ctx.match;
    const tgId = String(ctx.from.id);

    const updated = await query(
      'UPDATE talents SET availability = $1, updated_at = NOW() WHERE id = $2 AND telegram_id = $3 RETURNING stage_name',
      [nextStatus, talentId, tgId]
    );

    if (updated.rowCount === 0) {
      return ctx.answerCallbackQuery({ text: 'Akses ditolak.', show_alert: true });
    }

    await ctx.answerCallbackQuery({ text: `Status diubah ke ${nextStatus}` });
    return ctx.editMessageText(
      `Status <b>${updated.rows[0].stage_name}</b> diperbarui menjadi: <b>${nextStatus.toUpperCase()}</b>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.callbackQuery(/^booking:(accept|decline):(\d+)$/, async (ctx) => {
    const [, action, contractId] = ctx.match;
    const tgId = String(ctx.from.id);

    try {
      const outcome = await withTransaction(async (client) => {
        const res = await client.query(
          `SELECT c.*, t.telegram_id AS talent_tg_id, t.stage_name,
                  u_t.username AS talent_username, u_c.username AS client_username,
                  p.name AS package_name
           FROM contracts c
           JOIN talents t ON t.id = c.talent_id
           JOIN users u_t ON u_t.telegram_id = t.telegram_id
           JOIN users u_c ON u_c.telegram_id = c.client_id
           JOIN service_packages p ON p.id = c.package_id
           WHERE c.id = $1 FOR UPDATE`,
          [contractId]
        );

        if (res.rowCount === 0) throw new Error('Kontrak tidak ditemukan.');
        const c = res.rows[0];

        if (String(c.talent_tg_id) !== tgId) {
          throw new Error('Bukan kontrak milik Anda.');
        }
        if (c.status !== 'requested') {
          throw new Error(`Order sudah berstatus ${c.status}.`);
        }

        if (action === 'decline') {
          await client.query(
            `UPDATE contracts SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
            [contractId]
          );

          if (c.currency === 'MUSE' && c.price > 0) {
            await mutateMuseBalance(client, {
              telegramId: String(c.client_id),
              amount: c.price,
              txType: 'booking_refund',
              referenceId: c.contract_code,
              description: `Refund otomatis order ditolak (${c.contract_code})`
            });
          }

          return { action: 'declined', contract: c };
        }

        const updated = await client.query(
          `UPDATE contracts
           SET status = 'confirmed', talent_accepted_at = NOW(), updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [contractId]
        );

        return { action: 'accepted', contract: { ...c, ...updated.rows[0] } };
      });

      await ctx.answerCallbackQuery({
        text: outcome.action === 'accepted' ? 'Order diterima!' : 'Order ditolak & saldo klien dikembalikan.'
      });

      const c = outcome.contract;
      if (outcome.action === 'declined') {
        await ctx.editMessageText(`❌ Order <code>${c.contract_code}</code> telah ditolak.`, { parse_mode: 'HTML' });
        await sendSafeMessage(
          c.client_id,
          `Order <code>${c.contract_code}</code> dengan <b>${c.stage_name}</b> tidak dapat diterima saat ini. Saldo <b>${c.price} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan sepenuhnya.`
        );
      } else {
        await ctx.editMessageText(`✅ Order <code>${c.contract_code}</code> telah Anda terima.`, { parse_mode: 'HTML' });
        const contactLink = c.talent_username ? `https://t.me/${c.talent_username}` : null;
        await notifyBookingConfirmed(
          c.client_id,
          c.talent_tg_id,
          c,
          c.stage_name,
          c.package_name,
          contactLink
        );
      }
    } catch (err) {
      await ctx.answerCallbackQuery({ text: err.message, show_alert: true });
    }
  });

  bot.catch((err) => {
    console.error('[GRAMMY ERROR]', err.message);
  });

  return bot;
}

module.exports = { createBot };
