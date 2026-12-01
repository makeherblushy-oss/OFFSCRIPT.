const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { query, withTransaction } = require('../database/db');
const { mutateMuseBalance, releaseEscrowMuse, settleEscrowMuse } = require('../database/ledger');
const { requirePermission } = require('../middleware/rbac');

const router = express.Router();

function sendError(req, res, statusCode, code, message) {
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

async function writeAuditLog(clientOrDb, { actorId, action, targetType, targetId, reason = null, details = {} }) {
  const exec = clientOrDb.query ? clientOrDb : { query };
  await exec.query(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, reason, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [actorId, action, targetType, String(targetId || ''), reason, JSON.stringify(details)]
  );
}

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    const safeName = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }
});

/**
 * POST /api/owner/upload — Upload avatar talent atau aset gift (.webm / gambar)
 */
router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return sendError(req, res, 400, 'FILE_MISSING', 'File tidak ditemukan.');
    }

    const isStaff = ['owner', 'manager'].includes(req.user?.role);
    if (!isStaff) {
      const tCheck = await query(
        'SELECT id FROM talents WHERE telegram_id = $1 LIMIT 1',
        [String(req.user.telegram_id)]
      );
      if (tCheck.rows.length === 0) {
        return sendError(req, res, 403, 'UPLOAD_FORBIDDEN', 'Akses upload ditolak.');
      }
    }

    const publicUrl = `/uploads/${req.file.filename}`;
    return res.json({ ok: true, url: publicUrl });
  } catch (err) {
    console.error(`[UPLOAD ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'UPLOAD_FAILED', 'Gagal menyimpan file upload.');
  }
});

/**
 * GET /api/owner/overview — KPI aktual, supply ekonomi, antrean dispute & laporan
 */
router.get('/overview', requirePermission('view_audit_logs'), async (req, res) => {
  try {
    const [usersRes, talentsRes, contractsRes, economyRes, disputesRes, reportsRes] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total_members FROM users`),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE is_approved = TRUE AND availability NOT IN ('suspended', 'archived'))::int AS active_talents,
           COUNT(*) FILTER (WHERE is_approved = FALSE)::int AS pending_applications
         FROM talents`
      ),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('requested', 'reschedule_proposed'))::int AS pending_requests,
           COUNT(*) FILTER (WHERE status IN ('confirmed', 'scheduled', 'active', 'paused'))::int AS active_sessions,
           COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_sessions,
           COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_sessions
         FROM contracts`
      ),
      query(
        `SELECT
           COALESCE(SUM(muse_balance), 0)::bigint AS circulating_available,
           COALESCE(SUM(reserved_balance), 0)::bigint AS escrow_outstanding
         FROM users`
      ),
      query(`SELECT COUNT(*)::int AS open_disputes FROM disputes WHERE status != 'resolved'`),
      query(`SELECT COUNT(*)::int AS open_reports FROM reports WHERE status IN ('open', 'reviewing')`)
    ]);

    return res.json({
      ok: true,
      kpi: {
        ...usersRes.rows[0],
        ...talentsRes.rows[0],
        ...contractsRes.rows[0],
        ...economyRes.rows[0],
        ...disputesRes.rows[0],
        ...reportsRes.rows[0]
      }
    });
  } catch (err) {
    console.error(`[OWNER OVERVIEW ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'OVERVIEW_LOAD_FAILED', 'Gagal memuat ringkasan operasional.');
  }
});

/**
 * GET /api/owner/talents — Daftar seluruh Cast beserta paket untuk manajemen Owner
 */
router.get('/talents', requirePermission('manage_cast'), async (req, res) => {
  try {
    const [talentsRes, pkgRes] = await Promise.all([
      query(
        `SELECT t.*, u.username AS telegram_username
         FROM talents t
         LEFT JOIN users u ON u.telegram_id = t.telegram_id
         WHERE t.availability != 'archived'
         ORDER BY t.is_featured DESC, t.id DESC`
      ),
      query(
        `SELECT id, talent_id, name, name AS title, description, duration_minutes, price_muse, is_adult_only
         FROM service_packages
         WHERE is_active = TRUE
         ORDER BY price_muse ASC, id ASC`
      )
    ]);

    const pkgByTalent = {};
    for (const p of pkgRes.rows) {
      if (!pkgByTalent[p.talent_id]) pkgByTalent[p.talent_id] = [];
      pkgByTalent[p.talent_id].push(p);
    }

    const talents = talentsRes.rows.map((t) => ({
      ...t,
      status: t.availability,
      avatar_url: t.photos?.[0] || null,
      packages: pkgByTalent[t.id] || []
    }));

    return res.json({ ok: true, talents });
  } catch (err) {
    console.error(`[OWNER GET TALENTS ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'TALENTS_LOAD_FAILED', 'Gagal memuat daftar Cast.');
  }
});

