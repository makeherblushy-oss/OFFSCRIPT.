const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { query, withTransaction } = require('../database/db');
const { releaseEscrowMuse } = require('../database/ledger');
const { notifyClientBookingAccepted, notifyClientBookingDeclined } = require('../bot/notifier');
const { reportErrorToTelegram } = require('../utils/telemetryAndBackup');

const router = express.Router();

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
    cb(null, `talent_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Format foto harus JPG, PNG, atau WEBP (maks. 5MB).'));
    }
  }
});

function sendError(req, res, statusCode, code, message, rawErr = null) {
  if (statusCode >= 500 && rawErr) {
    reportErrorToTelegram({
      source: 'TALENT_ROUTE_500',
      method: req.method,
      path: req.originalUrl,
      statusCode,
      requestId: req.requestId || '-',
      userId: req.user?.telegram_id || 'anonymous',
      userRole: req.user?.role || '-',
      message: `[${code}] ${rawErr.message || message}`,
      stack: rawErr.stack,
      body: req.body
    });
  }
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

/**
 * Middleware: memastikan user adalah talent terdaftar (atau owner yang sedang menginspeksi)
 */
async function requireTalentOrOwner(req, res, next) {
  try {
    const telegramId = String(req.user.telegram_id);
    const isOwner = req.user.role === 'owner';
    const requestedTalentId = req.params.talentId || req.body?.talentId || req.query?.talentId;

    let talentRes;
    if (isOwner && requestedTalentId) {
      talentRes = await query('SELECT * FROM talents WHERE id = $1 LIMIT 1', [Number(requestedTalentId)]);
    } else {
      talentRes = await query('SELECT * FROM talents WHERE telegram_id = $1 LIMIT 1', [telegramId]);
    }

    const talent = talentRes.rows[0] || null;
    if (!talent && !isOwner) {
      return sendError(req, res, 403, 'FORBIDDEN_TALENT', 'Akses khusus talent terdaftar.');
    }

    if (talent && ['suspended', 'archived'].includes(talent.availability) && !isOwner) {
      return sendError(req, res, 403, 'TALENT_INACTIVE', 'Profil talent Anda sedang dinonaktifkan oleh manajemen.');
    }

    req.talent = talent;
    return next();
  } catch (err) {
    console.error(`[TALENT AUTH ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'TALENT_AUTH_FAILED', 'Gagal memverifikasi profil talent.', err);
  }
}

router.use(requireTalentOrOwner);

/**
 * POST /api/talent/upload — Upload foto avatar talent ke /public/uploads
 */
router.post('/upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return sendError(req, res, 400, 'UPLOAD_FAILED', err.message || 'Gagal mengunggah foto.');
    }
    if (!req.file) {
      return sendError(req, res, 400, 'NO_FILE', 'Pilih file foto terlebih dahulu.');
    }
    return res.json({
      ok: true,
      url: `/uploads/${req.file.filename}`
    });
  });
});

/**
 * GET /api/talent/me — Profil talent, paket aktif, inbox reservasi, KPI & gift cabinet
 */
