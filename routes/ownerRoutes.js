const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { query, withTransaction } = require('../database/db');
const { mutateMuseBalance } = require('../database/ledger');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.webm', '.png', '.jpg', '.jpeg', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) {
      return cb(new Error('Format file harus .webm, .png, .jpg, atau .webp'));
    }
    return cb(null, true);
  }
});

async function logAudit(actorId, action, targetType, targetId, details = {}) {
  await query(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [actorId, action, targetType, String(targetId || ''), JSON.stringify(details)]
  );
}

router.use(requireRole('owner'));

/**
 * POST /api/owner/upload
 * Upload aset foto muse atau animasi .webm gift ke /public/uploads
 */
router.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ ok: false, message: 'Tidak ada file yang diunggah.' });
  }
  const publicUrl = `/uploads/${req.file.filename}`;
  return res.json({ ok: true, url: publicUrl });
});

/**
 * POST /api/owner/talents
 * Mendaftarkan talent resmi baru ke katalog
 */
router.post('/talents', async (req, res) => {
  try {
    const {
      telegramId,
      stageName,
      tagline = '',
      collection = 'OFF SCRIPT',
      bio = '',
      vibeTags = [],
      languages = ['Indonesian'],
      typingStyle = 'Casual & Expressive',
      activeHours = '19.00 - 23.00 WIB',
      responseMode = 'casual',
      photos = [],
      rank = 'Rookie Cast',
      isFeatured = false,
      boundaries = {}
    } = req.body;

    if (!telegramId || !stageName) {
      return res.status(400).json({ ok: false, message: 'Telegram ID dan Stage Name wajib diisi.' });
    }

    const result = await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (telegram_id, first_name, role, is_adult_verified, terms_accepted_at, muse_balance)
         VALUES ($1, $2, 'talent', TRUE, NOW(), 150)
         ON CONFLICT (telegram_id) DO UPDATE
         SET role = CASE WHEN users.role = 'owner' THEN 'owner' ELSE 'talent' END,
             is_adult_verified = TRUE,
             updated_at = NOW()`,
        [String(telegramId).trim(), stageName.trim()]
      );

      const inserted = await client.query(
        `INSERT INTO talents (
          telegram_id, stage_name, tagline, collection, bio, vibe_tags, languages,
          typing_style, active_hours, response_mode, photos, rank, is_featured, boundaries
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        RETURNING *`,
        [
          String(telegramId).trim(),
          stageName.trim(),
          tagline.trim(),
          collection,
          bio.trim(),
          Array.isArray(vibeTags) ? vibeTags : [],
          Array.isArray(languages) ? languages : ['Indonesian'],
          typingStyle,
          activeHours,
          responseMode,
          Array.isArray(photos) ? photos : [],
          rank,
          Boolean(isFeatured),
          JSON.stringify(boundaries)
        ]
      );

      const talent = inserted.rows[0];
      await client.query(
        `INSERT INTO service_packages (talent_id, name, description, duration_minutes, price_muse, is_adult_only)
         VALUES ($1, 'Casual Companion', 'Obrolan santai dan interaksi sesuai gaya karakter.', 60, 50, FALSE)`,
        [talent.id]
      );

      return talent;
    });

    await logAudit(req.user.telegram_id, 'CREATE_TALENT', 'talent', result.id, { stageName });
    return res.json({ ok: true, talent: result, message: `${stageName} resmi ditambahkan ke katalog.` });
  } catch (err) {
    console.error('[OWNER CREATE TALENT]', err.message);
    return res.status(400).json({ ok: false, message: `Gagal menambah talent: ${err.message}` });
  }
});

/**
 * DELETE /api/owner/talents/:id
 * Menghapus talent dari katalog agensi
 */
router.delete('/talents/:id', async (req, res) => {
  try {
    const talentId = req.params.id;
    const deleted = await query(
      'DELETE FROM talents WHERE id = $1 RETURNING id, telegram_id, stage_name',
      [talentId]
    );

    if (deleted.rowCount === 0) {
      return res.status(404).json({ ok: false, message: 'Talent tidak ditemukan.' });
    }

    const row = deleted.rows[0];
    await query(
      `UPDATE users SET role = 'client' WHERE telegram_id = $1 AND role = 'talent'`,
      [row.telegram_id]
    );

    await logAudit(req.user.telegram_id, 'DELETE_TALENT', 'talent', row.id, { stageName: row.stage_name });
    return res.json({ ok: true, message: `Talent ${row.stage_name} telah dihapus dari katalog.` });
  } catch (err) {
    console.error('[OWNER DELETE TALENT]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menghapus talent.' });
  }
});

/**
 * POST /api/owner/packages
 * Menambahkan paket layanan baru pada talent tertentu
 */
router.post('/packages', async (req, res) => {
  try {
    const { talentId, name, description = '', durationMinutes = 60, priceMuse = 50, isAdultOnly = false } = req.body;
    const pkg = await query(
      `INSERT INTO service_packages (talent_id, name, description, duration_minutes, price_muse, is_adult_only)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [talentId, name, description, parseInt(durationMinutes, 10), parseInt(priceMuse, 10), Boolean(isAdultOnly)]
    );

    await logAudit(req.user.telegram_id, 'CREATE_PACKAGE', 'package', pkg.rows[0].id, { talentId, name, priceMuse });
    return res.json({ ok: true, package: pkg.rows[0] });
  } catch (err) {
    return res.status(400).json({ ok: false, message: 'Gagal menambah paket layanan.' });
  }
});