/**
 * POST /api/owner/talents — Tambah atau aktifkan kembali Cast (upsert user & talents)
 */
router.post('/talents', requirePermission('manage_cast'), async (req, res) => {
  try {
    const stageName = String(req.body.stageName || '').trim().slice(0, 100);
    const telegramId = String(req.body.telegramId || '').trim();
    const rawUsername = req.body.telegramUsername || req.body.username;
    const telegramUsername = rawUsername
      ? String(rawUsername).trim().replace(/^@/, '')
      : null;
    const collection = String(req.body.collection || 'NEW WAVE').trim().toUpperCase();
    const tagline = String(req.body.tagline || '').trim().slice(0, 180);
    const bio = String(req.body.bio || '').trim().slice(0, 2000);
    const typingStyle = String(req.body.typingStyle || 'Casual & Banter').trim().slice(0, 64);
    const activeHours = String(req.body.activeHours || '19.00 - 23.00 WIB').trim().slice(0, 64);
    const avatarUrl = req.body.avatarUrl ? String(req.body.avatarUrl).trim() : null;
    const photos = Array.isArray(req.body.photos) && req.body.photos.length > 0
      ? req.body.photos.map((p) => String(p).trim()).filter(Boolean)
      : (avatarUrl ? [avatarUrl] : []);
    const vibeTags = Array.isArray(req.body.vibeTags)
      ? req.body.vibeTags.map((v) => String(v).trim()).filter(Boolean)
      : String(req.body.vibeTags || '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);

    if (!stageName || !telegramId || !/^\d+$/.test(telegramId)) {
      return sendError(req, res, 400, 'INVALID_TALENT_INPUT', 'Stage Name dan Telegram ID angka wajib diisi.');
    }

    const talent = await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (telegram_id, username, first_name, role, title, is_adult_verified)
         VALUES ($1, $2, $3, 'talent', 'The Cast', TRUE)
         ON CONFLICT (telegram_id) DO UPDATE
         SET username = COALESCE(EXCLUDED.username, users.username),
             role = CASE WHEN users.role = 'owner' THEN 'owner' ELSE 'talent' END,
             title = CASE WHEN users.role = 'owner' THEN users.title ELSE 'The Cast' END,
             updated_at = NOW()`,
        [telegramId, telegramUsername, stageName]
      );

      const inserted = await client.query(
        `INSERT INTO talents (
           telegram_id, stage_name, collection, tagline, bio,
           vibe_tags, typing_style, active_hours, photos, availability, vacation_mode, is_approved
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'available', FALSE, TRUE)
         ON CONFLICT (telegram_id) DO UPDATE
         SET stage_name = EXCLUDED.stage_name,
             collection = EXCLUDED.collection,
             tagline = EXCLUDED.tagline,
             bio = EXCLUDED.bio,
             vibe_tags = EXCLUDED.vibe_tags,
             typing_style = EXCLUDED.typing_style,
             active_hours = EXCLUDED.active_hours,
             photos = CASE WHEN COALESCE(array_length(EXCLUDED.photos, 1), 0) > 0 THEN EXCLUDED.photos ELSE talents.photos END,
             availability = 'available',
             vacation_mode = FALSE,
             is_approved = TRUE,
             updated_at = NOW()
         RETURNING *`,
        [telegramId, stageName, collection, tagline, bio, vibeTags, typingStyle, activeHours, photos]
      );

      await writeAuditLog(client, {
        actorId: req.user.telegram_id,
        action: 'upsert_talent',
        targetType: 'talent',
        targetId: inserted.rows[0].id,
        details: { stageName, telegramId, collection }
      });

      return inserted.rows[0];
    });

    return res.json({
      ok: true,
      message: `Cast ${talent.stage_name} berhasil disimpan ke katalog.`,
      talent: { ...talent, status: talent.availability, avatar_url: talent.photos?.[0] || null }
    });
  } catch (err) {
    console.error(`[OWNER ADD TALENT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'TALENT_CREATE_FAILED', `Gagal menambah talent: ${err.message}`);
  }
});

/**
 * PATCH /api/owner/talents/:id — Update status (termasuk Rest Mode), kurasi approval, atau detail talent
 */
router.patch('/talents/:id', requirePermission('manage_cast'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existingRes = await query('SELECT * FROM talents WHERE id = $1 LIMIT 1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Talent tidak ditemukan.');
    }

    const allowedStatuses = ['available', 'scheduled', 'busy', 'rest', 'away', 'offline', 'suspended', 'archived'];
    const rawStatus = (req.body.status || req.body.availability)
      ? String(req.body.status || req.body.availability).toLowerCase().trim()
      : null;
    const mappedStatus = rawStatus === 'offline' ? 'rest' : rawStatus;
    const nextAvailability = mappedStatus && allowedStatuses.includes(mappedStatus)
      ? mappedStatus
      : existing.availability;
    const nextVacationMode = nextAvailability === 'rest'
      ? true
      : (nextAvailability === 'available' ? false : existing.vacation_mode);

    const stageName = req.body.stageName !== undefined ? String(req.body.stageName).trim() : existing.stage_name;
    const collection = req.body.collection !== undefined ? String(req.body.collection).trim().toUpperCase() : existing.collection;
    const tagline = req.body.tagline !== undefined ? String(req.body.tagline).trim() : existing.tagline;
    const bio = req.body.bio !== undefined ? String(req.body.bio).trim() : existing.bio;
    const isApproved = req.body.isApproved !== undefined ? Boolean(req.body.isApproved) : existing.is_approved;
    const isFeatured = req.body.isFeatured !== undefined ? Boolean(req.body.isFeatured) : existing.is_featured;

    let photos = existing.photos || [];
    if (req.body.avatarUrl) {
      const cleanUrl = String(req.body.avatarUrl).trim();
      photos = [cleanUrl, ...photos.filter((p) => p !== cleanUrl)].slice(0, 6);
    }

    const updated = await query(
      `UPDATE talents
       SET availability = $1,
           vacation_mode = $2,
           stage_name = $3,
           collection = $4,
           tagline = $5,
           bio = $6,
           is_approved = $7,
           is_featured = $8,
           photos = $9,
           updated_at = NOW()
       WHERE id = $10
       RETURNING *`,
      [nextAvailability, nextVacationMode, stageName, collection, tagline, bio, isApproved, isFeatured, photos, id]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'update_talent',
      targetType: 'talent',
      targetId: id,
      reason: req.body.reason || null,
      details: { availability: nextAvailability, isApproved, isFeatured }
    });

    return res.json({
      ok: true,
      message: `Status ${updated.rows[0].stage_name} diperbarui ke ${nextAvailability.toUpperCase()}.`,
      talent: {
        ...updated.rows[0],
        status: updated.rows[0].availability,
        avatar_url: updated.rows[0].photos?.[0] || null
      }
    });
  } catch (err) {
    console.error(`[OWNER PATCH TALENT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'TALENT_UPDATE_FAILED', 'Gagal memperbarui status/data talent.');
  }
});

/**
 * DELETE /api/owner/talents/:id — Archive talent (menjaga integritas kontrak & ledger)
 */
router.delete('/talents/:id', requirePermission('manage_cast'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query(
      `UPDATE talents
       SET availability = 'archived', is_approved = FALSE, is_featured = FALSE, updated_at = NOW()
       WHERE id = $1`,
      [id]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'archive_talent',
      targetType: 'talent',
      targetId: id,
      reason: req.body?.reason || 'Diarsipkan oleh staff'
    });

    return res.json({ ok: true, message: 'Cast berhasil diarsipkan.' });
  } catch (err) {
    console.error(`[OWNER DEL TALENT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'TALENT_ARCHIVE_FAILED', 'Gagal mengarsipkan talent.');
  }
});

