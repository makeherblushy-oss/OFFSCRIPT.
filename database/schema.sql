-- ============================================================
-- OFFSCRIPT. AGENCY — DATABASE SCHEMA (POSTGRESQL)
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  telegram_id BIGINT PRIMARY KEY,
  username VARCHAR(64),
  first_name VARCHAR(128) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'client', -- client | talent | admin | owner
  is_adult_verified BOOLEAN NOT NULL DEFAULT FALSE,
  terms_accepted_at TIMESTAMPTZ,
  muse_balance INTEGER NOT NULL DEFAULT 0 CHECK (muse_balance >= 0),
  last_daily_claim TIMESTAMPTZ,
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
  response_mode VARCHAR(24) NOT NULL DEFAULT 'casual', -- live | fast | casual | flexible | scheduled
  availability VARCHAR(24) NOT NULL DEFAULT 'available', -- available | reserved | in_session | rest | away | suspended | archived
  boundaries JSONB NOT NULL DEFAULT '{"nsfw": false, "call": false, "voice_note": false, "ooc_disclosure": false, "public_interaction": false}'::jsonb,
  photos TEXT[] NOT NULL DEFAULT '{}',
  rank VARCHAR(32) NOT NULL DEFAULT 'Rookie Cast', -- Rookie Cast | Resident Cast | Featured Cast | Signature Cast | Agency Icon
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_packages (
  id SERIAL PRIMARY KEY,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  description TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  price_muse INTEGER NOT NULL DEFAULT 50 CHECK (price_muse >= 0),
  price_stars INTEGER NOT NULL DEFAULT 0 CHECK (price_stars >= 0),
  is_adult_only BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contracts (
  id SERIAL PRIMARY KEY,
  contract_code VARCHAR(32) UNIQUE NOT NULL, -- Contoh: SESSION-000128
  client_id BIGINT NOT NULL REFERENCES users(telegram_id),
  talent_id INTEGER NOT NULL REFERENCES talents(id),
  package_id INTEGER NOT NULL REFERENCES service_packages(id),
  status VARCHAR(24) NOT NULL DEFAULT 'requested',
  -- Status: draft | requested | accepted | awaiting_payment | confirmed | scheduled | active | paused | completed | disputed | settled | cancelled | refunded
  currency VARCHAR(10) NOT NULL DEFAULT 'MUSE', -- MUSE | XTR
  price INTEGER NOT NULL CHECK (price >= 0),
  active_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
  boundaries_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_notes TEXT,
  public_interaction BOOLEAN NOT NULL DEFAULT FALSE,
  publication_consent BOOLEAN NOT NULL DEFAULT FALSE,
  client_accepted_at TIMESTAMPTZ,
  talent_accepted_at TIMESTAMPTZ,
  request_expires_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  remaining_seconds INTEGER,
  completed_at TIMESTAMPTZ,
  dispute_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL REFERENCES users(telegram_id),
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  tx_type VARCHAR(32) NOT NULL,
  -- welcome_bonus | daily_claim | promo_redeem | booking_hold | booking_refund | booking_settlement | gift_sent | admin_adjust
  reference_id VARCHAR(64),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gifts (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  category VARCHAR(24) NOT NULL DEFAULT 'classic', -- classic | prestige
  webm_url TEXT NOT NULL,
  price_muse INTEGER NOT NULL DEFAULT 50 CHECK (price_muse >= 0),
  price_stars INTEGER NOT NULL DEFAULT 0 CHECK (price_stars >= 0),
  is_fullscreen BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gift_transactions (
  id SERIAL PRIMARY KEY,
  gift_id INTEGER NOT NULL REFERENCES gifts(id),
  sender_id BIGINT NOT NULL REFERENCES users(telegram_id),
  talent_id INTEGER NOT NULL REFERENCES talents(id),
  contract_id INTEGER REFERENCES contracts(id),
  currency VARCHAR(10) NOT NULL DEFAULT 'MUSE',
  amount INTEGER NOT NULL,
  message VARCHAR(200),
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS moments (
  id SERIAL PRIMARY KEY,
  talent_id INTEGER NOT NULL REFERENCES talents(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  media_url TEXT,
  track_title VARCHAR(120),
  likes_count INTEGER NOT NULL DEFAULT 0,
  is_approved BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor_id BIGINT NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id VARCHAR(64),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_talents_availability ON talents(availability);
CREATE INDEX IF NOT EXISTS idx_talents_collection ON talents(collection);
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id);
CREATE INDEX IF NOT EXISTS idx_contracts_talent ON contracts(talent_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON wallet_ledger(telegram_id);
