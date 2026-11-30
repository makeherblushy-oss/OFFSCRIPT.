const { query } = require('../database/db');

/**
 * Memastikan pengguna memiliki salah satu peran yang diizinkan
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Autentikasi diperlukan.'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN_ROLE',
        message: 'Anda tidak memiliki wewenang untuk mengakses fitur ini.'
      });
    }

    return next();
  };
}

/**
 * Memastikan pengguna sudah menyetujui House Rules & Agency Terms
 */
function requireTermsAccepted(req, res, next) {
  if (!req.user || !req.user.terms_accepted_at) {
    return res.status(403).json({
      ok: false,
      error: 'TERMS_NOT_ACCEPTED',
      message: 'Harap setujui House Rules dan ketentuan agensi terlebih dahulu.'
    });
  }
  return next();
}

/**
 * Memastikan kelayakan usia dewasa (18+) untuk layanan privat/romantis
 */
function requireAdultVerified(req, res, next) {
  if (!req.user || !req.user.is_adult_verified) {
    return res.status(403).json({
      ok: false,
      error: 'ADULT_VERIFICATION_REQUIRED',
      message: 'Layanan privat hanya tersedia untuk anggota dewasa (18+) yang telah terverifikasi.'
    });
  }
  return next();
}

/**
 * Memuat profil talent milik user yang sedang login (khusus Talent Workspace)
 */
async function attachTalentProfile(req, res, next) {
  try {
    const result = await query(
      'SELECT * FROM talents WHERE telegram_id = $1',
      [req.user.telegram_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        ok: false,
        error: 'TALENT_PROFILE_NOT_FOUND',
        message: 'Profil talent Anda belum terdaftar di katalog resmi.'
      });
    }

    req.talent = result.rows[0];
    return next();
  } catch (err) {
    console.error('[RBAC TALENT ERROR]', err.message);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: 'Gagal memuat data workspace talent.'
    });
  }
}

module.exports = {
  requireRole,
  requireTermsAccepted,
  requireAdultVerified,
  attachTalentProfile
};