/**
 * POST /api/owner/packages — Tambah paket sesi talent
 */
router.post('/packages', requirePermission('manage_cast'), async (req, res) => {
  try {
    const talentId = Number(req.body.talentId);
    const name = String(req.body.name || req.body.title || '').trim().slice(0, 80);
    const description = String(req.body.description || '').trim().slice(0, 500) || null;
    const durationMinutes = Math.max(5, Number(req.body.durationMinutes || 60));
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 50));
    const isAdultOnly = Boolean(req.body.isAdultOnly);

    if (!talentId || !name) {
      return sendError(req, res, 400, 'INVALID_PACKAGE_INPUT', 'Talent dan nama paket wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO service_packages (
         talent_id, name, description, duration_minutes, price_muse, is_adult_only, is_approved, is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE)
       RETURNING *, name AS title`,
      [talentId, name, description, durationMinutes, priceMuse, isAdultOnly]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'create_package',
      targetType: 'package',
      targetId: inserted.rows[0].id,
      details: { talentId, name, durationMinutes, priceMuse }
    });

    return res.json({ ok: true, package: inserted.rows[0] });
  } catch (err) {
    console.error(`[OWNER ADD PKG ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'PACKAGE_CREATE_FAILED', 'Gagal menambah paket sesi.');
  }
});

