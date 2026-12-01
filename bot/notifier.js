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

async function sendSafeMessage(chatId, text, extra = {}) {
  if (!botInstance || !chatId) return null;
  try {
    return await botInstance.api.sendMessage(String(chatId), text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra
    });
  } catch (err) {
    console.warn(`[NOTIFIER WARN] Gagal kirim pesan ke ${chatId}:`, err.message);
    return null;
  }
}

function buildTicketCard(contract, stageName, packageName) {
  const pkgTitle = packageName || contract.package_snapshot?.name || 'Private Session';
  const duration = contract.duration_minutes || contract.package_snapshot?.duration_minutes;
  const durationLabel = duration ? ` (${duration}m)` : '';

  return [
    `<b>DIGITAL SESSION PASS</b>  ·  <code>${escapeHtml(contract.contract_code)}</code>`,
    ``,
    `<b>${escapeHtml(stageName)}</b> — <i>${escapeHtml(pkgTitle)}${durationLabel}</i>`,
    `Nilai Kontrak: <b>${Number(contract.price || 0).toLocaleString('id-ID')} ${env.CURRENCY_SYMBOL}</b>`,
    ``,
    `<blockquote><i>"Good company doesn't follow a script. A moment, not a promise of forever."</i></blockquote>`
  ].join('\n');
}

/**
 * Notifikasi ke Talent saat ada permintaan reservasi masuk
 */
async function notifyTalentNewBooking(talentTelegramId, contract, clientName, packageName) {
  const pkgTitle = packageName || contract.package_snapshot?.name || 'Private Session';
  const kb = new InlineKeyboard()
    .text('Terima Reservasi', `booking:accept:${contract.id}`)
    .text('Tolak', `booking:decline:${contract.id}`);

  if (env.WEBAPP_URL) {
    kb.row().webApp('Buka Talent Studio', env.WEBAPP_URL);
  }

  const text = [
    `<b>RESERVASI BARU</b>  ·  <code>${escapeHtml(contract.contract_code)}</code>`,
    ``,
    `<b>${escapeHtml(clientName || 'Member')}</b> mengajukan <i>${escapeHtml(pkgTitle)}</i>`,
    `Nilai Kontrak: <b>${Number(contract.price || 0).toLocaleString('id-ID')} ${env.CURRENCY_SYMBOL}</b>`,
    contract.client_notes ? `\n<blockquote>"${escapeHtml(contract.client_notes)}"</blockquote>` : '',
    ``,
    `<i>Konfirmasi dalam ${env.REQUEST_TIMEOUT_MINUTES} menit sebelum kontrak kedaluwarsa.</i>`
  ].filter(Boolean).join('\n');

  return sendSafeMessage(talentTelegramId, text, { reply_markup: kb });
}

/**
 * Notifikasi tiket digital ke Client & Talent saat booking dikonfirmasi
 */
async function notifyBookingConfirmed(
  clientTelegramId,
  talentTelegramId,
  contract,
  stageName,
  packageName,
  contactLink = null
) {
  const ticketHtml = buildTicketCard(contract, stageName, packageName);

  const clientKb = new InlineKeyboard();
  if (contactLink) {
    clientKb.url(`Hubungi ${stageName}`, contactLink).row();
  }
  if (env.WEBAPP_URL) {
    clientKb.webApp('Buka Tiket Sesi', env.WEBAPP_URL);
  }

  const clientMsg = [
    ticketHtml,
    ``,
    `Reservasi Anda telah dikonfirmasi. Jaga kenyamanan dan boundaries yang disepakati selama sesi berlangsung.`
  ].join('\n');

  const talentKb = new InlineKeyboard();
  if (env.WEBAPP_URL) {
    talentKb.webApp('Buka Talent Studio', env.WEBAPP_URL);
  }

  const talentMsg = [
    ticketHtml,
    ``,
    `Kontrak aktif. Gunakan boundaries yang disepakati saat berinteraksi dengan klien.`
  ].join('\n');

  await Promise.all([
    sendSafeMessage(clientTelegramId, clientMsg, {
      reply_markup: clientKb.inline_keyboard.length > 0 ? clientKb : undefined
    }),
    sendSafeMessage(talentTelegramId, talentMsg, {
      reply_markup: talentKb.inline_keyboard.length > 0 ? talentKb : undefined
    })
  ]);
}

async function notifyClientBookingAccepted(clientTelegramId, contract, stageName, talentUsername = null) {
  const contactLink = talentUsername ? `https://t.me/${talentUsername}` : null;
  const ticketHtml = buildTicketCard(contract, stageName, contract.package_snapshot?.name);

  const kb = new InlineKeyboard();
  if (contactLink) {
    kb.url(`Hubungi ${stageName}`, contactLink).row();
  }
  if (env.WEBAPP_URL) {
    kb.webApp('Buka Tiket Sesi', env.WEBAPP_URL);
  }

  const msg = [
    ticketHtml,
    ``,
    `Reservasi Anda telah dikonfirmasi. Jaga kenyamanan dan boundaries yang disepakati selama sesi berlangsung.`
  ].join('\n');

  return sendSafeMessage(clientTelegramId, msg, {
    reply_markup: kb.inline_keyboard.length > 0 ? kb : undefined
  });
}

async function notifyClientBookingDeclined(clientTelegramId, contract, stageName) {
  const refunded = contract.payment_status === 'refunded' && Number(contract.price) > 0;
  const refundLine = refunded
    ? `\nSaldo <b>${Number(contract.price).toLocaleString('id-ID')} ${env.CURRENCY_SYMBOL}</b> telah dikembalikan ke dompet Anda.`
    : '';

  const msg = [
    `<b>RESERVASI DIBATALKAN</b>  ·  <code>${escapeHtml(contract.contract_code)}</code>`,
    ``,
    `Permintaan sesi bersama <b>${escapeHtml(stageName)}</b> belum dapat dipenuhi saat ini.${refundLine}`
  ].join('\n');

  return sendSafeMessage(clientTelegramId, msg);
}

/**
 * Notifikasi ke Talent saat menerima Animated Gift
 */
async function notifyTalentGiftReceived(talentTelegramId, gift, senderName, message = '') {
  const amount = Number(gift.amount || gift.price_muse || 0).toLocaleString('id-ID');
  const noteBlock = message ? `\n<blockquote>"${escapeHtml(message)}"</blockquote>` : '';

  const text = [
    `<b>APRESIASI BARU</b>  ·  <b>${amount} ${env.CURRENCY_SYMBOL}</b>`,
    ``,
    `<b>${escapeHtml(senderName || 'Pengagum Rahasia')}</b> mengirimkan koleksi <i>${escapeHtml(gift.name)}</i> untuk Anda.${noteBlock}`
  ].join('\n');

  const kb = new InlineKeyboard();
  if (env.WEBAPP_URL) {
    kb.webApp('Lihat di Studio', env.WEBAPP_URL);
  }

  return sendSafeMessage(talentTelegramId, text, {
    reply_markup: kb.inline_keyboard.length > 0 ? kb : undefined
  });
}

module.exports = {
  setBotInstance,
  getBotInstance,
  sendSafeMessage,
  notifyTalentNewBooking,
  notifyBookingConfirmed,
  notifyClientBookingAccepted,
  notifyClientBookingDeclined,
  notifyTalentGiftReceived
};
