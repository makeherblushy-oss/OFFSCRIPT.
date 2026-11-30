const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const db = require('../database/db');

const router = express.Router();

const runQuery = (text, params) => {
  if (typeof db.query === 'function') return db.query(text, params);
  if (db.pool && typeof db.pool.query === 'function') return db.pool.query(text, params);
  return db.withTransaction((client) => client.query(text, params));
};

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const safeName = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }
});

async function getPackageTableName() {
  const res = await runQuery(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('talent_packages', 'packages')
     LIMIT 1`
  );
  return res.rows[0]?.table_name || 'talent_packages';
}

function requireOwner(req, res, next) {
  if (req.user?.role !== 'owner') {
    return res.status(403).json({ ok: false, message: 'Akses khusus Owner / Admin.' });
  }
  return next();
}

/**
 * POST /api/owner/upload — Bisa dipakai Owner maupun Talent terdaftar untuk unggah avatar/gift
 */
router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, message: 'File tidak ditemukan.' });
    }

    const isOwner = req.user?.role === 'owner';
    if (!isOwner) {
      const tCheck = await runQuery(
        'SELECT id FROM talents WHERE telegram_id = $1 LIMIT 1',
        [String(req.user.telegram_id)]
      );
      if (tCheck.rows.length === 0) {
        return res.status(403).json({ ok: false, message: 'Akses upload ditolak.' });
      }
    }

    const publicUrl = `/uploads/${req.file.filename}`;
    return res.json({ ok: true, url: publicUrl });
  } catch (err) {
    console.error('[UPLOAD ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menyimpan file upload.' });
  }
});

router.use(requireOwner);

/**
 * POST /api/owner/talents — Tambah talent baru
 */
router.post('/talents', async (req, res) => {
  try {
    const stageName = String(req.body.stageName || '').trim();
    const telegramId = String(req.body.telegramId || '').trim();
    const telegramUsername = req.body.telegramUsername
      ? String(req.body.telegramUsername).trim().replace(/^@/, '')
      : null;
    const collection = String(req.body.collection || 'NEW WAVE').trim().toUpperCase();
    const tagline = String(req.body.tagline || '').trim();
    const bio = String(req.body.bio || '').trim();
    const startingPriceMuse = Math.max(1, Number(req.body.startingPriceMuse || 50));
    const avatarUrl = req.body.avatarUrl ? String(req.body.avatarUrl).trim() : null;
    const vibeTags = Array.isArray(req.body.vibeTags)
      ? req.body.vibeTags.map((v) => String(v).trim()).filter(Boolean)
      : [];

    if (!stageName || !telegramId) {
      return res.status(400).json({ ok: false, message: 'Stage Name dan Telegram ID wajib diisi.' });
    }

    const inserted = await runQuery(
      `INSERT INTO talents (
        telegram_id, telegram_username, stage_name, collection,
        tagline, bio, vibe_tags, starting_price_muse, avatar_url, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'available')
      RETURNING *`,
      [
        telegramId,
        telegramUsername,
        stageName,
        collection,
        tagline,
        bio,
        vibeTags,
        startingPriceMuse,
        avatarUrl
      ]
    );

    return res.json({ ok: true, talent: inserted.rows[0] });
  } catch (err) {
    console.error('[OWNER ADD TALENT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: `Gagal menambah talent: ${err.message}` });
  }
});

/**
 * PATCH /api/owner/talents/:id — Update status online/busy/offline atau detail talent
 */
router.patch('/talents/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existingRes = await runQuery('SELECT * FROM talents WHERE id = $1 LIMIT 1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ ok: false, message: 'Talent tidak ditemukan.' });
    }

    const allowedStatuses = ['available', 'busy', 'offline'];
    const nextStatus = req.body.status && allowedStatuses.includes(String(req.body.status).toLowerCase())
      ? String(req.body.status).toLowerCase()
      : existing.status;

    const stageName = req.body.stageName !== undefined ? String(req.body.stageName).trim() : existing.stage_name;
    const collection = req.body.collection !== undefined ? String(req.body.collection).trim().toUpperCase() : existing.collection;
    const tagline = req.body.tagline !== undefined ? String(req.body.tagline).trim() : existing.tagline;
    const bio = req.body.bio !== undefined ? String(req.body.bio).trim() : existing.bio;
    const startingPriceMuse = req.body.startingPriceMuse !== undefined
      ? Math.max(1, Number(req.body.startingPriceMuse) || existing.starting_price_muse)
      : existing.starting_price_muse;

    const updated = await runQuery(
      `UPDATE talents
       SET status = $1,
           stage_name = $2,
           collection = $3,
           tagline = $4,
           bio = $5,
           starting_price_muse = $6,
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [nextStatus, stageName, collection, tagline, bio, startingPriceMuse, id]
    );

    return res.json({ ok: true, talent: updated.rows[0] });
  } catch (err) {
    console.error('[OWNER PATCH TALENT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memperbarui status/data talent.' });
  }
});

