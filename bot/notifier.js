const { InlineKeyboard } = require('grammy');
const env = require('../config/env');

let botInstance = null;

function setBotInstance(bot) {
  botInstance = bot;
}

function getBotInstance() {
  return botInstance;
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
    `Kode Kontrak: <code>${contract.contract_code}</code>`,
    `Paket: <b>${packageName}</b>`,
    `Nilai: <b>${contract.price} ${env.CURRENCY_SYMBOL}</b>`,
    ``,
    `Terima jika sesuai kapasitas dan jadwal Anda (batas konfirmasi ${env.REQUEST_TIMEOUT_MINUTES} menit). Menolak tidak dikenai penalti.`
  ].join('\n');

  return sendSafeMessage(talentTelegramId, text, { reply_markup: keyboard });
}

/**
 * Konfirmasi booking diterima + kirim Digital Session Ticket ke Client & Talent
 */
async function notifyBookingConfirmed(clientTelegramId, talentTelegramId, contract, talentName, packageName, contactLink) {
  const ticketText = [
    `<b>🎫 DIGITAL SESSION TICKET — ${env.AGENCY_NAME}</b>`,
    `<i>Good company. Better stories.</i>`,
    `────────────────────`,
    `<b>CONTRACT:</b> <code>${contract.contract_code}</code>`,
    `<b>COMPANION:</b> ${talentName}`,
    `<b>SESSION TYPE:</b> ${packageName}`,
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
    `Dari: <b>${senderName}</b>`,
    `Koleksi: <b>${gift.name}</b> (${gift.amount} ${env.CURRENCY_SYMBOL})`,
    message ? `Pesan: <i>"${message}"</i>` : ''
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
  notifyBookingConfirmed,
  notifyTalentGiftReceived
};