/**
 * DELETE /api/owner/packages/:id — Nonaktifkan paket sesi
 */
router.delete('/packages/:id', requirePermission('manage_cast'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query('UPDATE service_packages SET is_active = FALSE, updated_at = NOW() WHERE id = $1', [id]);
    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'deactivate_package',
      targetType: 'package',
      targetId: id
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error(`[OWNER DEL PKG ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'PACKAGE_ARCHIVE_FAILED', 'Gagal menghapus paket.');
  }
});

/**
 * POST /api/owner/gifts — Tambah Animated Gift (.webm + optional static poster fallback)
 */
router.post('/gifts', requirePermission('manage_gifts'), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 80);
    const category = ['classic', 'prestige'].includes(req.body.category) ? req.body.category : 'classic';
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 25));
    const webmUrl = String(req.body.webmUrl || '').trim();
    const posterUrl = req.body.posterUrl ? String(req.body.posterUrl).trim() : null;
    const isFullscreen = Boolean(req.body.isFullscreen);

    if (!name || !webmUrl) {
      return sendError(req, res, 400, 'INVALID_GIFT_INPUT', 'Nama gift dan file .webm wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO gifts (name, category, price_muse, webm_url, poster_url, is_fullscreen, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       RETURNING *`,
      [name, category, priceMuse, webmUrl, posterUrl, isFullscreen]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'create_gift',
      targetType: 'gift',
      targetId: inserted.rows[0].id,
      details: { name, priceMuse, category }
    });

    return res.json({ ok: true, gift: inserted.rows[0] });
  } catch (err) {
    console.error(`[OWNER ADD GIFT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'GIFT_CREATE_FAILED', 'Gagal menyimpan gift.');
  }
});

/**
 * DELETE /api/owner/gifts/:id — Nonaktifkan Animated Gift dari katalog
 */
router.delete('/gifts/:id', requirePermission('manage_gifts'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query('UPDATE gifts SET is_active = FALSE WHERE id = $1', [id]);
    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'deactivate_gift',
      targetType: 'gift',
      targetId: id
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error(`[OWNER DEL GIFT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'GIFT_DEACTIVATE_FAILED', 'Gagal menonaktifkan gift.');
  }
});