/**
 * POST /api/owner/gifts
 * Menambahkan custom .webm gift baru ke katalog agensi
 */
router.post('/gifts', async (req, res) => {
  try {
    const { name, category = 'classic', webmUrl, priceMuse = 50, isFullscreen = false } = req.body;
    if (!name || !webmUrl) {
      return res.status(400).json({ ok: false, message: 'Nama gift dan URL file .webm wajib diisi.' });
    }

    const gift = await query(
      `INSERT INTO gifts (name, category, webm_url, price_muse, is_fullscreen)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [name.trim(), category, webmUrl.trim(), parseInt(priceMuse, 10), Boolean(isFullscreen)]
    );

    await logAudit(req.user.telegram_id, 'CREATE_GIFT', 'gift', gift.rows[0].id, { name, priceMuse });
    return res.json({ ok: true, gift: gift.rows[0], message: `Gift ${name} berhasil ditambahkan.` });
  } catch (err) {
    return res.status(400).json({ ok: false, message: 'Gagal menambahkan gift.' });
  }
});

/**
 * POST /api/owner/promo
 * Membuat kode promo MUSE Credits baru
 */
router.post('/promo', async (req, res) => {
  try {
    const { code, rewardMuse = 50, maxUses = 50 } = req.body;
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return res.status(400).json({ ok: false, message: 'Kode promo wajib diisi.' });

    const promo = await query(
      `INSERT INTO promo_codes (code, reward_muse, max_uses)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET reward_muse = $2, max_uses = $3, is_active = TRUE
       RETURNING *`,
      [cleanCode, parseInt(rewardMuse, 10), parseInt(maxUses, 10)]
    );

    await logAudit(req.user.telegram_id, 'UPSERT_PROMO', 'promo', cleanCode, { rewardMuse, maxUses });
    return res.json({ ok: true, promo: promo.rows[0], message: `Kode promo ${cleanCode} aktif.` });
  } catch (err) {
    return res.status(400).json({ ok: false, message: 'Gagal membuat kode promo.' });
  }
});

/**
 * POST /api/owner/adjust-balance
 * Penyesuaian saldo MUSE manual oleh Owner dengan catatan audit log
 */
router.post('/adjust-balance', async (req, res) => {
  try {
    const { targetTelegramId, amount, reason = 'Penyesuaian manual Owner' } = req.body;
    const result = await withTransaction((client) =>
      mutateMuseBalance(client, {
        telegramId: String(targetTelegramId).trim(),
        amount: parseInt(amount, 10),
        txType: 'admin_adjust',
        referenceId: `OWNER-${req.user.telegram_id}`,
        description: reason
      })
    );

    await logAudit(req.user.telegram_id, 'ADJUST_BALANCE', 'user', targetTelegramId, { amount, reason });
    return res.json({ ok: true, balance: result.balance });
  } catch (err) {
    return res.status(400).json({ ok: false, message: `Gagal menyesuaikan saldo: ${err.message}` });
  }
});

module.exports = router;