router.get('/me', async (req, res) => {
  try {
    if (!req.talent) {
      return res.json({ ok: true, talent: null, packages: [], incomingRequests: [], stats: null, gifts: [] });
    }

    const [pkgRes, incomingRes, statsRes, giftsRes] = await Promise.all([
      query(
        `SELECT *
         FROM service_packages
         WHERE talent_id = $1 AND is_active = TRUE
         ORDER BY price_muse ASC, id ASC`,
        [req.talent.id]
      ),
      query(
        `SELECT c.*,
                u.first_name AS client_name,
                u.username AS client_username,
                p.duration_minutes AS pkg_duration_minutes,
                p.name AS pkg_name
         FROM contracts c
         LEFT JOIN users u ON u.telegram_id = c.client_id
         LEFT JOIN service_packages p ON p.id = c.package_id
         WHERE c.talent_id = $1 AND c.status IN ('requested', 'reschedule_proposed')
         ORDER BY c.created_at DESC`,
        [req.talent.id]
      ),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('requested', 'reschedule_proposed'))::int AS pending_requests,
           COUNT(*) FILTER (WHERE status IN ('confirmed', 'scheduled', 'active', 'paused'))::int AS active_sessions,
           COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_sessions,
           COALESCE(SUM(price) FILTER (WHERE status = 'completed' AND payment_status = 'settled'), 0)::int AS total_earned_muse
         FROM contracts
         WHERE talent_id = $1`,
        [req.talent.id]
      ),
      query(
        `SELECT gt.*,
                g.name AS gift_name,
                g.webm_url,
                g.poster_url,
                CASE WHEN gt.is_public THEN COALESCE(u.first_name, 'Member') ELSE 'Pengagum Rahasia' END AS sender_name
         FROM gift_transactions gt
         LEFT JOIN gifts g ON g.id = gt.gift_id
         LEFT JOIN users u ON u.telegram_id = gt.sender_id
         WHERE gt.talent_id = $1
         ORDER BY gt.created_at DESC
         LIMIT 20`,
        [req.talent.id]
      ).catch(() => ({ rows: [] }))
    ]);

    const packages = pkgRes.rows.map((p) => ({
      ...p,
      title: p.title || p.name
    }));

    const incomingRequests = incomingRes.rows.map((c) => ({
      ...c,
      duration_minutes: c.duration_minutes || c.package_snapshot?.duration_minutes || c.pkg_duration_minutes || 45,
      package_snapshot: c.package_snapshot || { name: c.pkg_name || 'Session Package' }
    }));

    return res.json({
      ok: true,
      talent: {
        ...req.talent,
        status: req.talent.availability,
        avatar_url: req.talent.photos?.[0] || null
      },
      packages,
      incomingRequests,
      stats: statsRes.rows[0] || {
        pending_requests: 0,
        active_sessions: 0,
        completed_sessions: 0,
        total_earned_muse: 0
      },
      gifts: giftsRes.rows
    });
  } catch (err) {
    console.error(`[TALENT ME ERROR] [${req.requestId}]`, err);
    return sendError(
      req,
      res,
      500,
      'TALENT_STUDIO_LOAD_FAILED',
      `Gagal memuat data studio talent: ${err.message}`,
      err
    );
  }
});

/**
 * PATCH /api/talent/status — Ganti availability & vacation mode
 */
router.patch('/status', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }

    const allowed = ['available', 'scheduled', 'busy', 'rest', 'away', 'offline'];
    const rawStatus = String(req.body.status || req.body.availability || '').toLowerCase().trim();
    const mappedStatus = rawStatus === 'offline' ? 'rest' : rawStatus;

    if (mappedStatus && !allowed.includes(mappedStatus)) {
      return sendError(req, res, 400, 'INVALID_STATUS', 'Status tidak valid (available / scheduled / rest).');
    }

    const nextAvailability = mappedStatus || req.talent.availability;
    const nextVacation = req.body.vacationMode !== undefined
      ? Boolean(req.body.vacationMode)
      : (nextAvailability === 'rest' ? true : (nextAvailability === 'available' ? false : req.talent.vacation_mode));

    const updated = await query(
      `UPDATE talents
       SET availability = $1, vacation_mode = $2, updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [nextAvailability, nextVacation, req.talent.id]
    );

    return res.json({
      ok: true,
      talent: {
        ...updated.rows[0],
        status: updated.rows[0].availability,
        avatar_url: updated.rows[0].photos?.[0] || null
      }
    });
  } catch (err) {
    console.error(`[TALENT STATUS ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'TALENT_STATUS_FAILED', 'Gagal memperbarui status ketersediaan.', err);
  }
});

/**
 * PATCH /api/talent/profile — Edit status, profil karakter, typing style, boundaries & foto
 */
router.patch('/profile', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }

    const allowedAvail = ['available', 'scheduled', 'busy', 'rest', 'away'];
    let availability = req.talent.availability;
    if (req.body.availability !== undefined || req.body.status !== undefined) {
      const raw = String(req.body.availability || req.body.status).toLowerCase().trim();
      const norm = raw === 'offline' ? 'rest' : raw;
      if (!allowedAvail.includes(norm)) {
        return sendError(req, res, 400, 'INVALID_STATUS', 'Status ketersediaan tidak valid.');
      }
      availability = norm;
    }

    const nextVacation = availability === 'rest'
      ? true
      : (availability === 'available' ? false : req.talent.vacation_mode);

    const stageName = req.body.stageName !== undefined
      ? String(req.body.stageName).trim().slice(0, 100)
      : req.talent.stage_name;
    const tagline = req.body.tagline !== undefined
      ? String(req.body.tagline).trim().slice(0, 180)
      : req.talent.tagline;
    const bio = req.body.bio !== undefined
      ? String(req.body.bio).trim().slice(0, 2000)
      : req.talent.bio;
    const typingStyle = req.body.typingStyle !== undefined
      ? String(req.body.typingStyle).trim().slice(0, 64)
      : req.talent.typing_style;
    const activeHours = req.body.activeHours !== undefined
      ? String(req.body.activeHours).trim().slice(0, 64)
      : req.talent.active_hours;
    const responseMode = req.body.responseMode !== undefined
      ? String(req.body.responseMode).trim().slice(0, 24)
      : req.talent.response_mode;

    let photos = req.talent.photos || [];
    if (Array.isArray(req.body.photos)) {
      photos = req.body.photos.map((u) => String(u).trim()).filter(Boolean).slice(0, 6);
    } else if (req.body.avatarUrl) {
      const cleanUrl = String(req.body.avatarUrl).trim();
      photos = [cleanUrl, ...photos.filter((p) => p !== cleanUrl)].slice(0, 6);
    }

    let vibeTags = req.talent.vibe_tags || [];
    if (Array.isArray(req.body.vibeTags)) {
      vibeTags = req.body.vibeTags.map((v) => String(v).trim()).filter(Boolean).slice(0, 8);
    }

    const boundaries = req.body.boundaries && typeof req.body.boundaries === 'object'
      ? { ...(req.talent.boundaries || {}), ...req.body.boundaries }
      : req.talent.boundaries;

    let chatPreview = req.talent.chat_preview;
    if (req.body.chatPreview !== undefined) {
      if (Array.isArray(req.body.chatPreview)) {
        chatPreview = req.body.chatPreview.slice(0, 6);
      } else {
        const textPreview = String(req.body.chatPreview).trim().slice(0, 300);
        chatPreview = textPreview ? [textPreview] : [];
      }
    }

    const updated = await query(
      `UPDATE talents
       SET stage_name = $1,
           tagline = $2,
           bio = $3,
           vibe_tags = $4,
           typing_style = $5,
           active_hours = $6,
           response_mode = $7,
           boundaries = $8::jsonb,
           chat_preview = $9::jsonb,
           photos = $10,
           availability = $11,
           vacation_mode = $12,
           updated_at = NOW()
       WHERE id = $13
       RETURNING *`,
      [
        stageName || req.talent.stage_name,
        tagline,
        bio,
        vibeTags,
        typingStyle,
        activeHours,
        responseMode,
        JSON.stringify(boundaries || {}),
        JSON.stringify(chatPreview || []),
        photos,
        availability,
        nextVacation,
        req.talent.id
      ]
    );

    return res.json({
      ok: true,
      talent: {
        ...updated.rows[0],
        status: updated.rows[0].availability,
        avatar_url: updated.rows[0].photos?.[0] || null
      }
    });
  } catch (err) {
    console.error(`[TALENT PROFILE ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'TALENT_PROFILE_FAILED', 'Gagal memperbarui profil talent.', err);
  }
});

/**
 * GET / PUT /api/talent/availability — Jadwal slot kerja mingguan talent
 */
router.get('/availability', async (req, res) => {
  try {
    if (!req.talent) return res.json({ ok: true, slots: [] });
    const slotsRes = await query(
      `SELECT id, day_of_week, start_time, end_time, is_active
       FROM talent_availability
       WHERE talent_id = $1
       ORDER BY day_of_week ASC, start_time ASC`,
      [req.talent.id]
    );
    return res.json({ ok: true, timezone: req.talent.timezone, slots: slotsRes.rows });
  } catch (err) {
    console.error(`[TALENT AVAIL GET] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'AVAILABILITY_LOAD_FAILED', 'Gagal memuat jadwal.', err);
  }
});

router.put('/availability', async (req, res) => {
  try {
    if (!req.talent) return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    const slots = Array.isArray(req.body.slots) ? req.body.slots : [];
    const maxConcurrent = req.body.maxConcurrentSessions !== undefined
      ? Math.min(Math.max(parseInt(req.body.maxConcurrentSessions, 10) || 1, 1), 5)
      : req.talent.max_concurrent_sessions;

    await withTransaction(async (client) => {
      await client.query(
        'UPDATE talents SET max_concurrent_sessions = $1, updated_at = NOW() WHERE id = $2',
        [maxConcurrent, req.talent.id]
      );
      await client.query('DELETE FROM talent_availability WHERE talent_id = $1', [req.talent.id]);

      for (const s of slots.slice(0, 28)) {
        const dow = Number(s.dayOfWeek ?? s.day_of_week);
        if (dow >= 0 && dow <= 6 && s.startTime && s.endTime) {
          await client.query(
            `INSERT INTO talent_availability (talent_id, day_of_week, start_time, end_time, is_active)
             VALUES ($1, $2, $3, $4, $5)`,
            [req.talent.id, dow, String(s.startTime), String(s.endTime), s.isActive !== false]
          );
        }
      }
    });

    return res.json({ ok: true, message: 'Jadwal ketersediaan berhasil disimpan.' });
  } catch (err) {
    console.error(`[TALENT AVAIL PUT] [${req.requestId}]`, err);
    return sendError(req, res, 400, 'AVAILABILITY_SAVE_FAILED', 'Gagal menyimpan jadwal.');
  }
});

/**
 * POST /api/talent/packages — Talent menambah paket sesi miliknya sendiri
 */
router.post('/packages', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }
    const name = String(req.body.name || req.body.title || '').trim().slice(0, 80);
    const description = String(req.body.description || '').trim().slice(0, 500) || null;
    const durationMinutes = Math.max(5, Number(req.body.durationMinutes || 60));
    const priceMuse = Math.max(1, Number(req.body.priceMuse || 50));
    const isAdultOnly = Boolean(req.body.isAdultOnly);

    if (!name) {
      return sendError(req, res, 400, 'PACKAGE_NAME_REQUIRED', 'Judul paket wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO service_packages (
         talent_id, name, description, duration_minutes, price_muse, is_adult_only, is_approved, is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE)
       RETURNING *, name AS title`,
      [req.talent.id, name, description, durationMinutes, priceMuse, isAdultOnly]
    );

    return res.json({ ok: true, package: inserted.rows[0] });
  } catch (err) {
    console.error(`[TALENT ADD PKG ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'PACKAGE_CREATE_FAILED', 'Gagal menambah paket sesi.', err);
  }
});

/**
 * DELETE /api/talent/packages/:pkgId — Soft-archive paket agar kontrak lama tetap valid
 */
router.delete('/packages/:pkgId', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }
    await query(
      `UPDATE service_packages
       SET is_active = FALSE, updated_at = NOW()
       WHERE id = $1 AND talent_id = $2`,
      [Number(req.params.pkgId), req.talent.id]
    );
    return res.json({ ok: true });
  } catch (err) {
    console.error(`[TALENT DEL PKG ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'PACKAGE_ARCHIVE_FAILED', 'Gagal mengarsipkan paket sesi.', err);
  }
});

/**
 * POST /api/talent/bookings/:contractId/respond — Accept atau Decline request booking di Inbox
 */
router.post('/bookings/:contractId/respond', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }

    const contractId = Number(req.params.contractId);
    const decision = String(req.body.decision || req.body.action || '').toLowerCase().trim();
    const reason = String(req.body.reason || '').trim().slice(0, 200);

    if (!['accept', 'decline'].includes(decision)) {
      return sendError(req, res, 400, 'INVALID_DECISION', 'Keputusan harus accept atau decline.');
    }

    const outcome = await withTransaction(async (client) => {
      const cRes = await client.query(
        `SELECT c.*, u_t.username AS talent_username,
                COALESCE(c.package_snapshot->>'name', p.name) AS package_name
         FROM contracts c
         JOIN talents t ON t.id = c.talent_id
         JOIN users u_t ON u_t.telegram_id = t.telegram_id
         JOIN service_packages p ON p.id = c.package_id
         WHERE c.id = $1 AND c.talent_id = $2
         FOR UPDATE`,
        [contractId, req.talent.id]
      );
      if (cRes.rowCount === 0) throw new Error('CONTRACT_NOT_FOUND');
      const c = cRes.rows[0];

      if (!['requested', 'reschedule_proposed'].includes(c.status)) {
        throw new Error('CONTRACT_NOT_PENDING');
      }

      if (decision === 'accept') {
        const upd = await client.query(
          `UPDATE contracts
           SET status = 'confirmed',
               talent_accepted_at = NOW(),
               reschedule_payload = NULL,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [c.id]
        );

        await client.query(
          `INSERT INTO contract_events (contract_id, actor_id, event_type, from_status, to_status, metadata)
           VALUES ($1, $2, 'booking_accepted', $3, 'confirmed', '{}'::jsonb)`,
          [c.id, req.user.telegram_id, c.status]
        );

        return { decision: 'accept', contract: upd.rows[0], meta: c };
      }

      const shouldRefund = c.currency === 'MUSE' && c.price > 0 && c.payment_status === 'held';
      const upd = await client.query(
        `UPDATE contracts
         SET status = 'declined',
             payment_status = $2,
             cancel_reason = $3,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [c.id, shouldRefund ? 'refunded' : c.payment_status, reason || 'Ditolak oleh talent']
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
        [c.id, req.user.telegram_id, c.status, JSON.stringify({ refunded: shouldRefund, reason })]
      );

      return { decision: 'decline', contract: upd.rows[0], meta: c };
    });

    if (outcome.decision === 'accept') {
      await notifyClientBookingAccepted(
        outcome.meta.client_id,
        outcome.contract,
        req.talent.stage_name,
        outcome.meta.talent_username
      );
    } else {
      await notifyClientBookingDeclined(
        outcome.meta.client_id,
        outcome.contract,
        req.talent.stage_name
      );
    }

    return res.json({
      ok: true,
      message: outcome.decision === 'accept'
        ? 'Reservasi diterima. Sesi siap dimulai!'
        : 'Reservasi ditolak & saldo escrow dikembalikan ke member.',
      contract: outcome.contract
    });
  } catch (err) {
    console.error(`[TALENT BOOKING RESPOND] [${req.requestId}]`, err);
    return sendError(req, res, 400, err.message || 'RESPOND_FAILED', `Gagal memproses keputusan: ${err.message}`);
  }
});