/**
 * POST /api/owner/promos — Buat atau perbarui kode promo MUSE
 */
router.post('/promos', requirePermission('manage_promos'), async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase().slice(0, 32);
    const rewardMuse = Math.max(1, Number(req.body.rewardMuse || req.body.amountMuse || 100));
    const maxUses = Math.max(1, Number(req.body.maxUses || 50));
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;

    if (!code) {
      return sendError(req, res, 400, 'PROMO_CODE_REQUIRED', 'Kode promo wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO promo_codes (code, reward_muse, max_uses, used_count, expires_at, is_active)
       VALUES ($1, $2, $3, 0, $4, TRUE)
       ON CONFLICT (code) DO UPDATE
       SET reward_muse = EXCLUDED.reward_muse,
           max_uses = EXCLUDED.max_uses,
           expires_at = EXCLUDED.expires_at,
           is_active = TRUE
       RETURNING *, reward_muse AS amount_muse`,
      [code, rewardMuse, maxUses, expiresAt]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'upsert_promo',
      targetType: 'promo_code',
      targetId: code,
      details: { rewardMuse, maxUses }
    });

    return res.json({ ok: true, promo: inserted.rows[0] });
  } catch (err) {
    console.error(`[OWNER ADD PROMO ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'PROMO_SAVE_FAILED', 'Gagal menerbitkan kode promo.');
  }
});

/**
 * POST /api/owner/economy/adjust — Koreksi saldo MUSE dengan alasan & audit log wajib
 */
router.post('/economy/adjust', requirePermission('manage_economy'), async (req, res) => {
  try {
    const targetTelegramId = String(req.body.telegramId || '').trim();
    const amount = parseInt(req.body.amount, 10);
    const reason = String(req.body.reason || '').trim();

    if (!targetTelegramId || !Number.isInteger(amount) || amount === 0 || reason.length < 5) {
      return sendError(
        req,
        res,
        400,
        'INVALID_ADJUSTMENT',
        'Target Telegram ID, nominal integer non-nol, dan alasan minimal 5 karakter wajib diisi.'
      );
    }

    const result = await withTransaction(async (client) => {
      const adj = await mutateMuseBalance(client, {
        telegramId: targetTelegramId,
        amount,
        balanceType: 'available',
        txType: 'admin_adjust',
        referenceId: `ADJ-${Date.now()}`,
        description: `Penyesuaian manajemen: ${reason.slice(0, 120)}`
      });

      await writeAuditLog(client, {
        actorId: req.user.telegram_id,
        action: 'economy_manual_adjust',
        targetType: 'user',
        targetId: targetTelegramId,
        reason,
        details: { amount, balanceAfter: adj.balance }
      });

      return adj;
    });

    return res.json({ ok: true, balance: result.balance, entry: result.entry });
  } catch (err) {
    console.error(`[OWNER ADJUST ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 400, err.message || 'ADJUST_FAILED', `Gagal memproses penyesuaian: ${err.message}`);
  }
});

/**
 * GET /api/owner/disputes — Antrean sengketa sesi
 */
router.get('/disputes', requirePermission('handle_disputes'), async (req, res) => {
  try {
    const resDisputes = await query(
      `SELECT d.*, c.contract_code, c.price, c.currency, u.first_name AS opener_name
       FROM disputes d
       JOIN contracts c ON c.id = d.contract_id
       LEFT JOIN users u ON u.telegram_id = d.opened_by
       ORDER BY d.created_at DESC
       LIMIT 50`
    );
    return res.json({ ok: true, disputes: resDisputes.rows });
  } catch (err) {
    console.error(`[OWNER GET DISPUTES] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'DISPUTES_LOAD_FAILED', 'Gagal memuat daftar sengketa.');
  }
});

