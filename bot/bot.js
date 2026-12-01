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
const { sendDatabaseBackup } = require('../utils/telemetryAndBackup');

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

  const openAppKeyboard = (label = null, extraButtons = true) => {
    const kb = new InlineKeyboard();
    if (env.WEBAPP_URL) {
      kb.webApp(label || `✦ Enter ${env.AGENCY_NAME}`, env.WEBAPP_URL).row();
    }
    if (extraButtons) {
      kb.text('📖 Panduan Member', 'menu:guide')
        .text('🎭 Daftar Cast', 'menu:apply')
        .row()
        .text('📜 House Rules', 'menu:rules')
        .text('💎 Cek Wallet', 'menu:wallet');
    }
    return kb;
  };

  function getWelcomeMessage(firstName) {
    return [
      `<b>${escapeHtml(env.AGENCY_NAME)}</b> — <i>Private Companion & Roleplay Club</i>`,
      `Selamat datang, <b>${firstName}</b>.`,
      ``,
      `Ruang kurasi interaksi fiktif yang hangat, privat, dan terstruktur dengan kontrak sesi transparan.`,
      ``,
      `<b>Keanggotaan Anda mencakup:</b>`,
      `• <b>Curated Cast & Chemistry Finder</b> — Temukan companion sesuai mood & gaya bicara`,
      `• <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL} Welcome Bonus</b> & klaim check-in harian`,
      `• <b>Escrow Protection</b> — Saldo aman hingga sesi dikonfirmasi`,
      ``,
      `Pilih menu di bawah untuk memulai.`
    ].join('\n');
  }

  function getGuideMessage() {
    return [
      `<b>PANDUAN MEMBER — STEP BY STEP</b>`,
      `<i>Cara kerja reservasi sesi di ${escapeHtml(env.AGENCY_NAME)}:</i>`,
      ``,
      `<b>1. Masuk & Aktivasi Saldo</b>`,
      `Buka Mini App dan setujui <i>House Rules</i>. Saldo awal <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL}</b> otomatis aktif di dompet Anda.`,
      ``,
      `<b>2. Pilih Companion (Cast)</b>`,
      `Jelajahi katalog <b>Discover</b> atau gunakan <b>Chemistry Finder</b> untuk mencocokkan vibe, bahasa, dan gaya komunikasi.`,
      ``,
      `<b>3. Ajukan Reservasi Sesi</b>`,
      `Pilih paket durasi pada profil Cast, isi catatan sapaan awal, lalu kirim permintaan. Saldo akan ditahan sementara di <b>Escrow</b>.`,
      ``,
      `<b>4. Konfirmasi & Mulai Sesi</b>`,
      `Cast memiliki waktu <b>${env.REQUEST_TIMEOUT_MINUTES} menit</b> untuk menerima order. Jika ditolak atau kedaluwarsa, saldo kembali 100% secara otomatis.`,
      ``,
      `<b>5. Selesaikan & Apresiasi</b>`,
      `Setelah durasi selesai, akhiri kontrak di tab <b>Sessions</b> atau kirim <i>Animated Gift</i> sebagai apresiasi.`
    ].join('\n');
  }

  function getApplyMessage() {
    return [
      `<b>AUDISI & PENDAFTARAN CAST — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      `<i>Bergabunglah sebagai talent terkurasi dan kelola jadwal serta paket sesi Anda secara mandiri.</i>`,
      ``,
      `<b>Syarat Utama:</b>`,
      `• Berusia minimal <b>18 tahun</b> & memahami etika roleplay konsensual`,
      `• Memiliki karakter orisinal, konsisten, dan komunikatif`,
      `• Komitmen menjaga batas privasi (<i>boundaries</i>) dan ketepatan waktu sesi`,
      ``,
      `<b>Format Pendaftaran (Salin & Kirim ke Concierge / Owner):</b>`,
      `<pre>FORM PENDAFTARAN CAST — OFFSCRIPT.`,
      `• Telegram ID   : (cek via @userinfobot)`,
      `• Username      : @username`,
      `• Stage Name    : `,
      `• Koleksi       : NEW WAVE / THE ICONS / WEST END / IT GIRLS`,
      `• Tagline       : (1 kalimat karakter Anda)`,
      `• Vibe Tags     : (contoh: Gentleman, Witty, Warm)`,
      `• Gaya Typing   : Semi-Lit / Casual & Banter / Literate`,
      `• Jam Aktif     : (contoh: 19.00 - 23.00 WIB)</pre>`,
      ``,
      `Tim kurasi akan meninjau profil Anda dan mengaktifkan akses <b>Talent Studio</b>.`
    ].join('\n');
  }

  function getRulesMessage() {
    return [
      `<b>HOUSE RULES (${ACTIVE_RULES_VERSION}) — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      ``,
      `<b>1. Fictional & Consensual</b>`,
      `Seluruh interaksi berlangsung dalam batas roleplay fiktif atas persetujuan bersama.`,
      ``,
      `<b>2. Time-Bound Session</b>`,
      `Reservasi adalah kontrak sesi berdurasi terbatas, bukan kepemilikan atas Cast.`,
      ``,
      `<b>3. Zero Tolerance</b>`,
      `Dilarang konten NSFW eksplisit, pelecehan, doxing, atau pemaksaan informasi OOC.`,
      ``,
      `<b>4. Escrow & Voluntary Gifts</b>`,
      `Saldo MUSE dilindungi escrow selama reservasi. Animated Gift bersifat sukarela tanpa kewajiban tambahan.`
    ].join('\n');
  }

  bot.command('start', async (ctx) => {
    const firstName = escapeHtml(ctx.from?.first_name || 'Guest');
    await ctx.reply(getWelcomeMessage(firstName), {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard()
    });
  });

  bot.command(['guide', 'tutorial'], async (ctx) => {
    await ctx.reply(getGuideMessage(), {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard(`✦ Buka ${env.AGENCY_NAME}`)
    });
  });

  bot.command(['apply', 'daftar'], async (ctx) => {
    await ctx.reply(getApplyMessage(), {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard(`✦ Lihat Katalog Cast`)
    });
  });

  bot.command(['club', 'discover', 'gifts', 'studio'], async (ctx) => {
    const cmd = ctx.message?.text?.split(' ')[0]?.replace('/', '') || 'club';
    const labels = {
      club: `✦ Enter ${env.AGENCY_NAME}`,
      discover: '✦ Buka Katalog Discover',
      gifts: '✦ Buka Gift Theater',
      studio: '✦ Buka Backstage Studio'
    };

    await ctx.reply(
      `Akses langsung ke ruang <b>${cmd.toUpperCase()}</b> tersedia di dalam Mini App.`,
      {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard(labels[cmd], false)
      }
    );
  });

  bot.command('help', async (ctx) => {
    const helpText = [
      `<b>CONCIERGE DIRECTORY — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      ``,
      `<b>Navigasi Utama</b>`,
      `• /start — Beranda & pintu masuk club`,
      `• /guide — Panduan reservasi step-by-step`,
      `• /apply — Syarat & format pendaftaran Cast`,
      `• /rules — House Rules aktif (${ACTIVE_RULES_VERSION})`,
      ``,
      `<b>Dompet & Sesi</b>`,
      `• /wallet — Cek saldo available & escrow`,
      `• /checkin — Klaim reward harian (+${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL})`,
      `• /redeem <code>KODE</code> — Tukarkan kode promo`,
      `• /sessions — 5 tiket reservasi terakhir`,
      ``,
      `<b>Khusus Cast & Owner</b>`,
      `• /availability — Ganti status Available / Rest Mode / Away`,
      `• /chatid — Cek ID chat / grup log`,
      `• /backup — Kirim backup database sekarang (Owner)`
    ].join('\n');

    await ctx.reply(helpText, { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command(['rules', 'terms'], async (ctx) => {
    await ctx.reply(getRulesMessage(), { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command('privacy', async (ctx) => {
    const text = [
      `<b>KEBIJAKAN PRIVASI — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      ``,
      `• Kami hanya menyimpan Telegram ID, alias, preferensi sesi, kontrak, dan catatan ledger internal.`,
      `• Username Cast tetap privat dan hanya dibuka setelah kontrak reservasi dikonfirmasi.`,
      `• Anda memiliki kendali penuh atas visibilitas profil maupun penghapusan data melalui Concierge.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML' });
  });

  bot.command('support', async (ctx) => {
    await ctx.reply(
      `<b>CONCIERGE SUPPORT & REPORT</b>\n\nUntuk kendala transaksi, sengketa sesi, atau laporan pelanggaran etika, buka tab <b>Sessions</b> di Mini App lalu tekan <b>Report / Support</b> dengan menyertakan kode tiket Anda.`,
      { parse_mode: 'HTML', reply_markup: openAppKeyboard('✦ Buka Tab Sessions', false) }
    );
  });

  bot.command('chatid', async (ctx) => {
    await ctx.reply(
      `Chat ID: <code>${ctx.chat.id}</code>\nType: <b>${ctx.chat.type}</b>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('backup', async (ctx) => {
    if (String(ctx.from.id) !== String(env.OWNER_TELEGRAM_ID)) {
      return ctx.reply('Perintah ini hanya untuk Owner.');
    }
    const waitMsg = await ctx.reply('⏳ Menyiapkan backup seluruh tabel database...');
    try {
      const info = await sendDatabaseBackup('MANUAL_OWNER');
      await ctx.api.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
      return ctx.reply(
        `✅ Backup selesai: <code>${info.fileName}</code> (${info.tableCount} tabel, ${info.totalRows} baris).`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      return ctx.reply(`❌ Gagal membuat backup: ${err.message}`);
    }
  });

  bot.callbackQuery(/^menu:(guide|apply|rules|wallet)$/, async (ctx) => {
    const section = ctx.match[1];
    await ctx.answerCallbackQuery();

    if (section === 'guide') {
      return ctx.editMessageText(getGuideMessage(), {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard()
      });
    }
    if (section === 'apply') {
      return ctx.editMessageText(getApplyMessage(), {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard()
      });
    }
    if (section === 'rules') {
      return ctx.editMessageText(getRulesMessage(), {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard()
      });
    }
    if (section === 'wallet') {
      const tgId = String(ctx.from.id);
      const userRes = await query(
        'SELECT muse_balance, reserved_balance FROM users WHERE telegram_id = $1',
        [tgId]
      );
      if (userRes.rowCount === 0) {
        return ctx.editMessageText(
          'Akun Anda belum diaktivasi. Tekan tombol di bawah untuk masuk ke Mini App.',
          { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
        );
      }
      const u = userRes.rows[0];
      const msg = [
        `<b>WALLET — ${escapeHtml(env.CURRENCY_NAME)}</b>`,
        ``,
        `• Available Balance: <b>${u.muse_balance} ${env.CURRENCY_SYMBOL}</b>`,
        `• Reserved (Escrow): <b>${u.reserved_balance || 0} ${env.CURRENCY_SYMBOL}</b>`,
        ``,
        `Gunakan <code>/checkin</code> untuk klaim harian atau buka Mini App untuk riwayat transaksi.`
      ].join('\n');
      return ctx.editMessageText(msg, {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard()
      });
    }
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
      ``,
      `• Available Balance: <b>${u.muse_balance} ${env.CURRENCY_SYMBOL}</b>`,
      `• Reserved (Escrow): <b>${u.reserved_balance || 0} ${env.CURRENCY_SYMBOL}</b>`,
      ``,
      `Gunakan <code>/checkin</code> untuk klaim harian atau buka aplikasi untuk riwayat lengkap.`
    ].join('\n');

    return ctx.reply(msg, { parse_mode: 'HTML', reply_markup: openAppKeyboard('✦ Buka Wallet', false) });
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
      reply_markup: openAppKeyboard('✦ Lihat Tiket di App', false)
    });
  });

  bot.command('availability', async (ctx) => {
    const tgId = String(ctx.from.id);
    const talentRes = await query(
      'SELECT id, stage_name, availability FROM talents WHERE telegram_id = $1',
      [tgId]
    );

    if (talentRes.rowCount === 0) {
      return ctx.reply('Perintah ini hanya tersedia untuk akun Cast terdaftar.');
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

    await ctx.answerCallbackQuery({ text: `Status diubah ke ${nextStatus.toUpperCase()}` });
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