/**
 * DELETE /api/owner/talents/:id — Hapus talent
 */
router.delete('/talents/:id', async (req, res) => {
  try {
    await runQuery('DELETE FROM talents WHERE id = $1', [Number(req.params.id)]);
    return res.json({ ok: true });
  } catch (err) {
    console.error('[OWNER DEL TALENT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menghapus talent.' });
  }
});

/**
 * POST /api/owner/packages — Tambah paket sesi talent
 */
router.post('/packages', async (req, res) => {
  try {
    const talentId = Number(req.body.talentId);
    const title = String(req.body.title || '').trim();
    const durationMinutes = Math.max(5, Number(req.body.durationMinutes || 60));
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 50));

    if (!talentId || !title) {
      return res.status(400).json({ ok: false, message: 'Talent dan nama paket wajib diisi.' });
    }

    const pkgTable = await getPackageTableName();
    const inserted = await runQuery(
      `INSERT INTO ${pkgTable} (talent_id, title, duration_minutes, price_muse)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [talentId, title, durationMinutes, priceMuse]
    );

    return res.json({ ok: true, package: inserted.rows[0] });
  } catch (err) {
    console.error('[OWNER ADD PKG ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menambah paket sesi.' });
  }
});

/**
 * POST /api/owner/gifts — Tambah gift animasi .webm
 */
router.post('/gifts', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 25));
    const webmUrl = String(req.body.webmUrl || '').trim();

    if (!name || !webmUrl) {
      return res.status(400).json({ ok: false, message: 'Nama gift dan file .webm wajib diisi.' });
    }

    const inserted = await runQuery(
      `INSERT INTO gifts (name, price_muse, webm_url, is_active)
       VALUES ($1, $2, $3, TRUE)
       RETURNING *`,
      [name, priceMuse, webmUrl]
    );

    return res.json({ ok: true, gift: inserted.rows[0] });
  } catch (err) {
    console.error('[OWNER ADD GIFT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menyimpan gift.' });
  }
});

/**
 * POST /api/owner/promos — Buat kode promo MUSE
 */
router.post('/promos', async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const amountMuse = Math.max(1, Number(req.body.amountMuse || 100));
    const maxUses = Math.max(1, Number(req.body.maxUses || 50));

    if (!code) {
      return res.status(400).json({ ok: false, message: 'Kode promo wajib diisi.' });
    }

    const inserted = await runQuery(
      `INSERT INTO promo_codes (code, amount_muse, max_uses, used_count, is_active)
       VALUES ($1, $2, $3, 0, TRUE)
       ON CONFLICT (code) DO UPDATE
       SET amount_muse = EXCLUDED.amount_muse,
           max_uses = EXCLUDED.max_uses,
           is_active = TRUE
       RETURNING *`,
      [code, amountMuse, maxUses]
    );

    return res.json({ ok: true, promo: inserted.rows[0] });
  } catch (err) {
    console.error('[OWNER ADD PROMO ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menerbitkan kode promo.' });
  }
});

/**
 * POST /api/owner/moments — Posting Lounge Moment atas nama talent mana pun
 */
router.post('/moments', async (req, res) => {
  try {
    const talentId = Number(req.body.talentId);
    const content = String(req.body.content || '').trim();
    const trackTitle = req.body.trackTitle ? String(req.body.trackTitle).trim() : null;

    if (!talentId || !content) {
      return res.status(400).json({ ok: false, message: 'Talent dan isi Moment wajib diisi.' });
    }

    const inserted = await runQuery(
      `INSERT INTO moments (talent_id, content, track_title)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [talentId, content, trackTitle]
    );

    return res.json({ ok: true, moment: inserted.rows[0] });
  } catch (err) {
    console.error('[OWNER ADD MOMENT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal mempublikasikan Moment.' });
  }
});

module.exports = router;