/**
 * PATCH /api/talent/gifts/:giftTxId/visibility — Atur apakah hadiah tampil di Gift Cabinet publik
 */
router.patch('/gifts/:giftTxId/visibility', async (req, res) => {
  try {
    if (!req.talent) return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    const visible = Boolean(req.body.visible);

    const updated = await query(
      `UPDATE gift_transactions
       SET talent_cabinet_visible = $1
       WHERE id = $2 AND talent_id = $3
       RETURNING id, talent_cabinet_visible`,
      [visible, Number(req.params.giftTxId), req.talent.id]
    );
    if (updated.rowCount === 0) {
      return sendError(req, res, 404, 'GIFT_TX_NOT_FOUND', 'Riwayat hadiah tidak ditemukan.');
    }
    return res.json({ ok: true, giftTransaction: updated.rows[0] });
  } catch (err) {
    console.error(`[TALENT GIFT VISIBILITY] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'GIFT_VISIBILITY_FAILED', 'Gagal memperbarui visibilitas hadiah.', err);
  }
});

/**
 * POST /api/talent/moments — Talent memposting status, kutipan, atau lagu ke Lounge
 */
router.post('/moments', async (req, res) => {
  try {
    if (!req.talent) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }
    const content = String(req.body.content || '').trim().slice(0, 1500);
    const momentType = ['post', 'note', 'quote', 'song', 'bulletin'].includes(req.body.momentType)
      ? req.body.momentType
      : 'post';
    const trackTitle = req.body.trackTitle ? String(req.body.trackTitle).trim().slice(0, 120) : null;
    const trackArtist = req.body.trackArtist ? String(req.body.trackArtist).trim().slice(0, 120) : null;
    const trackUrl = req.body.trackUrl ? String(req.body.trackUrl).trim().slice(0, 300) : null;
    const mediaUrl = req.body.mediaUrl ? String(req.body.mediaUrl).trim().slice(0, 300) : null;

    if (!content) {
      return sendError(req, res, 400, 'EMPTY_MOMENT', 'Isi status Moment tidak boleh kosong.');
    }

    const inserted = await query(
      `INSERT INTO moments (
         talent_id, moment_type, content, media_url, track_title, track_artist, track_url, is_approved
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       RETURNING *`,
      [req.talent.id, momentType, content, mediaUrl, trackTitle, trackArtist, trackUrl]
    );

    return res.json({ ok: true, moment: inserted.rows[0] });
  } catch (err) {
    console.error(`[TALENT MOMENT ERROR] [${req.requestId}]`, err);
    return sendError(req, res, 500, 'MOMENT_CREATE_FAILED', 'Gagal mempublikasikan Moment.', err);
  }
});

module.exports = router;