/**
 * GET /api/owner/reports — Antrean laporan etika & pelanggaran
 */
router.get('/reports', requirePermission('handle_disputes'), async (req, res) => {
  try {
    const resReports = await query(
      `SELECT r.*, u.first_name AS reporter_name
       FROM reports r
       LEFT JOIN users u ON u.telegram_id = r.reporter_id
       ORDER BY r.created_at DESC
       LIMIT 50`
    );
    return res.json({ ok: true, reports: resReports.rows });
  } catch (err) {
    console.error(`[OWNER GET REPORTS] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'REPORTS_LOAD_FAILED', 'Gagal memuat laporan.');
  }
});

/**
 * PATCH /api/owner/reports/:id — Perbarui status laporan moderasi
 */
router.patch('/reports/:id', requirePermission('handle_disputes'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = ['reviewing', 'resolved', 'dismissed'].includes(req.body.status)
      ? req.body.status
      : null;
    if (!status) {
      return sendError(req, res, 400, 'INVALID_STATUS', 'Status laporan tidak valid.');
    }

    const updated = await query(
      `UPDATE reports SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [status, id]
    );
    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'update_report_status',
      targetType: 'report',
      targetId: id,
      details: { status }
    });
    return res.json({ ok: true, report: updated.rows[0] });
  } catch (err) {
    console.error(`[OWNER PATCH REPORT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'REPORT_UPDATE_FAILED', 'Gagal memperbarui status laporan.');
  }
});

/**
 * POST /api/owner/disputes/:id/resolve — Penyelesaian sengketa sesi (full_refund | full_payout | partial_refund)
 */
router.post('/disputes/:id/resolve', requirePermission('handle_disputes'), async (req, res) => {
  try {
    const disputeId = Number(req.params.id);
    const outcome = String(req.body.outcome || '').trim();
    const resolutionSummary = String(req.body.resolutionSummary || '').trim();
    const partialRefundAmount = parseInt(req.body.partialRefundAmount || '0', 10);

    if (!['full_refund', 'full_payout', 'partial_refund', 'dismissed'].includes(outcome) || !resolutionSummary) {
      return sendError(req, res, 400, 'INVALID_DISPUTE_RESOLUTION', 'Outcome dan ringkasan keputusan wajib diisi.');
    }

    const resolved = await withTransaction(async (client) => {
      const dRes = await client.query('SELECT * FROM disputes WHERE id = $1 FOR UPDATE', [disputeId]);
      if (dRes.rowCount === 0) throw new Error('DISPUTE_NOT_FOUND');
      const dispute = dRes.rows[0];
      if (dispute.status === 'resolved') throw new Error('DISPUTE_ALREADY_RESOLVED');

      const cRes = await client.query(
        `SELECT c.*, t.telegram_id AS talent_tg_id
         FROM contracts c JOIN talents t ON t.id = c.talent_id
         WHERE c.id = $1 FOR UPDATE`,
        [dispute.contract_id]
      );
      const c = cRes.rows[0];

      let nextPaymentStatus = c.payment_status;
      if (c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held') {
        if (outcome === 'full_refund') {
          await releaseEscrowMuse(client, {
            telegramId: c.client_id,
            amount: c.price,
            contractCode: c.contract_code,
            reason: `Resolusi dispute #${dispute.id}: Full refund`,
            idempotencyKey: `dispute_refund:${dispute.id}`
          });
          nextPaymentStatus = 'refunded';
        } else if (outcome === 'full_payout' || outcome === 'dismissed') {
          await settleEscrowMuse(client, {
            clientId: c.client_id,
            talentTelegramId: c.talent_tg_id,
            totalAmount: c.price,
            talentPayoutAmount: c.price,
            contractCode: c.contract_code,
            idempotencyKey: `dispute_payout:${dispute.id}`
          });
          nextPaymentStatus = 'settled';
        } else if (outcome === 'partial_refund') {
          if (partialRefundAmount <= 0 || partialRefundAmount >= c.price) {
            throw new Error('INVALID_PARTIAL_AMOUNT');
          }
          const talentPart = c.price - partialRefundAmount;
          await releaseEscrowMuse(client, {
            telegramId: c.client_id,
            amount: partialRefundAmount,
            contractCode: c.contract_code,
            reason: `Resolusi dispute #${dispute.id}: Partial refund`,
            idempotencyKey: `dispute_part_refund:${dispute.id}`
          });
          await settleEscrowMuse(client, {
            clientId: c.client_id,
            talentTelegramId: c.talent_tg_id,
            totalAmount: talentPart,
            talentPayoutAmount: talentPart,
            contractCode: c.contract_code,
            idempotencyKey: `dispute_part_payout:${dispute.id}`
          });
          nextPaymentStatus = 'partial_settled';
        }
      }

      await client.query(
        `UPDATE contracts
         SET status = 'completed', payment_status = $2, completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
         WHERE id = $1`,
        [c.id, nextPaymentStatus]
      );

      const updDispute = await client.query(
        `UPDATE disputes
         SET status = 'resolved', outcome = $2, resolution_summary = $3, assigned_staff_id = $4, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [dispute.id, outcome, resolutionSummary, req.user.telegram_id]
      );

      await writeAuditLog(client, {
        actorId: req.user.telegram_id,
        action: 'resolve_dispute',
        targetType: 'dispute',
        targetId: dispute.id,
        reason: resolutionSummary,
        details: { outcome, contractCode: c.contract_code, nextPaymentStatus }
      });

      return updDispute.rows[0];
    });

    return res.json({ ok: true, dispute: resolved });
  } catch (err) {
    console.error(`[OWNER DISPUTE RESOLVE] [${req.requestId}]`, err.message);
    return sendError(req, res, 400, err.message || 'DISPUTE_RESOLVE_FAILED', `Gagal menyelesaikan sengketa: ${err.message}`);
  }
});

/**
 * POST /api/owner/moments — Posting Lounge Moment atas nama talent (wajib audit record)
 */
router.post('/moments', requirePermission('manage_editorial'), async (req, res) => {
  try {
    const talentId = Number(req.body.talentId);
    const content = String(req.body.content || '').trim().slice(0, 1500);
    const trackTitle = req.body.trackTitle ? String(req.body.trackTitle).trim().slice(0, 120) : null;

    if (!talentId || !content) {
      return sendError(req, res, 400, 'INVALID_MOMENT_INPUT', 'Talent dan isi Moment wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO moments (talent_id, moment_type, content, track_title, is_approved)
       VALUES ($1, 'bulletin', $2, $3, TRUE)
       RETURNING *`,
      [talentId, content, trackTitle]
    );

    await writeAuditLog(query, {
      actorId: req.user.telegram_id,
      action: 'post_moment_behalf_talent',
      targetType: 'moment',
      targetId: inserted.rows[0].id,
      reason: req.body.reason || 'Publikasi editorial resmi',
      details: { talentId }
    });

    return res.json({ ok: true, moment: inserted.rows[0] });
  } catch (err) {
    console.error(`[OWNER ADD MOMENT ERROR] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'MOMENT_CREATE_FAILED', 'Gagal mempublikasikan Moment.');
  }
});

/**
 * GET /api/owner/audit-logs — Riwayat audit tindakan staff
 */
router.get('/audit-logs', requirePermission('view_audit_logs'), async (req, res) => {
  try {
    const logsRes = await query(
      `SELECT a.*, u.first_name AS actor_name, u.role AS actor_role
       FROM audit_logs a
       LEFT JOIN users u ON u.telegram_id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 100`
    );
    return res.json({ ok: true, logs: logsRes.rows });
  } catch (err) {
    console.error(`[OWNER AUDIT LOGS] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'AUDIT_LOGS_FAILED', 'Gagal memuat log audit.');
  }
});

module.exports = router;
