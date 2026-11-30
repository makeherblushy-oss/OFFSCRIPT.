-- ============================================================
-- OFFSCRIPT. AGENCY — DATABASE SCHEMA (POSTGRESQL v2.0)
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  telegram_id BIGINT PRIMARY KEY,
  member_number SERIAL UNIQUE,
  username VARCHAR(64),
  first_name VARCHAR(128) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'client', -- client | talent | moderator | manager | owner
  title VARCHAR(48) NOT NULL DEFAULT 'The Guest',
  is_adult_verified BOOLEAN NOT NULL DEFAULT FALSE,
  consent_version VARCHAR(24),
  terms_accepted_at TIMESTAMPTZ,
  muse_balance INTEGER NOT NULL DEFAULT 0 CHECK (muse_balance >= 0),
  reserved_balance INTEGER NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0),
  last_daily_claim TIMESTAMPTZ,
  last_daily_claim_date VARCHAR(10), -- Format: YYYY-MM-DD (Business Timezone)
  preferences JSONB NOT NULL DEFAULT '{"language": "id", "notifications": true, "motion": "auto", "haptic": true, "sound": false, "gift_autoplay": true}'::jsonb,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS talents (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT UNIQUE NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  stage_name VARCHAR(100) NOT NULL,
  tagline VARCHAR(180),
  collection VARCHAR(50) NOT NULL DEFAULT 'OFF SCRIPT', -- NEW WAVE | THE ICONS | WEST END | IT GIRLS | OFF SCRIPT
  bio TEXT,
  chat_preview JSONB NOT NULL DEFAULT '[]'::jsonb,
  vibe_tags TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{"Indonesian"}',
  typing_style VARCHAR(64) DEFAULT 'Casual & Expressive',
  active_hours VARCHAR(64) DEFAULT '19.00 - 23.00 WIB',
  timezone VARCHAR(48) NOT NULL DEFAULT 'Asia/Jakarta',
  response_mode VARCHAR(24) NOT NULL DEFAULT 'casual', -- live | fast | casual | flexible | scheduled
  availability VARCHAR(24) NOT NULL DEFAULT 'available', -- available | scheduled | in_session | busy | rest | away | suspended | archived
  max_concurrent_sessions INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent_sessions >= 1),
  vacation_mode BOOLEAN NOT NULL DEFAULT FALSE,
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  boundaries JSONB NOT NULL DEFAULT '{"nsfw": false, "call": false, "voice_note": false, "ooc_disclosure": false, "public_interaction": false}'::jsonb,
  photos TEXT[] NOT NULL DEFAULT '{}',
  rank VARCHAR(32) NOT NULL DEFAULT 'Rookie Cast',
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS talent_availability (
  id SERIAL PRIMARY KEY,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0 = Sunday
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_packages (
  id SERIAL PRIMARY KEY,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  description TEXT,
  deliverables TEXT[] NOT NULL DEFAULT '{}',
  exclusions TEXT[] NOT NULL DEFAULT '{}',
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
  price_muse INTEGER NOT NULL DEFAULT 50 CHECK (price_muse >= 0),
  price_stars INTEGER NOT NULL DEFAULT 0 CHECK (price_stars >= 0),
  is_adult_only BOOLEAN NOT NULL DEFAULT FALSE,
  is_approved BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contracts (
  id SERIAL PRIMARY KEY,
  contract_code VARCHAR(32) UNIQUE NOT NULL, -- Contoh: SESSION-000128
  client_id BIGINT NOT NULL REFERENCES users(telegram_id),
  talent_id INTEGER NOT NULL REFERENCES talents(id),
  package_id INTEGER NOT NULL REFERENCES service_packages(id),
  status VARCHAR(24) NOT NULL DEFAULT 'requested',
  -- Status: draft | requested | reschedule_proposed | confirmed | scheduled | active | completed | declined | expired | cancelled | disputed
  payment_status VARCHAR(24) NOT NULL DEFAULT 'unpaid',
  -- Payment: unpaid | held | settled | refunded | partial_settled
  extension_status VARCHAR(24) NOT NULL DEFAULT 'none',
  -- Extension: none | requested | approved | declined
  currency VARCHAR(10) NOT NULL DEFAULT 'MUSE',
  price INTEGER NOT NULL CHECK (price >= 0),
  package_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  boundaries_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  reschedule_payload JSONB,
  rules_version VARCHAR(24) NOT NULL DEFAULT 'v1.0',
  client_notes TEXT,
  public_interaction BOOLEAN NOT NULL DEFAULT FALSE,
  publication_consent BOOLEAN NOT NULL DEFAULT FALSE,
  client_accepted_at TIMESTAMPTZ,
  talent_accepted_at TIMESTAMPTZ,
  request_expires_at TIMESTAMPTZ,
  scheduled_start_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancel_reason TEXT,
  dispute_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contract_events (
  id SERIAL PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  actor_id BIGINT,
  event_type VARCHAR(40) NOT NULL,
  from_status VARCHAR(24),
  to_status VARCHAR(24),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id SERIAL PRIMARY KEY,
  tx_group_id VARCHAR(64),
  idempotency_key VARCHAR(128) UNIQUE,
  telegram_id BIGINT NOT NULL REFERENCES users(telegram_id),
  balance_type VARCHAR(16) NOT NULL DEFAULT 'available', -- available | reserved
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  tx_type VARCHAR(32) NOT NULL,
  -- welcome_bonus | daily_claim | promo_redeem | escrow_hold | escrow_release | booking_settlement | gift_sent | gift_received | admin_adjust
  reference_id VARCHAR(64),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gifts (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  category VARCHAR(24) NOT NULL DEFAULT 'classic', -- classic | prestige
  webm_url TEXT NOT NULL,
  poster_url TEXT,
  asset_version VARCHAR(24) NOT NULL DEFAULT 'v1',
  price_muse INTEGER NOT NULL DEFAULT 50 CHECK (price_muse >= 0),
  price_stars INTEGER NOT NULL DEFAULT 0 CHECK (price_stars >= 0),
  is_fullscreen BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gift_transactions (
  id SERIAL PRIMARY KEY,
  idempotency_key VARCHAR(128) UNIQUE,
  gift_id INTEGER NOT NULL REFERENCES gifts(id),
  sender_id BIGINT NOT NULL REFERENCES users(telegram_id),
  talent_id INTEGER NOT NULL REFERENCES talents(id),
  contract_id INTEGER REFERENCES contracts(id),
  currency VARCHAR(10) NOT NULL DEFAULT 'MUSE',
  amount INTEGER NOT NULL,
  message VARCHAR(200),
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  talent_cabinet_visible BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS moments (
  id SERIAL PRIMARY KEY,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  moment_type VARCHAR(24) NOT NULL DEFAULT 'post', -- post | note | quote | song | bulletin
  content TEXT NOT NULL,
  media_url TEXT,
  track_title VARCHAR(120),
  track_artist VARCHAR(120),
  track_url TEXT,
  likes_count INTEGER NOT NULL DEFAULT 0,
  comments_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_approved BOOLEAN NOT NULL DEFAULT TRUE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS moment_reactions (
  moment_id INTEGER NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  reaction_type VARCHAR(24) NOT NULL DEFAULT 'heart',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (moment_id, telegram_id)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  target_type VARCHAR(24) NOT NULL, -- talent | moment
  target_id INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (telegram_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS follows (
  follower_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, talent_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id SERIAL PRIMARY KEY,
  contract_id INTEGER UNIQUE NOT NULL REFERENCES contracts(id),
  client_id BIGINT NOT NULL REFERENCES users(telegram_id),
  talent_id INTEGER NOT NULL REFERENCES talents(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_codes (
  code VARCHAR(32) PRIMARY KEY,
  reward_muse INTEGER NOT NULL CHECK (reward_muse > 0),
  max_uses INTEGER NOT NULL DEFAULT 100,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
  code VARCHAR(32) NOT NULL REFERENCES promo_codes(code) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (code, telegram_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES users(telegram_id),
  target_type VARCHAR(24) NOT NULL, -- user | talent | moment | contract | review
  target_id VARCHAR(64) NOT NULL,
  reason VARCHAR(64) NOT NULL,
  details TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'open', -- open | reviewing | resolved | dismissed
  resolved_by BIGINT REFERENCES users(telegram_id),
  resolution_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS disputes (
  id SERIAL PRIMARY KEY,
  contract_id INTEGER UNIQUE NOT NULL REFERENCES contracts(id),
  opened_by BIGINT NOT NULL REFERENCES users(telegram_id),
  assigned_staff_id BIGINT REFERENCES users(telegram_id),
  reason VARCHAR(64) NOT NULL,
  evidence_notes TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'open', -- open | investigating | resolved
  outcome VARCHAR(32), -- full_refund | partial_refund | full_payout | dismissed
  resolution_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blocked_users (
  blocker_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor_id BIGINT NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id VARCHAR(64),
  reason TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_jobs (
  id SERIAL PRIMARY KEY,
  dedupe_key VARCHAR(128) UNIQUE,
  recipient_telegram_id BIGINT NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | processing | sent | failed | dead_letter
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feature_flags (
  key VARCHAR(64) PRIMARY KEY,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  audience VARCHAR(32) NOT NULL DEFAULT 'all', -- all | staff | talent | beta
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes untuk performa & worker lookup
CREATE INDEX IF NOT EXISTS idx_talents_availability ON talents(availability) WHERE is_approved = TRUE;
CREATE INDEX IF NOT EXISTS idx_talents_collection ON talents(collection);
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id);
CREATE INDEX IF NOT EXISTS idx_contracts_talent ON contracts(talent_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
CREATE INDEX IF NOT EXISTS idx_contracts_expiry ON contracts(request_expires_at) WHERE status IN ('requested', 'reschedule_proposed');
CREATE INDEX IF NOT EXISTS idx_ledger_user ON wallet_ledger(telegram_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_jobs_due ON notification_jobs(next_attempt_at) WHERE status IN ('pending', 'failed');
