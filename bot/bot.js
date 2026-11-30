const { Bot, InlineKeyboard } = require('grammy');
const env = require('../config/env');
const { query, withTransaction } = require('../database/db');
const {
  releaseEscrowMuse,
  claimDailyMuse,
  redeemPromoCode
} = require('../database/ledger');
const { ACTIVE_RULES_VERSION } = require('../middleware/rbac');
const {
  setBotInstance,
  sendSafeMessage,
  notifyBookingConfirmed
} = require('./notifier');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
}

function createBot() {
  if (!env.BOT_TOKEN) return null;

  const bot = new Bot(env.BOT_TOKEN);
  setBotInstance(bot);

  const openAppKeyboard = (label = null) => {
    const kb = new InlineKeyboard();
    if (env.WEBAPP_URL) {
      kb.webApp(label || `✦ Buka ${env.AGENCY_NAME}`, env.WEBAPP_URL);
    }
    return kb;
  };

  bot.command('start', async (ctx) => {
    const firstName = escapeHtml(ctx.from?.first_name || 'Guest');
    const welcomeText = [
      `Selamat datang di <b>${escapeHtml(env.AGENCY_NAME)}</b>, ${firstName}.`,
      `<i>Good company doesn't follow a script.</i>`,
      ``,
      `• Jelajahi katalog talent terkurasi & <b>Chemistry Finder</b>`,
      `• Klaim <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL}</b> welcome bonus & daily check-in`,
      `• Kontrak sesi transparan dengan perlindungan boundaries`,
      ``,
      `Tekan tombol di bawah untuk memasuki club.`
    ].join('\n');

    await ctx.reply(welcomeText, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard()
    });
  });

  bot.command(['club', 'discover', 'gifts', 'studio'], async (ctx) => {
    const cmd = ctx.message?.text?.split(' ')[0]?.replace('/', '') || 'club';
    const labels = {
      club: `✦ Masuk ke ${env.AGENCY_NAME}`,
      discover: '✦ Buka Katalog Discover',
      gifts: '✦ Buka Animated Gift Theater',
      studio: '✦ Buka Backstage Studio'
    };

    await ctx.reply(
      `Akses langsung ke menu <b>${cmd.toUpperCase()}</b> tersedia di dalam Mini App.`,
      {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard(labels[cmd])
      }
    );
  });

  bot.command('help', async (ctx) => {
    const helpText = [
      `<b>The Concierge — Panduan ${escapeHtml(env.AGENCY_NAME)}</b>`,
      `/club — Masuk ke Mini App`,
      `/discover — Buka katalog & Chemistry Finder`,
      `/sessions — Cek tiket & status reservasi aktif`,
      `/wallet — Cek saldo available & reserved MUSE`,
      `/checkin — Klaim reward harian ${env.CURRENCY_SYMBOL}`,
      `/redeem <KODE> — Tukarkan kode promo`,
      `/gifts — Katalog Animated Gift`,
      `/studio — Workspace Talent / Owner`,
      `/availability — Atur status tersedia (khusus Talent)`,
      `/rules — House Rules versi aktif (${ACTIVE_RULES_VERSION})`,
      `/privacy — Kebijakan privasi & data`,
      `/support — Pusat bantuan & pelaporan`
    ].join('\n');

    await ctx.reply(helpText, { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command(['rules', 'terms'], async (ctx) => {
    const text = [
      `<b>HOUSE RULES (${ACTIVE_RULES_VERSION}) — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      `1. Seluruh interaksi berlangsung dalam konteks roleplay fiktif & konsensual.`,
      `2. Booking adalah sesi berdurasi terbatas, bukan kepemilikan atas talent.`,
      `3. Dilarang NSFW eksplisit, pelecehan, doxing, atau pemaksaan informasi OOC.`,
      `4. Layanan privat & Animated Gift khusus anggota dewasa (18+).`,
      `5. Gift bersifat sukarela dan tidak membeli kewajiban khusus.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command('privacy', async (ctx) => {
    const text = [
      `<b>KEBIJAKAN PRIVASI — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      `• Kami hanya menyimpan Telegram ID, alias, preferensi, kontrak sesi, dan ledger internal.`,
      `• Username talent tidak ditampilkan di katalog publik sebelum reservasi dikonfirmasi.`,
      `• Anda dapat mengatur visibilitas profil atau mengajukan penghapusan akun melalui dukungan resmi.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML' });
  });

  bot.command('support', async (ctx) => {
    await ctx.reply(
      `<b>Pusat Bantuan & Laporan</b>\nUntuk kendala transaksi, sengketa sesi, atau pelanggaran boundaries, gunakan tombol <b>Support / Report</b> di tab <i>Sessions</i> pada Mini App dengan menyertakan kode tiket Anda.`,
      { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
    );
  });

  bot.command('wallet', async (ctx) => {
    const tgId = String(ctx.from.id);
    const userRes = await query(
      'SELECT muse_balance, reserved_balance FROM users WHERE telegram_id = $1',
      [tgId]
    );

    if (userRes.rowCount === 0) {
      return ctx.reply('Akun belum terdaftar. Buka Mini App terlebih dahulu untuk aktivasi.', {
        reply_markup: openAppKeyboard()
      });
    }

    const u = userRes.rows[0];
    const msg = [
      `<b>WALLET — ${escapeHtml(env.CURRENCY_NAME)}</b>`,
      `• Available: <b>${u.muse_balance} ${env.CURRENCY_SYMBOL}</b>`,
      `• Reserved (Escrow): <b>${u.reserved_balance || 0} ${env.CURRENCY_SYMBOL}</b>`,
      ``,
      `Gunakan <code>/checkin</code> untuk klaim harian atau buka aplikasi untuk riwayat lengkap.`
    ].join('\n');

    return ctx.reply(msg, { parse_mode: 'HTML', reply_markup: openAppKeyboard('✦ Buka Wallet') });
  });

  bot.command('checkin', async (ctx) => {
    const tgId = String(ctx.from.id);
    try {
      const result = await claimDailyMuse(tgId);
      return ctx.reply(
        `✦ <b>DAILY CHECK-IN BERHASIL</b>\n+${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL} ditambahkan.\nSaldo tersedia Anda: <b>${result.balance} ${env.CURRENCY_SYMBOL}</b>`,
        { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
      );
    } catch (err) {
      if (err.message === 'USER_NOT_FOUND') {
        return ctx.reply('Buka Mini App terlebih dahulu untuk mengaktifkan akun Anda.', {
          reply_markup: openAppKeyboard()
        });
      }
      if (err.message === 'DAILY_ALREADY_CLAIMED') {
        return ctx.reply('Reward check-in hari ini sudah Anda klaim. Kembali lagi besok.');
      }
      return ctx.reply('Gagal memproses check-in saat ini.');
    }
  });

  bot.command('redeem', async (ctx) => {
    const tgId = String(ctx.from.id);
    const rawCode = ctx.message?.text?.split(/\s+/)[1] || '';
    if (!rawCode) {
      return ctx.reply('Format penggunaan: <code>/redeem KODEPROMO</code>', { parse_mode: 'HTML' });
    }

    try {
      const result = await redeemPromoCode(tgId, rawCode);
      return ctx.reply(
        `✦ <b>PROMO BERHASIL DITUKAR</b>\n${escapeHtml(result.entry.description)}\nSaldo tersedia: <b>${result.balance} ${env.CURRENCY_SYMBOL}</b>`,
        { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
      );
    } catch (err) {
      const map = {
        USER_NOT_FOUND: 'Buka Mini App terlebih dahulu sebelum menukar kode promo.',
        PROMO_NOT_FOUND: 'Kode promo tidak ditemukan.',
        PROMO_INACTIVE: 'Kode promo sudah tidak aktif.',
        PROMO_EXPIRED: 'Masa berlaku kode promo telah habis.',
        PROMO_QUOTA_EXCEEDED: 'Kuota kode promo sudah habis.',
        PROMO_ALREADY_REDEEMED: 'Anda sudah pernah menukarkan kode promo ini.'
      };
      return ctx.reply(map[err.message] || 'Gagal menukarkan kode promo.');
    }
  });

  bot.command(['sessions', 'bookings'], async (ctx) => {
    const tgId = String(ctx.from.id);
    const res = await query(
      `SELECT c.contract_code, c.status, c.price, t.stage_name,
              COALESCE(c.package_snapshot->>'name', p.name) AS package_name
       FROM contracts c
       JOIN talents t ON t.id = c.talent_id
       JOIN service_packages p ON p.id = c.package_id
       WHERE c.client_id = $1 OR t.telegram_id = $1
       ORDER BY c.created_at DESC
       LIMIT 5`,
      [tgId]
    );

    if (res.rowCount === 0) {
      return ctx.reply('Belum ada riwayat tiket reservasi.', { reply_markup: openAppKeyboard() });
    }

    const lines = res.rows.map(
      (r) => `• <code>${r.contract_code}</code> — <b>${escapeHtml(r.stage_name)}</b> (${escapeHtml(r.package_name)}) [${r.status.toUpperCase()}]`
    );

    return ctx.reply(`<b>5 Tiket Terakhir Anda:</b>\n\n${lines.join('\n')}`, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard('✦ Lihat Tiket di App')
    });
  });

  bot.command('availability', async (ctx) => {
    const tgId = String(ctx.from.id);
    const talentRes = await query(
      'SELECT id, stage_name, availability FROM talents WHERE telegram_id = $1',
      [tgId]
    );

    if (talentRes.rowCount === 0) {
      return ctx.reply('Perintah ini hanya tersedia untuk akun Talent terdaftar.');
    }

    const t = talentRes.rows[0];
    const kb = new InlineKeyboard()
      .text('🟢 Available', `avail:available:${t.id}`)
      .text('🌙 Rest Mode', `avail:rest:${t.id}`)
      .text('⏳ Away', `avail:away:${t.id}`);

    return ctx.reply(
      `Status <b>${escapeHtml(t.stage_name)}</b> saat ini: <b>${t.availability.toUpperCase()}</b>\nPilih status baru:`,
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
      `Status <b>${escapeHtml(updated.rows[0].stage_name)}</b> diperbarui menjadi: <b>${nextStatus.toUpperCase()}</b>`,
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
                  COALESCE(c.package_snapshot->>'name', p.name) AS package_name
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
        if (!['requested', 'reschedule_proposed'].includes(c.status)) {
          throw new Error(`Order sudah berstatus ${c.status}.`);
        }

        if (action === 'decline') {
          const shouldRefund = c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held';
          await client.query(
            `UPDATE contracts
             SET status = 'declined',
                 payment_status = $2,
                 cancel_reason = 'Ditolak oleh talent via bot',
                 updated_at = NOW()
             WHERE id = $1`,
            [contractId, shouldRefund ? 'refunded' : c.payment_status]
          );

          if (shouldRefund) {
            await releaseEscrowMuse(client, {
              telegramId: c.client_id,
              amount: c.price,
              contractCode: c.contract_code,
              reason: 'Permintaan ditolak oleh talent',
              idempotencyKey: `decline_refund:${c.contract_code}`
            });
          }

          await client.query(
            `INSERT INTO contract_events (contract_id, actor_id, event_type, from_status, to_status, metadata)
             VALUES ($1, $2, 'booking_declined', $3, 'declined', $4::jsonb)`,
            [c.id, tgId, c.status, JSON.stringify({ via: 'bot', refunded: shouldRefund })]
          );

          return { action: 'declined', contract: c, refunded: shouldRefund };
        }

        const updated = await client.query(
          `UPDATE contracts
           SET status = 'confirmed',
               talent_accepted_at = NOW(),
               reschedule_payload = NULL,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [contractId]
        );

        await client.query(
          `INSERT INTO contract_events (contract_id, actor_id, event_type, from_status, to_status, metadata)
           VALUES ($1, $2, 'booking_accepted', $3, 'confirmed', '{"via":"bot"}'::jsonb)`,
          [c.id, tgId, c.status]
        );

        return { action: 'accepted', contract: { ...c, ...updated.rows[0] } };
      });

      await ctx.answerCallbackQuery({
        text: outcome.action === 'accepted' ? 'Order diterima!' : 'Order ditolak & saldo escrow dikembalikan.'
      });

      const c = outcome.contract;
      if (outcome.action === 'declined') {
        await ctx.editMessageText(`❌ Order <code>${c.contract_code}</code> telah ditolak.`, { parse_mode: 'HTML' });
        const refundNote = outcome.refunded
          ? ` Saldo <b>${c.price} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan ke available balance Anda.`
          : '';
        await sendSafeMessage(
          c.client_id,
          `Order <code>${c.contract_code}</code> dengan <b>${escapeHtml(c.stage_name)}</b> tidak dapat diterima saat ini.${refundNote}`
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
