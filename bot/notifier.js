const { InlineKeyboard } = require('grammy');
const env = require('../config/env');

let botInstance = null;

function setBotInstance(bot) {
  botInstance = bot;
}

function getBotInstance() {
  return botInstance;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
}

/**
 * Mengirim pesan aman ke PM Telegram user tanpa membuat server crash
 * jika user belum memulai chat dengan bot.
 */
async function sendSafeMessage(telegramId, text, options = {}) {
  if (!botInstance || !telegramId) return false;
  try {
    await botInstance.api.sendMessage(String(telegramId), text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...options
    });
    return true;
  } catch (err) {
    console.warn(`[BOT NOTIFY] Gagal kirim PM ke ${telegramId}: ${err.message}`);
    return false;
  }
}

/**
 * Notifikasi permintaan booking baru ke PM Talent (dengan tombol Terima / Tolak)
 */
async function notifyTalentNewRequest(talentTelegramId, contract, packageName) {
  const keyboard = new InlineKeyboard()
    .text('✅ Terima Order', `booking:accept:${contract.id}`)
    .text('❌ Tolak', `booking:decline:${contract.id}`);

  const text = [
    `<b>✦ REQUEST BOOKING BARU</b>`,
    `Kode Tiket: <code>${escapeHtml(contract.contract_code)}</code>`,
    `Paket: <b>${escapeHtml(packageName)}</b>`,
    `Nilai Escrow: <b>${contract.price} ${env.CURRENCY_SYMBOL}</b>`,
    ``,
    `Terima jika sesuai kapasitas dan jadwal Anda (batas konfirmasi ${env.REQUEST_TIMEOUT_MINUTES} menit). Menolak tidak dikenai penalti.`
  ].join('\n');

  return sendSafeMessage(talentTelegramId, text, { reply_markup: keyboard });
}

/**
 * Konfirmasi booking diterima via Mini App Studio ke Client
 */
async function notifyClientBookingAccepted(clientTelegramId, contract, talentName, talentUsername) {
  const packageName = contract.package_snapshot?.name || 'Session Package';
  const contactLink = talentUsername ? `https://t.me/${talentUsername}` : null;

  const ticketText = [
    `<b>YOUR TICKET IS READY — ${escapeHtml(env.AGENCY_NAME)}</b>`,
    `<i>Good company doesn't follow a script.</i>`,
    `────────────────────`,
    `<b>TICKET:</b> <code>${escapeHtml(contract.contract_code)}</code>`,
    `<b>COMPANION:</b> ${escapeHtml(talentName)}`,
    `<b>SESSION:</b> ${escapeHtml(packageName)}`,
    `<b>RESERVED:</b> ${contract.price} ${env.CURRENCY_SYMBOL}`,
    `────────────────────`,
    `Reservasi Anda telah diterima. Silakan mulai interaksi sesuai jadwal & boundaries yang disepakati.`
  ].join('\n');

  const clientKeyboard = new InlineKeyboard();
  if (contactLink) {
    clientKeyboard.url('💬 Mulai Chat Companion', contactLink).row();
  }
  if (env.WEBAPP_URL) {
    clientKeyboard.webApp('🎫 Buka Session Ticket', `${env.WEBAPP_URL}?tab=sessions`);
  }

  return sendSafeMessage(clientTelegramId, ticketText, { reply_markup: clientKeyboard });
}

/**
 * Notifikasi booking ditolak oleh Talent via Mini App Studio ke Client
 */
async function notifyClientBookingDeclined(clientTelegramId, contract, talentName) {
  const refunded = contract.currency === 'MUSE' && contract.price > 0 && contract.payment_status === 'refunded';
  const refundLine = refunded
    ? `\n<b>${contract.price} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan sepenuhnya ke available balance Anda.`
    : '';

  const text = [
    `<b>RESERVATION DECLINED</b>`,
    ``,
    `Permintaan reservasi <code>${escapeHtml(contract.contract_code)}</code> dengan <b>${escapeHtml(talentName)}</b> tidak dapat diterima saat ini.${refundLine}`
  ].join('\n');

  const kb = new InlineKeyboard();
  if (env.WEBAPP_URL) {
    kb.webApp('✦ Eksplorasi Cast Lain', `${env.WEBAPP_URL}?tab=discover`);
  }

  return sendSafeMessage(clientTelegramId, text, { reply_markup: kb });
}

/**
 * Konfirmasi booking diterima via Bot Callback + kirim Digital Session Ticket ke Client & Talent
 */
async function notifyBookingConfirmed(clientTelegramId, talentTelegramId, contract, talentName, packageName, contactLink) {
  const ticketText = [
    `<b>🎫 DIGITAL SESSION TICKET — ${escapeHtml(env.AGENCY_NAME)}</b>`,
    `<i>Good company doesn't follow a script.</i>`,
    `────────────────────`,
    `<b>CONTRACT:</b> <code>${escapeHtml(contract.contract_code)}</code>`,
    `<b>COMPANION:</b> ${escapeHtml(talentName)}`,
    `<b>SESSION TYPE:</b> ${escapeHtml(packageName)}`,
    `<b>PRICE:</b> ${contract.price} ${env.CURRENCY_SYMBOL}`,
    `────────────────────`,
    `<i>A moment, not a promise of forever.</i>`
  ].join('\n');

  const clientKeyboard = new InlineKeyboard();
  if (contactLink) {
    clientKeyboard.url('💬 Mulai Chat Companion', contactLink).row();
  }
  if (env.WEBAPP_URL) {
    clientKeyboard.webApp('📋 Buka Detail Kontrak', `${env.WEBAPP_URL}?tab=sessions`);
  }

  await sendSafeMessage(
    clientTelegramId,
    `${ticketText}\n\nBooking dikonfirmasi. Sesi dapat dimulai sesuai jadwal dan boundaries yang disepakati.`,
    { reply_markup: clientKeyboard }
  );

  const talentKeyboard = new InlineKeyboard();
  if (env.WEBAPP_URL) {
    talentKeyboard.webApp('🗂 Buka Talent Workspace', `${env.WEBAPP_URL}?tab=sessions`);
  }

  await sendSafeMessage(
    talentTelegramId,
    `${ticketText}\n\nOrder telah Anda terima. Gunakan boundaries yang disepakati saat berinteraksi dengan klien.`,
    { reply_markup: talentKeyboard }
  );
}

/**
 * Mengirim notifikasi & animasi .webm gift ke PM Talent
 */
async function notifyTalentGiftReceived(talentTelegramId, gift, senderName, message) {
  const caption = [
    `<b>🎁 APRESIASI BARU DITERIMA</b>`,
    `Dari: <b>${escapeHtml(senderName)}</b>`,
    `Koleksi: <b>${escapeHtml(gift.name)}</b> (${gift.amount} ${env.CURRENCY_SYMBOL})`,
    message ? `Pesan: <i>"${escapeHtml(message)}"</i>` : ''
  ].filter(Boolean).join('\n');

  if (botInstance && gift.webm_url) {
    try {
      await botInstance.api.sendAnimation(String(talentTelegramId), gift.webm_url, {
        caption,
        parse_mode: 'HTML'
      });
      return true;
    } catch {
      // Fallback ke pesan teks jika URL .webm lokal belum dapat diakses server Telegram
    }
  }

  return sendSafeMessage(talentTelegramId, caption);
}

module.exports = {
  setBotInstance,
  getBotInstance,
  sendSafeMessage,
  notifyTalentNewRequest,
  notifyClientBookingAccepted,
  notifyClientBookingDeclined,
  notifyBookingConfirmed,
  notifyTalentGiftReceived
};
