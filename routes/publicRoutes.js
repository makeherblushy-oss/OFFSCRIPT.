const express = require('express');
const env = require('../config/env');
const { query } = require('../database/db');
const { requireTermsAccepted } = require('../middleware/rbac');

const router = express.Router();

/**
 * GET /api/public/me
 * Memuat profil user, status persetujuan aturan, status usia, dan profil talent (jika ada)
 */
router.get('/me', async (req, res) => {
  try {
    const talentRes = await query(
      'SELECT * FROM talents WHERE telegram_id = $1',
      [req.user.telegram_id]
    );

    return res.json({
      ok: true,
      config: {
        agencyName: env.AGENCY_NAME,
        currencyName: env.CURRENCY_NAME,
        currencySymbol: env.CURRENCY_SYMBOL
      },
      user: {
        telegramId: req.user.telegram_id,
        username: req.user.username,
        firstName: req.user.first_name,
        role: req.user.role,
        isAdultVerified: req.user.is_adult_verified,
        termsAccepted: Boolean(req.user.terms_accepted_at),
        museBalance: req.user.muse_balance,
        lastDailyClaim: req.user.last_daily_claim
      },
      talentProfile: talentRes.rows[0] || null
    });
  } catch (err) {
    console.error('[PUBLIC /me]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat profil sesi.' });
  }
});

/**
 * POST /api/public/consent
 * Menyimpan persetujuan House Rules dan deklarasi kelayakan usia (18+)
 */
router.post('/consent', async (req, res) => {
  try {
    const { acceptTerms, confirmAdult } = req.body;
    if (!acceptTerms) {
      return res.status(400).json({
        ok: false,
        message: 'Anda wajib menyetujui House Rules agensi untuk melanjutkan.'
      });
    }

    const updated = await query(
      `UPDATE users
       SET terms_accepted_at = COALESCE(terms_accepted_at, NOW()),
           is_adult_verified = CASE WHEN $1::boolean THEN TRUE ELSE is_adult_verified END,
           updated_at = NOW()
       WHERE telegram_id = $2
       RETURNING terms_accepted_at, is_adult_verified`,
      [Boolean(confirmAdult), req.user.telegram_id]
    );

    return res.json({
      ok: true,
      termsAccepted: Boolean(updated.rows[0].terms_accepted_at),
      isAdultVerified: updated.rows[0].is_adult_verified
    });
  } catch (err) {
    console.error('[PUBLIC /consent]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal menyimpan persetujuan.' });
  }
});

/**
 * GET /api/public/talents
 * Mengambil katalog talent terkurasi (tanpa mengekspos username Telegram asli)
 */
router.get('/talents', requireTermsAccepted, async (req, res) => {
  try {
    const { collection, availability } = req.query;
    const params = [];
    const conditions = [`t.availability NOT IN ('suspended', 'archived')`];

    if (collection && collection !== 'ALL') {
      params.push(collection);
      conditions.push(`t.collection = $${params.length}`);
    }

    if (availability && availability !== 'ALL') {
      params.push(availability);
      conditions.push(`t.availability = $${params.length}`);
    }

    const talentsRes = await query(
      `SELECT t.id, t.stage_name, t.tagline, t.collection, t.bio, t.chat_preview,
              t.vibe_tags, t.languages, t.typing_style, t.active_hours,
              t.response_mode, t.availability, t.boundaries, t.photos,
              t.rank, t.is_featured,
              COALESCE(ROUND(AVG(r.rating), 1), 0) AS avg_rating,
              COUNT(r.id)::int AS review_count
       FROM talents t
       LEFT JOIN reviews r ON r.talent_id = t.id AND r.is_visible = TRUE
       WHERE ${conditions.join(' AND ')}
       GROUP BY t.id
       ORDER BY t.is_featured DESC, t.id ASC`,
      params
    );

    const packagesRes = await query(
      `SELECT id, talent_id, name, description, duration_minutes, price_muse, price_stars, is_adult_only
       FROM service_packages
       WHERE is_active = TRUE
       ORDER BY price_muse ASC`
    );

    const packagesByTalent = {};
    for (const pkg of packagesRes.rows) {
      if (!req.user.is_adult_verified && pkg.is_adult_only) continue;
      if (!packagesByTalent[pkg.talent_id]) packagesByTalent[pkg.talent_id] = [];
      packagesByTalent[pkg.talent_id].push(pkg);
    }

    const catalog = talentsRes.rows.map((t) => ({
      ...t,
      packages: packagesByTalent[t.id] || []
    }));

    return res.json({ ok: true, talents: catalog });
  } catch (err) {
    console.error('[PUBLIC /talents]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat katalog talent.' });
  }
});

/**
 * POST /api/public/chemistry-finder
 * Mencocokkan preferensi vibe, bahasa, dan aktivitas tanpa skor persentase semu
 */
router.post('/chemistry-finder', requireTermsAccepted, async (req, res) => {
  try {
    const { vibes = [], language = '', availableOnly = true } = req.body;
    const normalizedVibes = Array.isArray(vibes)
      ? vibes.map((v) => String(v).toLowerCase().trim())
      : [];

    const conditions = [`availability NOT IN ('suspended', 'archived')`];
    if (availableOnly) {
      conditions.push(`availability = 'available'`);
    }

    const resTalents = await query(
      `SELECT id, stage_name, tagline, collection, vibe_tags, languages,
              typing_style, active_hours, response_mode, availability, photos, rank
       FROM talents
       WHERE ${conditions.join(' AND ')}`
    );

    const scored = resTalents.rows
      .map((t) => {
        const talentVibes = (t.vibe_tags || []).map((v) => v.toLowerCase());
        const matchedVibes = normalizedVibes.filter((v) => talentVibes.includes(v));
        const langMatch = language
          ? (t.languages || []).some((l) => l.toLowerCase().includes(language.toLowerCase()))
          : false;

        const reasons = [];
        if (matchedVibes.length > 0) reasons.push(`Cocok di vibe: ${matchedVibes.join(', ')}`);
        if (langMatch) reasons.push(`Mendukung bahasa ${language}`);
        if (t.availability === 'available') reasons.push('Sedang membuka slot sekarang');

        return {
          ...t,
          matchScore: matchedVibes.length * 2 + (langMatch ? 1 : 0),
          matchReasons: reasons.length > 0 ? reasons : ['Tersedia untuk eksplorasi karakter baru']
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 5);

    return res.json({ ok: true, recommendations: scored });
  } catch (err) {
    console.error('[PUBLIC /chemistry-finder]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memproses Chemistry Finder.' });
  }
});

/**
 * GET /api/public/moments
 * Mengambil feed Moments sosial dari para talent
 */
router.get('/moments', requireTermsAccepted, async (req, res) => {
  try {
    const momentsRes = await query(
      `SELECT m.id, m.content, m.media_url, m.track_title, m.likes_count, m.created_at,
              t.id AS talent_id, t.stage_name, t.collection, t.photos[1] AS avatar
       FROM moments m
       JOIN talents t ON t.id = m.talent_id
       WHERE m.is_approved = TRUE AND t.availability NOT IN ('suspended', 'archived')
       ORDER BY m.created_at DESC
       LIMIT 30`
    );

    return res.json({ ok: true, moments: momentsRes.rows });
  } catch (err) {
    console.error('[PUBLIC /moments]', err.message);
    return res.status(500).json({ ok: false, message: 'Gagal memuat Moments.' });
  }
});

module.exports = router;
