const express = require('express');
const db = require('../database/db');

const router = express.Router();

const runQuery = (text, params) => {
  if (typeof db.query === 'function') return db.query(text, params);
  if (db.pool && typeof db.pool.query === 'function') return db.pool.query(text, params);
  return db.withTransaction((client) => client.query(text, params));
};

async function getPackageTableName() {
  const res = await runQuery(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('talent_packages', 'packages')
     LIMIT 1`
  );
  return res.rows[0]?.table_name || 'talent_packages';
}

/**
 * Middleware: memastikan user adalah talent aktif (atau owner)
 */
async function requireTalentOrOwner(req, res, next) {
  try {
    const telegramId = String(req.user.telegram_id);
    const isOwner = req.user.role === 'owner';
    const requestedTalentId = req.params.talentId || req.body?.talentId || req.query?.talentId;

    let talentRes;
    if (isOwner && requestedTalentId) {
      talentRes = await runQuery('SELECT * FROM talents WHERE id = $1 LIMIT 1', [Number(requestedTalentId)]);
    } else {
      talentRes = await runQuery('SELECT * FROM talents WHERE telegram_id = $1 LIMIT 1', [telegramId]);
    }

    const talent = talentRes.rows[0] || null;
    if (!talent && !isOwner) {
      return res.status(403).json({
        ok: false,
        message: 'Akses khusus talent terdaftar.'
      });
    }

    req.talent = talent;
    return next();
  } catch (err) {
    console.error('[TALENT AUTH ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memverifikasi profil talent.' });
  }
}

router.use(requireTalentOrOwner);

/**
 * GET /api/talent/me — Ambil profil talent + daftar paketnya sendiri
 */
router.get('/me', async (req, res) => {
  try {
    if (!req.talent) {
      return res.json({ ok: true, talent: null, packages: [] });
    }
    const pkgTable = await getPackageTableName();
    const pkgRes = await runQuery(
      `SELECT * FROM ${pkgTable} WHERE talent_id = $1 ORDER BY price_muse ASC, id ASC`,
      [req.talent.id]
    );
    return res.json({
      ok: true,
      talent: req.talent,
      packages: pkgRes.rows
    });
  } catch (err) {
    console.error('[TALENT ME ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat data studio talent.' });
  }
});

/**
 * PATCH /api/talent/status — Ganti status online/busy/offline sendiri
 */
router.patch('/status', async (req, res) => {
  try {
    if (!req.talent) {
      return res.status(404).json({ ok: false, message: 'Profil talent tidak ditemukan.' });
    }
    const allowed = ['available', 'busy', 'offline'];
    const nextStatus = String(req.body.status || '').toLowerCase().trim();
    if (!allowed.includes(nextStatus)) {
      return res.status(400).json({ ok: false, message: 'Status tidak valid (available / busy / offline).' });
    }

    const updated = await runQuery(
      `UPDATE talents SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [nextStatus, req.talent.id]
    );
    return res.json({ ok: true, talent: updated.rows[0] });
  } catch (err) {
    console.error('[TALENT STATUS ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memperbarui status online.' });
  }
});

/**
 * PATCH /api/talent/profile — Edit tagline, bio, vibe tags, harga mulai, atau foto avatar sendiri
 */
router.patch('/profile', async (req, res) => {
  try {
    if (!req.talent) {
      return res.status(404).json({ ok: false, message: 'Profil talent tidak ditemukan.' });
    }

    const stageName = req.body.stageName !== undefined ? String(req.body.stageName).trim() : req.talent.stage_name;
    const tagline = req.body.tagline !== undefined ? String(req.body.tagline).trim() : req.talent.tagline;
    const bio = req.body.bio !== undefined ? String(req.body.bio).trim() : req.talent.bio;
    const avatarUrl = req.body.avatarUrl ? String(req.body.avatarUrl).trim() : req.talent.avatar_url;
    const startingPriceMuse = req.body.startingPriceMuse !== undefined
      ? Math.max(1, Number(req.body.startingPriceMuse) || req.talent.starting_price_muse)
      : req.talent.starting_price_muse;

    let vibeTags = req.talent.vibe_tags;
    if (Array.isArray(req.body.vibeTags)) {
      vibeTags = req.body.vibeTags.map((v) => String(v).trim()).filter(Boolean);
    }

    const updated = await runQuery(
      `UPDATE talents
       SET stage_name = $1,
           tagline = $2,
           bio = $3,
           vibe_tags = $4,
           starting_price_muse = $5,
           avatar_url = $6,
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [stageName, tagline, bio, vibeTags, startingPriceMuse, avatarUrl, req.talent.id]
    );

    return res.json({ ok: true, talent: updated.rows[0] });
  } catch (err) {
    console.error('[TALENT PROFILE ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memperbarui profil talent.' });
  }
});

/**
 * POST /api/talent/packages — Talent menambah paket sesi miliknya sendiri
 */
router.post('/packages', async (req, res) => {
  try {
    if (!req.talent) {
      return res.status(404).json({ ok: false, message: 'Profil talent tidak ditemukan.' });
    }
    const title = String(req.body.title || '').trim();
    const durationMinutes = Math.max(5, Number(req.body.durationMinutes || 60));
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 50));

    if (!title) {
      return res.status(400).json({ ok: false, message: 'Judul paket wajib diisi.' });
    }

    const pkgTable = await getPackageTableName();
    const inserted = await runQuery(
      `INSERT INTO ${pkgTable} (talent_id, title, duration_minutes, price_muse)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [req.talent.id, title, durationMinutes, priceMuse]
    );

    return res.json({ ok: true, package: inserted.rows[0] });
  } catch (err) {
    console.error('[TALENT ADD PKG ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menambah paket sesi.' });
  }
});

/**
 * DELETE /api/talent/packages/:pkgId — Talent menghapus paket miliknya sendiri
 */
router.delete('/packages/:pkgId', async (req, res) => {
  try {
    if (!req.talent) {
      return res.status(404).json({ ok: false, message: 'Profil talent tidak ditemukan.' });
    }
    const pkgTable = await getPackageTableName();
    await runQuery(
      `DELETE FROM ${pkgTable} WHERE id = $1 AND talent_id = $2`,
      [Number(req.params.pkgId), req.talent.id]
    );
    return res.json({ ok: true });
  } catch (err) {
    console.error('[TALENT DEL PKG ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menghapus paket sesi.' });
  }
});

/**
 * POST /api/talent/moments — Talent memposting status & lagu ke Lounge
 */
router.post('/moments', async (req, res) => {
  try {
    if (!req.talent) {
      return res.status(404).json({ ok: false, message: 'Profil talent tidak ditemukan.' });
    }
    const content = String(req.body.content || '').trim();
    const trackTitle = req.body.trackTitle ? String(req.body.trackTitle).trim() : null;

    if (!content) {
      return res.status(400).json({ ok: false, message: 'Isi status Moment tidak boleh kosong.' });
    }

    const inserted = await runQuery(
      `INSERT INTO moments (talent_id, content, track_title)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [req.talent.id, content, trackTitle]
    );

    return res.json({ ok: true, moment: inserted.rows[0] });
  } catch (err) {
    console.error('[TALENT MOMENT ERROR]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal mempublikasikan Moment.' });
  }
});

module.exports = router;
