const env = require('../config/env');
const { query } = require('../database/db');

const ACTIVE_RULES_VERSION = env.ACTIVE_RULES_VERSION || 'v1.0';

/**
 * Permission Matrix berdasarkan Blueprint Bagian 12.3
 */
const ROLE_PERMISSIONS = {
  owner: [
    'manage_cast',
    'manage_economy',
    'issue_refund',
    'handle_reports',
    'handle_disputes',
    'moderate_lounge',
    'manage_gifts',
    'manage_promos',
    'manage_editorial',
    'manage_staff',
    'view_audit_logs'
  ],
  manager: [
    'manage_cast',
    'issue_refund',
    'handle_reports',
    'handle_disputes',
    'moderate_lounge',
    'manage_editorial',
    'view_audit_logs'
  ],
  moderator: [
    'handle_reports',
    'moderate_lounge'
  ],
  talent: [],
  client: []
};

function sendAuthError(req, res, statusCode, code, message) {
  return res.status(statusCode).json({
    ok: false,
    error: { code, message },
    requestId: req.requestId
  });
}

/**
 * Memastikan pengguna memiliki salah satu peran yang diizinkan
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return sendAuthError(req, res, 401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
    }

    if (!allowedRoles.includes(req.user.role)) {
      return sendAuthError(
        req,
        res,
        403,
        'FORBIDDEN_ROLE',
        'Anda tidak memiliki wewenang untuk mengakses fitur ini.'
      );
    }

    return next();
  };
}

/**
 * Memastikan role pengguna memiliki permission spesifik sesuai matrix
 */
function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return sendAuthError(req, res, 401, 'UNAUTHORIZED', 'Autentikasi diperlukan.');
    }

    const perms = ROLE_PERMISSIONS[req.user.role] || [];
    if (!perms.includes(permission)) {
      return sendAuthError(
        req,
        res,
        403,
        'FORBIDDEN_PERMISSION',
        `Peran Anda (${req.user.role}) tidak memiliki izin: ${permission}.`
      );
    }

    return next();
  };
}

/**
 * Memastikan pengguna sudah menyetujui House Rules versi aktif
 */
function requireTermsAccepted(req, res, next) {
  if (!req.user || !req.user.terms_accepted_at) {
    return sendAuthError(
      req,
      res,
      403,
      'TERMS_NOT_ACCEPTED',
      'Harap setujui House Rules dan ketentuan agensi terlebih dahulu.'
    );
  }

  if (req.user.consent_version && req.user.consent_version !== ACTIVE_RULES_VERSION) {
    return sendAuthError(
      req,
      res,
      403,
      'CONSENT_UPDATE_REQUIRED',
      `House Rules telah diperbarui ke ${ACTIVE_RULES_VERSION}. Harap tinjau dan setujui ulang ketentuan terbaru.`
    );
  }

  return next();
}

/**
 * Memastikan kelayakan usia dewasa (18+) untuk layanan privat & gift
 */
function requireAdultVerified(req, res, next) {
  if (!req.user || !req.user.is_adult_verified) {
    return sendAuthError(
      req,
      res,
      403,
      'ADULT_VERIFICATION_REQUIRED',
      'Layanan privat dan Animated Gift hanya tersedia untuk anggota dewasa (18+) yang telah menyetujui deklarasi usia.'
    );
  }
  return next();
}

/**
 * Gabungan validasi eligibility penuh (House Rules aktif + 18+) untuk booking & gift
 */
function requireEligibleMember(req, res, next) {
  return requireTermsAccepted(req, res, () => {
    return requireAdultVerified(req, res, next);
  });
}

/**
 * Memuat profil talent milik user yang sedang login (khusus Talent Workspace)
 */
function attachTalentProfile(options = {}) {
  const { requireApproved = false } = options;

  return async (req, res, next) => {
    try {
      const result = await query(
        'SELECT * FROM talents WHERE telegram_id = $1',
        [req.user.telegram_id]
      );

      if (result.rowCount === 0) {
        return sendAuthError(
          req,
          res,
          404,
          'TALENT_PROFILE_NOT_FOUND',
          'Profil talent Anda belum terdaftar di katalog resmi.'
        );
      }

      const talent = result.rows[0];
      if (talent.availability === 'suspended' || talent.availability === 'archived') {
        return sendAuthError(
          req,
          res,
          403,
          'TALENT_PROFILE_INACTIVE',
          'Profil talent Anda sedang dinonaktifkan oleh manajemen agensi.'
        );
      }

      if (requireApproved && !talent.is_approved) {
        return sendAuthError(
          req,
          res,
          403,
          'TALENT_PENDING_APPROVAL',
          'Profil talent Anda masih menunggu persetujuan kurasi Owner.'
        );
      }

      req.talent = talent;
      return next();
    } catch (err) {
      console.error(`[RBAC TALENT ERROR] [${req.requestId}]`, err.message);
      return sendAuthError(
        req,
        res,
        500,
        'SERVER_ERROR',
        'Gagal memuat data workspace talent.'
      );
    }
  };
}

module.exports = {
  ACTIVE_RULES_VERSION,
  ROLE_PERMISSIONS,
  requireRole,
  requirePermission,
  requireTermsAccepted,
  requireAdultVerified,
  requireEligibleMember,
  attachTalentProfile
};
