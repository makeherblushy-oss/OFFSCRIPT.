const express = require('express');
const env = require('../config/env');
const { query } = require('../database/db');
const { requireTermsAccepted, ACTIVE_RULES_VERSION } = require('../middleware/rbac');

const router = express.Router();

function sendError(req, res, statusCode, code, message) {
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

/**
 * GET /api/public/me
 * Memuat profil sesi user, versi consent aktif, saldo available/reserved, dan profil talent
 */
router.get('/me', async (req, res) => {
  try {
    const [talentRes, bookmarksRes, followsRes] = await Promise.all([
      query('SELECT * FROM talents WHERE telegram_id = $1', [req.user.telegram_id]),
      query(
        `SELECT target_id FROM bookmarks WHERE telegram_id = $1 AND target_type = 'talent'`,
        [req.user.telegram_id]
      ),
      query(
        `SELECT talent_id FROM follows WHERE follower_id = $1`,
        [req.user.telegram_id]
      )
    ]);

    const hasAcceptedLatest =
      Boolean(req.user.terms_accepted_at) &&
      (!req.user.consent_version || req.user.consent_version === ACTIVE_RULES_VERSION);

    return res.json({
      ok: true,
      config: {
        agencyName: env.AGENCY_NAME,
        currencyName: env.CURRENCY_NAME,
        currencySymbol: env.CURRENCY_SYMBOL,
        activeRulesVersion: ACTIVE_RULES_VERSION
      },
      user: {
        telegramId: req.user.telegram_id,
        memberNumber: req.user.member_number,
        username: req.user.username,
        firstName: req.user.first_name,
        role: req.user.role,
        title: req.user.title || 'The Guest',
        isAdultVerified: req.user.is_adult_verified,
        termsAccepted: hasAcceptedLatest,
        consentVersion: req.user.consent_version || null,
        museBalance: req.user.muse_balance,
        reservedBalance: req.user.reserved_balance || 0,
        lastDailyClaim: req.user.last_daily_claim,
        lastDailyClaimDate: req.user.last_daily_claim_date || null,
        preferences: req.user.preferences || {}
      },
      savedTalentIds: bookmarksRes.rows.map((r) => r.target_id),
      followedTalentIds: followsRes.rows.map((r) => r.talent_id),
      talentProfile: talentRes.rows[0] || null
    });
  } catch (err) {
    console.error(`[PUBLIC /me] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'PROFILE_LOAD_FAILED', 'Gagal memuat profil sesi.');
  }
});

/**
 * POST /api/public/consent
 * Menyimpan persetujuan House Rules versi aktif dan deklarasi kelayakan usia (18+)
 */
router.post('/consent', async (req, res) => {
  try {
    const { acceptTerms, confirmAdult } = req.body;
    if (!acceptTerms) {
      return sendError(
        req,
        res,
        400,
        'TERMS_REQUIRED',
        'Anda wajib menyetujui House Rules agensi untuk melanjutkan.'
      );
    }

    const updated = await query(
      `UPDATE users
       SET terms_accepted_at = NOW(),
           consent_version = $1,
           is_adult_verified = CASE WHEN $2::boolean THEN TRUE ELSE is_adult_verified END,
           updated_at = NOW()
       WHERE telegram_id = $3
       RETURNING terms_accepted_at, consent_version, is_adult_verified`,
      [ACTIVE_RULES_VERSION, Boolean(confirmAdult), req.user.telegram_id]
    );

    return res.json({
      ok: true,
      termsAccepted: Boolean(updated.rows[0].terms_accepted_at),
      consentVersion: updated.rows[0].consent_version,
      isAdultVerified: updated.rows[0].is_adult_verified
    });
  } catch (err) {
    console.error(`[PUBLIC /consent] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'CONSENT_SAVE_FAILED', 'Gagal menyimpan persetujuan.');
  }
});

/**
 * GET /api/public/talents
 * Katalog talent terkurasi dengan search, filter collection/availability/budget, dan sorting
 */
router.get('/talents', requireTermsAccepted, async (req, res) => {
  try {
    const {
      collection,
      availability,
      q = '',
      maxPrice,
      sort = 'recommended'
    } = req.query;

    const params = [req.user.telegram_id];
    const conditions = [
      `t.is_approved = TRUE`,
      `t.availability NOT IN ('suspended', 'archived')`
    ];

    if (collection && collection !== 'ALL') {
      params.push(String(collection).toUpperCase());
      conditions.push(`t.collection = $${params.length}`);
    }

    if (availability && availability !== 'ALL') {
      params.push(String(availability).toLowerCase());
      conditions.push(`t.availability = $${params.length}`);
    }

    const searchTerm = String(q || '').trim();
    if (searchTerm) {
      params.push(`%${searchTerm}%`);
      const idx = params.length;
      conditions.push(
        `(t.stage_name ILIKE $${idx} OR t.tagline ILIKE $${idx} OR array_to_string(t.vibe_tags, ' ') ILIKE $${idx})`
      );
    }

    let orderSql = 'ORDER BY t.is_featured DESC, t.id ASC';
    if (sort === 'newest') orderSql = 'ORDER BY t.created_at DESC, t.id DESC';

    const talentsRes = await query(
      `SELECT t.id, t.stage_name, t.tagline, t.collection, t.bio, t.chat_preview,
              t.vibe_tags, t.languages, t.typing_style, t.active_hours, t.timezone,
              t.response_mode, t.availability, t.vacation_mode, t.boundaries, t.photos,
              t.rank, t.is_featured, t.created_at,
              COALESCE(ROUND(AVG(r.rating), 1), 0) AS avg_rating,
              COUNT(DISTINCT r.id)::int AS review_count,
              (b.target_id IS NOT NULL) AS is_saved
       FROM talents t
       LEFT JOIN reviews r ON r.talent_id = t.id AND r.is_visible = TRUE
       LEFT JOIN bookmarks b ON b.telegram_id = $1 AND b.target_type = 'talent' AND b.target_id = t.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY t.id, b.target_id
       ${orderSql}`,
      params
    );

    const packagesRes = await query(
      `SELECT id, talent_id, name, description, deliverables, exclusions,
              duration_minutes, price_muse, price_stars, is_adult_only
       FROM service_packages
       WHERE is_active = TRUE AND is_approved = TRUE
       ORDER BY price_muse ASC, id ASC`
    );

    const packagesByTalent = {};
    for (const pkg of packagesRes.rows) {
      if (!req.user.is_adult_verified && pkg.is_adult_only) continue;
      if (!packagesByTalent[pkg.talent_id]) packagesByTalent[pkg.talent_id] = [];
      packagesByTalent[pkg.talent_id].push(pkg);
    }

    const parsedMaxPrice = maxPrice ? Number(maxPrice) : null;
    let catalog = talentsRes.rows.map((t) => {
      const activePkgs = packagesByTalent[t.id] || [];
      const startingPrice = activePkgs.length > 0
        ? Math.min(...activePkgs.map((p) => p.price_muse))
        : null;

      return {
        ...t,
        avatar_url: t.photos?.[0] || null,
        starting_price_muse: startingPrice,
        packages: activePkgs
      };
    });

    if (parsedMaxPrice && parsedMaxPrice > 0) {
      catalog = catalog.filter(
        (t) => t.starting_price_muse !== null && t.starting_price_muse <= parsedMaxPrice
      );
    }

    if (sort === 'price_asc') {
      catalog.sort((a, b) => (a.starting_price_muse ?? 999999) - (b.starting_price_muse ?? 999999));
    } else if (sort === 'price_desc') {
      catalog.sort((a, b) => (b.starting_price_muse ?? 0) - (a.starting_price_muse ?? 0));
    }

    return res.json({ ok: true, talents: catalog });
  } catch (err) {
    console.error(`[PUBLIC /talents] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'CATALOG_LOAD_FAILED', 'Gagal memuat katalog talent.');
  }
});

/**
 * GET /api/public/talents/:id
 * Detail lengkap profil talent: paket aktif, jadwal, ulasan terverifikasi & Gift Cabinet
 */
router.get('/talents/:id', requireTermsAccepted, async (req, res) => {
  try {
    const talentId = Number(req.params.id);
    if (!talentId) return sendError(req, res, 400, 'INVALID_ID', 'ID talent tidak valid.');

    const talentRes = await query(
      `SELECT t.id, t.stage_name, t.tagline, t.collection, t.bio, t.chat_preview,
              t.vibe_tags, t.languages, t.typing_style, t.active_hours, t.timezone,
              t.response_mode, t.availability, t.vacation_mode, t.boundaries, t.photos,
              t.rank, t.is_featured,
              (b.target_id IS NOT NULL) AS is_saved,
              (f.talent_id IS NOT NULL) AS is_following
       FROM talents t
       LEFT JOIN bookmarks b ON b.telegram_id = $1 AND b.target_type = 'talent' AND b.target_id = t.id
       LEFT JOIN follows f ON f.follower_id = $1 AND f.talent_id = t.id
       WHERE t.id = $2 AND t.is_approved = TRUE AND t.availability NOT IN ('suspended', 'archived')`,
      [req.user.telegram_id, talentId]
    );

    if (talentRes.rowCount === 0) {
      return sendError(req, res, 404, 'TALENT_NOT_FOUND', 'Profil talent tidak ditemukan.');
    }

    const [pkgRes, availRes, reviewRes, cabinetRes] = await Promise.all([
      query(
        `SELECT id, talent_id, name, description, deliverables, exclusions,
                duration_minutes, price_muse, price_stars, is_adult_only
         FROM service_packages
         WHERE talent_id = $1 AND is_active = TRUE AND is_approved = TRUE
         ORDER BY price_muse ASC`,
        [talentId]
      ),
      query(
        `SELECT day_of_week, start_time, end_time
         FROM talent_availability
         WHERE talent_id = $1 AND is_active = TRUE
         ORDER BY day_of_week ASC, start_time ASC`,
        [talentId]
      ),
      query(
        `SELECT r.id, r.rating, r.comment, r.created_at, u.first_name AS client_name
         FROM reviews r
         JOIN users u ON u.telegram_id = r.client_id
         WHERE r.talent_id = $1 AND r.is_visible = TRUE
         ORDER BY r.created_at DESC
         LIMIT 15`,
        [talentId]
      ),
      query(
        `SELECT gt.id, gt.message, gt.created_at, g.name AS gift_name, g.poster_url, g.webm_url,
                CASE WHEN gt.is_public THEN u.first_name ELSE 'Anonymous Guest' END AS sender_name
         FROM gift_transactions gt
         JOIN gifts g ON g.id = gt.gift_id
         JOIN users u ON u.telegram_id = gt.sender_id
         WHERE gt.talent_id = $1 AND gt.talent_cabinet_visible = TRUE
         ORDER BY gt.created_at DESC
         LIMIT 12`,
        [talentId]
      )
    ]);

    const visiblePackages = pkgRes.rows.filter(
      (pkg) => req.user.is_adult_verified || !pkg.is_adult_only
    );

    return res.json({
      ok: true,
      talent: {
        ...talentRes.rows[0],
        avatar_url: talentRes.rows[0].photos?.[0] || null,
        packages: visiblePackages,
        schedule: availRes.rows,
        reviews: reviewRes.rows,
        giftCabinet: cabinetRes.rows
      }
    });
  } catch (err) {
    console.error(`[PUBLIC /talents/:id] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'TALENT_DETAIL_FAILED', 'Gagal memuat detail profil talent.');
  }
});

/**
 * POST /api/public/chemistry-finder
 * Chemistry Finder 2.0: filter keras (budget/durasi/jadwal) + skoring berbobot dengan alasan jelas
 */
router.post('/chemistry-finder', requireTermsAccepted, async (req, res) => {
  try {
    const {
      vibes = [],
      communicationStyle = '',
      language = '',
      maxBudget = null,
      preferredDuration = null,
      availableOnly = true
    } = req.body;

    const normalizedVibes = Array.isArray(vibes)
      ? vibes.map((v) => String(v).toLowerCase().trim()).filter(Boolean)
      : [];
    const normStyle = String(communicationStyle || '').toLowerCase().trim();
    const normLang = String(language || '').toLowerCase().trim();
    const budgetCap = maxBudget ? Number(maxBudget) : null;
    const targetDuration = preferredDuration ? Number(preferredDuration) : null;

    const conditions = [
      `t.is_approved = TRUE`,
      `t.vacation_mode = FALSE`,
      `t.availability NOT IN ('suspended', 'archived')`
    ];
    if (availableOnly) {
      conditions.push(`t.availability = 'available'`);
    }

    const [talentsRes, pkgRes] = await Promise.all([
      query(
        `SELECT t.id, t.stage_name, t.tagline, t.collection, t.vibe_tags, t.languages,
                t.typing_style, t.active_hours, t.response_mode, t.availability, t.photos, t.rank
         FROM talents t
         WHERE ${conditions.join(' AND ')}`
      ),
      query(
        `SELECT id, talent_id, name, duration_minutes, price_muse, is_adult_only
         FROM service_packages
         WHERE is_active = TRUE AND is_approved = TRUE`
      )
    ]);

    const pkgMap = {};
    for (const p of pkgRes.rows) {
      if (!req.user.is_adult_verified && p.is_adult_only) continue;
      if (!pkgMap[p.talent_id]) pkgMap[p.talent_id] = [];
      pkgMap[p.talent_id].push(p);
    }

    const recommendations = talentsRes.rows
      .map((t) => {
        const pkgs = pkgMap[t.id] || [];
        if (pkgs.length === 0) return null;

        // Filter keras budget
        const affordablePkgs = budgetCap
          ? pkgs.filter((p) => p.price_muse <= budgetCap)
          : pkgs;
        if (budgetCap && affordablePkgs.length === 0) return null;

        const reasons = [];
        let weightedScore = 0;

        // 1. Vibe match (bobot 40)
        const talentVibes = (t.vibe_tags || []).map((v) => v.toLowerCase());
        const matchedVibes = normalizedVibes.filter((v) => talentVibes.includes(v));
        if (normalizedVibes.length > 0 && matchedVibes.length > 0) {
          weightedScore += (matchedVibes.length / normalizedVibes.length) * 40;
          reasons.push(`Selaras dengan mood: ${matchedVibes.join(', ')}`);
        }

        // 2. Communication / Typing style (bobot 25)
        const styleText = `${t.typing_style || ''} ${t.response_mode || ''}`.toLowerCase();
        if (normStyle && styleText.includes(normStyle)) {
          weightedScore += 25;
          reasons.push(`Gaya interaksi ${t.typing_style} sesuai preferensi Anda`);
        }

        // 3. Language & Availability (bobot 20)
        const langMatch = normLang
          ? (t.languages || []).some((l) => l.toLowerCase().includes(normLang))
          : false;
        if (langMatch) {
          weightedScore += 10;
          reasons.push(`Mendukung bahasa ${language}`);
        }
        if (t.availability === 'available') {
          weightedScore += 10;
          reasons.push('Sedang membuka reservasi sekarang');
        }

        // 4. Duration fit (bobot 15)
        if (targetDuration) {
          const hasDuration = affordablePkgs.some(
            (p) => Math.abs(p.duration_minutes - targetDuration) <= 15
          );
          if (hasDuration) {
            weightedScore += 15;
            reasons.push(`Tersedia paket sekitar ${targetDuration} menit`);
          }
        }

        const startingPrice = Math.min(...affordablePkgs.map((p) => p.price_muse));

        return {
          ...t,
          avatar_url: t.photos?.[0] || null,
          starting_price_muse: startingPrice,
          packages: affordablePkgs,
          matchScore: Math.round(weightedScore),
          matchReasons: reasons.length > 0
            ? reasons
            : ['Talent terkurasi yang sesuai dengan kriteria budget dan jadwal Anda']
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 6);

    return res.json({ ok: true, recommendations });
  } catch (err) {
    console.error(`[PUBLIC /chemistry-finder] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'CHEMISTRY_FINDER_FAILED', 'Gagal memproses Chemistry Finder.');
  }
});

/**
 * POST /api/public/bookmarks — Toggle simpan talent atau moment ke daftar pribadi
 */
router.post('/bookmarks', requireTermsAccepted, async (req, res) => {
  try {
    const targetType = ['talent', 'moment'].includes(req.body.targetType) ? req.body.targetType : 'talent';
    const targetId = Number(req.body.targetId);
    if (!targetId) return sendError(req, res, 400, 'INVALID_TARGET', 'Target bookmark tidak valid.');

    const existing = await query(
      `SELECT 1 FROM bookmarks WHERE telegram_id = $1 AND target_type = $2 AND target_id = $3`,
      [req.user.telegram_id, targetType, targetId]
    );

    if (existing.rowCount > 0) {
      await query(
        `DELETE FROM bookmarks WHERE telegram_id = $1 AND target_type = $2 AND target_id = $3`,
        [req.user.telegram_id, targetType, targetId]
      );
      return res.json({ ok: true, saved: false });
    }

    await query(
      `INSERT INTO bookmarks (telegram_id, target_type, target_id) VALUES ($1, $2, $3)`,
      [req.user.telegram_id, targetType, targetId]
    );
    return res.json({ ok: true, saved: true });
  } catch (err) {
    console.error(`[PUBLIC /bookmarks] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'BOOKMARK_FAILED', 'Gagal memperbarui bookmark.');
  }
});

/**
 * POST /api/public/follows — Toggle follow talent untuk tab Following di Lounge
 */
router.post('/follows', requireTermsAccepted, async (req, res) => {
  try {
    const talentId = Number(req.body.talentId);
    if (!talentId) return sendError(req, res, 400, 'INVALID_TALENT', 'ID talent tidak valid.');

    const existing = await query(
      `SELECT 1 FROM follows WHERE follower_id = $1 AND talent_id = $2`,
      [req.user.telegram_id, talentId]
    );

    if (existing.rowCount > 0) {
      await query(
        `DELETE FROM follows WHERE follower_id = $1 AND talent_id = $2`,
        [req.user.telegram_id, talentId]
      );
      return res.json({ ok: true, following: false });
    }

    await query(
      `INSERT INTO follows (follower_id, talent_id) VALUES ($1, $2)`,
      [req.user.telegram_id, talentId]
    );
    return res.json({ ok: true, following: true });
  } catch (err) {
    console.error(`[PUBLIC /follows] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'FOLLOW_FAILED', 'Gagal memperbarui status follow.');
  }
});

/**
 * GET /api/public/moments
 * Mengambil feed Lounge Moments 2.0 (mendukung filter following & status reaksi user)
 */
router.get('/moments', requireTermsAccepted, async (req, res) => {
  try {
    const { feed = 'all' } = req.query;
    const params = [req.user.telegram_id];
    const conditions = [
      `m.is_approved = TRUE`,
      `m.is_archived = FALSE`,
      `t.is_approved = TRUE`,
      `t.availability NOT IN ('suspended', 'archived')`
    ];

    if (feed === 'following') {
      conditions.push(`f.talent_id IS NOT NULL`);
    }

    const momentsRes = await query(
      `SELECT m.id, m.moment_type, m.content, m.media_url,
              m.track_title, m.track_artist, m.track_url,
              m.likes_count, m.comments_enabled, m.created_at,
              t.id AS talent_id, t.stage_name, t.collection, t.photos[1] AS avatar,
              (mr.telegram_id IS NOT NULL) AS is_liked,
              mr.reaction_type AS user_reaction,
              (bm.target_id IS NOT NULL) AS is_bookmarked
       FROM moments m
       JOIN talents t ON t.id = m.talent_id
       LEFT JOIN follows f ON f.follower_id = $1 AND f.talent_id = t.id
       LEFT JOIN moment_reactions mr ON mr.moment_id = m.id AND mr.telegram_id = $1
       LEFT JOIN bookmarks bm ON bm.telegram_id = $1 AND bm.target_type = 'moment' AND bm.target_id = m.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY m.created_at DESC
       LIMIT 40`,
      params
    );

    return res.json({ ok: true, moments: momentsRes.rows });
  } catch (err) {
    console.error(`[PUBLIC /moments] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'MOMENTS_LOAD_FAILED', 'Gagal memuat Lounge Moments.');
  }
});

/**
 * POST /api/public/moments/:id/react — Toggle reaksi pada Lounge Moment
 */
router.post('/moments/:id/react', requireTermsAccepted, async (req, res) => {
  try {
    const momentId = Number(req.params.id);
    const reactionType = ['heart', 'rose', 'sparkle', 'vinyl'].includes(req.body.reactionType)
      ? req.body.reactionType
      : 'heart';

    const existing = await query(
      `SELECT reaction_type FROM moment_reactions WHERE moment_id = $1 AND telegram_id = $2`,
      [momentId, req.user.telegram_id]
    );

    let liked = false;
    if (existing.rowCount > 0) {
      await query(
        `DELETE FROM moment_reactions WHERE moment_id = $1 AND telegram_id = $2`,
        [momentId, req.user.telegram_id]
      );
      await query(
        `UPDATE moments SET likes_count = GREATEST(0, likes_count - 1) WHERE id = $1`,
        [momentId]
      );
    } else {
      await query(
        `INSERT INTO moment_reactions (moment_id, telegram_id, reaction_type) VALUES ($1, $2, $3)`,
        [momentId, req.user.telegram_id, reactionType]
      );
      await query(
        `UPDATE moments SET likes_count = likes_count + 1 WHERE id = $1`,
        [momentId]
      );
      liked = true;
    }

    const countRes = await query('SELECT likes_count FROM moments WHERE id = $1', [momentId]);
    return res.json({
      ok: true,
      liked,
      likesCount: countRes.rows[0]?.likes_count ?? 0
    });
  } catch (err) {
    console.error(`[PUBLIC /moments/react] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'REACTION_FAILED', 'Gagal memperbarui reaksi.');
  }
});

/**
 * POST /api/public/reports — Melaporkan konten, talent, atau pelanggaran House Rules
 */
router.post('/reports', requireTermsAccepted, async (req, res) => {
  try {
    const targetType = ['user', 'talent', 'moment', 'contract', 'review'].includes(req.body.targetType)
      ? req.body.targetType
      : null;
    const targetId = String(req.body.targetId || '').trim().slice(0, 64);
    const reason = String(req.body.reason || '').trim().slice(0, 64);
    const details = String(req.body.details || '').trim().slice(0, 1000) || null;

    if (!targetType || !targetId || !reason) {
      return sendError(req, res, 400, 'INVALID_REPORT', 'Jenis target, ID target, dan alasan laporan wajib diisi.');
    }

    const inserted = await query(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, details)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, status, created_at`,
      [req.user.telegram_id, targetType, targetId, reason, details]
    );

    return res.json({
      ok: true,
      report: inserted.rows[0],
      message: 'Laporan Anda telah diterima dan akan ditinjau oleh tim moderasi.'
    });
  } catch (err) {
    console.error(`[PUBLIC /reports] [${req.requestId}]`, err.message);
    return sendError(req, res, 500, 'REPORT_FAILED', 'Gagal mengirim laporan.');
  }
});

module.exports = router;
