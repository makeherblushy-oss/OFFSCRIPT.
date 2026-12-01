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
      kb.webApp(label || `Enter ${env.AGENCY_NAME}`, env.WEBAPP_URL).row();
    }
    if (extraButtons) {
      kb.text('Panduan', 'menu:guide')
        .text('Audisi Cast', 'menu:apply')
        .row()
        .text('House Rules', 'menu:rules')
        .text('Wallet', 'menu:wallet');
    }
    return kb;
  };

  function getWelcomeMessage(firstName) {
    return [
      `<b>${escapeHtml(env.AGENCY_NAME)}</b>`,
      `<i>Private Companion & Roleplay Club</i>`,
      ``,
      `Selamat datang, <b>${firstName}</b>.`,
      ``,
      `Ruang kurasi interaksi fiktif yang privat dan terstruktur. Setiap reservasi dilindungi escrow hingga sesi dikonfirmasi, lengkap dengan <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL}</b> saldo keanggotaan awal.`
    ].join('\n');
  }

  function getGuideMessage() {
    return [
      `<b>PANDUAN KEANGGOTAAN</b>`,
      `<i>Alur reservasi sesi di ${escapeHtml(env.AGENCY_NAME)}</i>`,
      ``,
      `<b>01. Aktivasi</b>`,
      `Masuk ke Mini App dan setujui House Rules untuk mengaktifkan saldo awal <b>${env.WELCOME_BONUS_MUSE} ${env.CURRENCY_SYMBOL}</b>.`,
      ``,
      `<b>02. Kurasi Cast</b>`,
      `Pilih companion melalui katalog <b>Discover</b> atau gunakan <b>Chemistry Finder</b> sesuai suasana dan gaya bicara Anda.`,
      ``,
      `<b>03. Kontrak & Escrow</b>`,
      `Ajukan paket durasi yang diinginkan. Saldo ditahan aman di escrow selama <b>${env.REQUEST_TIMEOUT_MINUTES} menit</b> menunggu konfirmasi Cast, dan kembali utuh jika dibatalkan.`,
      ``,
      `<b>04. Sesi & Apresiasi</b>`,
      `Mulai percakapan setelah tiket terbit. Anda dapat menutup kontrak di tab <b>Sessions</b> atau mengirimkan apresiasi virtual kapan saja.`
    ].join('\n');
  }

  function getApplyMessage() {
    return [
      `<b>AUDISI CAST — ${escapeHtml(env.AGENCY_NAME)}</b>`,
      `<i>Bergabung sebagai talent terkurasi dengan kendali penuh atas jadwal dan paket sesi.</i>`,
      ``,
      `<b>Kriteria</b>`,
      `Berusia minimal 18 tahun, memiliki karakter orisinal yang konsisten, serta menjaga etika roleplay konsensual dan batas privasi.`,
      ``,
      `<b>Format Pengajuan</b>`,
      `<blockquote>FORM CAST — OFFSCRIPT.`,
      `Telegram ID : (cek via @userinfobot)`,
      `Username : @username`,
      `Stage Name : `,
      `Koleksi : NEW WAVE / THE ICONS / WEST END / IT GIRLS`,
      `Tagline : `,
      `Vibe Tags : `,
      `Typing Style : Semi-Lit / Casual / Literate`,
      `Jam Aktif : 19.00 – 23.00 WIB</blockquote>`,
      ``,
      `Kirimkan data di atas kepada Concierge untuk peninjauan profil.`
    ].join('\n');
  }

  function getRulesMessage() {
    return [
      `<b>HOUSE RULES</b>  ·  <code>${ACTIVE_RULES_VERSION}</code>`,
      ``,
      `<b>Fictional & Consensual</b>`,
      `Seluruh interaksi berlangsung dalam batas roleplay fiktif atas persetujuan bersama.`,
      ``,
      `<b>Time-Bound Contract</b>`,
      `Setiap reservasi terikat durasi sesi yang disepakati, bukan kepemilikan atas Cast.`,
      ``,
      `<b>Zero Tolerance</b>`,
      `Pelanggaran privasi, doxing, pelecehan, atau pemaksaan informasi OOC berakibat pencabutan akses permanen.`,
      ``,
      `<b>Escrow & Gifts</b>`,
      `Saldo MUSE dilindungi escrow selama reservasi. Seluruh gift bersifat sukarela.`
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
      reply_markup: openAppKeyboard(`Enter ${env.AGENCY_NAME}`)
    });
  });

  bot.command(['apply', 'daftar'], async (ctx) => {
    await ctx.reply(getApplyMessage(), {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard(`Lihat Katalog`)
    });
  });

  bot.command(['club', 'discover', 'gifts', 'studio'], async (ctx) => {
    const cmd = ctx.message?.text?.split(' ')[0]?.replace('/', '') || 'club';
    const labels = {
      club: `Enter ${env.AGENCY_NAME}`,
      discover: 'Buka Discover',
      gifts: 'Buka Gift Theater',
      studio: 'Buka Studio'
    };

    await ctx.reply(
      `Akses langsung ke ruang <b>${cmd.toUpperCase()}</b> tersedia melalui aplikasi.`,
      {
        parse_mode: 'HTML',
        reply_markup: openAppKeyboard(labels[cmd], false)
      }
    );
  });

  bot.command('help', async (ctx) => {
    const helpText = [
      `<b>CONCIERGE DIRECTORY</b>`,
      `<i>${escapeHtml(env.AGENCY_NAME)}</i>`,
      ``,
      `<b>Navigasi</b>`,
      `/start  ·  /guide  ·  /apply  ·  /rules`,
      ``,
      `<b>Wallet & Reservasi</b>`,
      `/wallet  ·  /checkin  ·  /redeem <code>KODE</code>  ·  /sessions`,
      ``,
      `<b>Cast & Governance</b>`,
      `/availability  ·  /chatid  ·  /backup`
    ].join('\n');

    await ctx.reply(helpText, { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command(['rules', 'terms'], async (ctx) => {
    await ctx.reply(getRulesMessage(), { parse_mode: 'HTML', reply_markup: openAppKeyboard() });
  });

  bot.command('privacy', async (ctx) => {
    const text = [
      `<b>PRIVACY POLICY</b>`,
      `<i>${escapeHtml(env.AGENCY_NAME)}</i>`,
      ``,
      `Data yang disimpan terbatas pada Telegram ID, alias, kontrak sesi, dan catatan ledger internal. Username Cast tetap privat hingga reservasi dikonfirmasi.`
    ].join('\n');

    await ctx.reply(text, { parse_mode: 'HTML' });
  });

  bot.command('support', async (ctx) => {
    await ctx.reply(
      `<b>CONCIERGE SUPPORT</b>\n\nUntuk kendala sesi atau laporan pelanggaran, buka tab <b>Sessions</b> di dalam aplikasi lalu pilih <b>Report / Support</b> pada tiket terkait.`,
      { parse_mode: 'HTML', reply_markup: openAppKeyboard('Buka Sessions', false) }
    );
  });

  bot.command('chatid', async (ctx) => {
    await ctx.reply(
      `<code>${ctx.chat.id}</code>  ·  ${ctx.chat.type}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('backup', async (ctx) => {
    if (String(ctx.from.id) !== String(env.OWNER_TELEGRAM_ID)) {
      return ctx.reply('Akses ditolak.');
    }
    const waitMsg = await ctx.reply('Menyiapkan arsip database...');
    try {
      const info = await sendDatabaseBackup('MANUAL_OWNER');
      await ctx.api.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
      return ctx.reply(
        `<b>BACKUP SELESAI</b>\n<code>${info.fileName}</code>  ·  ${info.tableCount} tabel (${info.totalRows} baris)`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      return ctx.reply(`Backup gagal: ${err.message}`);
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
          'Akun belum diaktivasi. Masuk ke aplikasi untuk mengklaim saldo awal.',
          { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
        );
      }
      const u = userRes.rows[0];
      const msg = [
        `<b>MEMBER WALLET</b>`,
        ``,
        `Available  —  <b>${u.muse_balance} ${env.CURRENCY_SYMBOL}</b>`,
        `Escrow  —  <b>${u.reserved_balance || 0} ${env.CURRENCY_SYMBOL}</b>`,
        ``,
        `<i>Gunakan /checkin untuk klaim harian.</i>`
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
      return ctx.reply('Akun belum diaktivasi. Masuk ke aplikasi terlebih dahulu.', {
        reply_markup: openAppKeyboard()
      });
    }

    const u = userRes.rows[0];
    const msg = [
      `<b>MEMBER WALLET</b>`,
      ``,
      `Available  —  <b>${u.muse_balance} ${env.CURRENCY_SYMBOL}</b>`,
      `Escrow  —  <b>${u.reserved_balance || 0} ${env.CURRENCY_SYMBOL}</b>`,
      ``,
      `<i>Gunakan /checkin untuk klaim harian.</i>`
    ].join('\n');

    return ctx.reply(msg, { parse_mode: 'HTML', reply_markup: openAppKeyboard('Buka Wallet', false) });
  });

  bot.command('checkin', async (ctx) => {
    const tgId = String(ctx.from.id);
    try {
      const result = await claimDailyMuse(tgId);
      return ctx.reply(
        `<b>DAILY CHECK-IN</b>\n+${env.DAILY_CLAIM_MUSE} ${env.CURRENCY_SYMBOL} ditambahkan.\n\nSaldo tersedia: <b>${result.balance} ${env.CURRENCY_SYMBOL}</b>`,
        { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
      );
    } catch (err) {
      if (err.message === 'USER_NOT_FOUND') {
        return ctx.reply('Buka aplikasi terlebih dahulu untuk mengaktifkan akun Anda.', {
          reply_markup: openAppKeyboard()
        });
      }
      if (err.message === 'DAILY_ALREADY_CLAIMED') {
        return ctx.reply('Check-in hari ini sudah diklaim. Kembali lagi besok.');
      }
      return ctx.reply('Gagal memproses check-in saat ini.');
    }
  });

  bot.command('redeem', async (ctx) => {
    const tgId = String(ctx.from.id);
    const rawCode = ctx.message?.text?.split(/\s+/)[1] || '';
    if (!rawCode) {
      return ctx.reply('Format: <code>/redeem KODE</code>', { parse_mode: 'HTML' });
    }

    try {
      const result = await redeemPromoCode(tgId, rawCode);
      return ctx.reply(
        `<b>PROMO REDEEMED</b>\n${escapeHtml(result.entry.description)}\n\nSaldo tersedia: <b>${result.balance} ${env.CURRENCY_SYMBOL}</b>`,
        { parse_mode: 'HTML', reply_markup: openAppKeyboard() }
      );
    } catch (err) {
      const map = {
        USER_NOT_FOUND: 'Aktifkan akun di dalam aplikasi terlebih dahulu.',
        PROMO_NOT_FOUND: 'Kode promo tidak ditemukan.',
        PROMO_INACTIVE: 'Kode promo sudah tidak aktif.',
        PROMO_EXPIRED: 'Masa berlaku kode promo telah habis.',
        PROMO_QUOTA_EXCEEDED: 'Kuota kode promo sudah terpenuhi.',
        PROMO_ALREADY_REDEEMED: 'Kode promo ini sudah pernah Anda gunakan.'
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
      return ctx.reply('Belum ada riwayat sesi.', { reply_markup: openAppKeyboard() });
    }

    const lines = res.rows.map(
      (r) => `<code>${r.contract_code}</code>  ·  <b>${escapeHtml(r.stage_name)}</b> (${escapeHtml(r.package_name)}) — <i>${r.status.toUpperCase()}</i>`
    );

    return ctx.reply(`<b>RIWAYAT SESI TERAKHIR</b>\n\n${lines.join('\n')}`, {
      parse_mode: 'HTML',
      reply_markup: openAppKeyboard('Lihat Semua Sesi', false)
    });
  });

  bot.command('availability', async (ctx) => {
    const tgId = String(ctx.from.id);
    const talentRes = await query(
      'SELECT id, stage_name, availability FROM talents WHERE telegram_id = $1',
      [tgId]
    );

    if (talentRes.rowCount === 0) {
      return ctx.reply('Akses khusus Cast terdaftar.');
    }

    const t = talentRes.rows[0];
    const kb = new InlineKeyboard()
      .text('Available', `avail:available:${t.id}`)
      .text('Rest Mode', `avail:rest:${t.id}`)
      .text('Away', `avail:away:${t.id}`);

    return ctx.reply(
      `<b>${escapeHtml(t.stage_name)}</b>  ·  <code>${t.availability.toUpperCase()}</code>\nPilih status ketersediaan:`,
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

    await ctx.answerCallbackQuery({ text: `Status: ${nextStatus.toUpperCase()}` });
    return ctx.editMessageText(
      `<b>${escapeHtml(updated.rows[0].stage_name)}</b>  ·  <code>${nextStatus.toUpperCase()}</code>`,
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
        text: outcome.action === 'accepted' ? 'Reservasi diterima' : 'Reservasi ditolak'
      });

      const c = outcome.contract;
      if (outcome.action === 'declined') {
        await ctx.editMessageText(
          `<b>RESERVASI DITOLAK</b>  ·  <code>${c.contract_code}</code>`,
          { parse_mode: 'HTML' }
        );
        const refundNote = outcome.refunded
          ? `\nSaldo <b>${c.price} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan ke dompet Anda.`
          : '';
        await sendSafeMessage(
          c.client_id,
          `<b>RESERVASI DIBATALKAN</b>\nPermintaan <code>${c.contract_code}</code> dengan <b>${escapeHtml(c.stage_name)}</b> belum dapat diterima.${refundNote}`
        );
      } else {
        await ctx.editMessageText(
          `<b>RESERVASI DITERIMA</b>  ·  <code>${c.contract_code}</code>`,
          { parse_mode: 'HTML' }
        );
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
