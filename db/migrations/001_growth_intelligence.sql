-- =============================================================================
-- EkoRaa Growth Intelligence — PostgreSQL Schema Migration (001)
-- Covers all 10 End-to-End Plan tables + Growth Intelligence extensions
-- All timestamps stored in UTC (timestamptz); reporting layer formats to IST.
-- =============================================================================

-- 1. Raw first-party & server events (partitioned monthly by ts; PK includes ts)
CREATE TABLE IF NOT EXISTS events (
  event_id UUID NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  anonymous_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  customer_id TEXT,
  account_id TEXT,
  customer_type TEXT NOT NULL DEFAULT 'unknown' CHECK (customer_type IN ('b2b', 'b2c', 'unknown')),
  event_name TEXT NOT NULL,
  product_id TEXT,
  order_id TEXT,
  page_path TEXT,
  device TEXT DEFAULT 'unknown',
  utm JSONB DEFAULT '{}'::jsonb,
  props JSONB DEFAULT '{}'::jsonb,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
  event_version TEXT NOT NULL DEFAULT '1.0',
  PRIMARY KEY (event_id, ts)
) PARTITION BY RANGE (ts);

-- Default partition ensures inserts never fail before next monthly partition is created
CREATE TABLE IF NOT EXISTS events_default PARTITION OF events DEFAULT;

CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events (session_id, ts);
CREATE INDEX IF NOT EXISTS idx_events_name_ts ON events (event_name, ts);
CREATE INDEX IF NOT EXISTS idx_events_customer_ts ON events (customer_id, ts) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_order_id ON events (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_synthetic ON events (is_synthetic, is_bot, is_internal, ts);

-- 2. Identity stitching (never mutate raw events; join via identity_links)
CREATE TABLE IF NOT EXISTS identity_links (
  anonymous_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  account_id TEXT,
  phone_hash TEXT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (anonymous_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_identity_links_customer ON identity_links (customer_id);
CREATE INDEX IF NOT EXISTS idx_identity_links_account ON identity_links (account_id) WHERE account_id IS NOT NULL;

-- 3. Materialized sessions (built every 15 minutes from events)
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  visitor_key TEXT NOT NULL,
  customer_id TEXT,
  account_id TEXT,
  customer_type TEXT NOT NULL DEFAULT 'unknown',
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL DEFAULT 'direct',
  medium TEXT DEFAULT '',
  campaign TEXT DEFAULT '',
  device TEXT NOT NULL DEFAULT 'unknown',
  pages INT NOT NULL DEFAULT 0,
  event_count INT NOT NULL DEFAULT 0,
  max_stage TEXT NOT NULL DEFAULT 'view' CHECK (max_stage IN ('visit', 'view', 'cart', 'checkout', 'purchase')),
  cart_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  had_error BOOLEAN NOT NULL DEFAULT FALSE,
  is_lost BOOLEAN NOT NULL DEFAULT FALSE,
  is_recovered BOOLEAN NOT NULL DEFAULT FALSE,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  posthog_session_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_visitor ON sessions (visitor_key, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_lost ON sessions (is_lost, is_synthetic, ended_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_stage ON sessions (max_stage, customer_type, started_at DESC);

-- 4. Per-visitor 30-day rolling features (built hourly)
CREATE TABLE IF NOT EXISTS customer_features (
  visitor_key TEXT PRIMARY KEY,
  customer_type TEXT NOT NULL DEFAULT 'unknown',
  account_id TEXT,
  sessions_30d INT NOT NULL DEFAULT 0,
  product_views_30d INT NOT NULL DEFAULT 0,
  carts_30d INT NOT NULL DEFAULT 0,
  checkouts_30d INT NOT NULL DEFAULT 0,
  orders_total INT NOT NULL DEFAULT 0,
  last_order_at TIMESTAMPTZ,
  avg_order_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  lifetime_net_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
  coa_clicks_30d INT NOT NULL DEFAULT 0,
  whatsapp_clicks_30d INT NOT NULL DEFAULT 0,
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Per-product daily demand & gross margin (built hourly)
CREATE TABLE IF NOT EXISTS product_daily (
  day DATE NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price_inr NUMERIC(12, 2) NOT NULL DEFAULT 0,
  margin_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  stock_count INT NOT NULL DEFAULT 0,
  views INT NOT NULL DEFAULT 0,
  unique_viewers INT NOT NULL DEFAULT 0,
  carts INT NOT NULL DEFAULT 0,
  unique_carters INT NOT NULL DEFAULT 0,
  purchases INT NOT NULL DEFAULT 0,
  units_sold INT NOT NULL DEFAULT 0,
  net_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_profit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  searches INT NOT NULL DEFAULT 0,
  no_result_searches INT NOT NULL DEFAULT 0,
  oos_views INT NOT NULL DEFAULT 0,
  requests INT NOT NULL DEFAULT 0,
  whatsapp_clicks INT NOT NULL DEFAULT 0,
  is_new_launch BOOLEAN NOT NULL DEFAULT FALSE,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (day, product_id, is_synthetic)
);

CREATE INDEX IF NOT EXISTS idx_product_daily_day ON product_daily (day DESC, is_synthetic);

-- 6. One ranked diagnosis per lost session (built hourly, pure rules, versioned)
CREATE TABLE IF NOT EXISTS session_diagnosis (
  session_id TEXT PRIMARY KEY REFERENCES sessions(session_id) ON DELETE CASCADE,
  visitor_key TEXT NOT NULL,
  cart_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  cause TEXT NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low', 'unknown')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  secondary_causes JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_action TEXT NOT NULL DEFAULT '',
  rule_version TEXT NOT NULL,
  diagnosed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled BOOLEAN NOT NULL DEFAULT FALSE,
  handled_by TEXT,
  handled_at TIMESTAMPTZ,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_diagnosis_cause ON session_diagnosis (cause, is_synthetic, diagnosed_at DESC);

-- 7. Standing flags for repeat buyers
CREATE TABLE IF NOT EXISTS customer_flags (
  visitor_key TEXT NOT NULL,
  flag TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'medium',
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_action TEXT NOT NULL DEFAULT '',
  first_detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (visitor_key, flag)
);

-- 8. Recommended actions with automatic 10% deterministic holdout
CREATE TABLE IF NOT EXISTS actions (
  action_id BIGSERIAL PRIMARY KEY,
  visitor_key TEXT NOT NULL,
  session_id TEXT,
  cause TEXT NOT NULL,
  action_type TEXT NOT NULL,
  in_holdout BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'sent', 'skipped', 'done')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled_by TEXT,
  handled_at TIMESTAMPTZ,
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_actions_visitor_created ON actions (visitor_key, created_at DESC);

-- 9. Attributed outcomes (7-day window after action)
CREATE TABLE IF NOT EXISTS outcomes (
  action_id BIGINT PRIMARY KEY REFERENCES actions(action_id) ON DELETE CASCADE,
  purchased BOOLEAN NOT NULL DEFAULT FALSE,
  order_id TEXT,
  order_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_margin NUMERIC(14, 2) NOT NULL DEFAULT 0,
  window_end TIMESTAMPTZ NOT NULL
);

-- 10. Supplier reliability per product (refreshed daily)
CREATE TABLE IF NOT EXISTS supplier_health (
  seller_id TEXT NOT NULL,
  seller_name TEXT NOT NULL DEFAULT '',
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL DEFAULT '',
  avg_dispatch_days NUMERIC(6, 2),
  cancel_rate NUMERIC(6, 4),
  stockout_days_30d INT NOT NULL DEFAULT 0,
  listing_completeness INT NOT NULL DEFAULT 0,
  has_coa_upload BOOLEAN NOT NULL DEFAULT FALSE,
  has_photos BOOLEAN NOT NULL DEFAULT FALSE,
  is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  flag_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (seller_id, product_id)
);

-- 11. Editable search synonyms for demand normalization
CREATE TABLE IF NOT EXISTS search_synonyms (
  id TEXT PRIMARY KEY,
  raw_term TEXT NOT NULL UNIQUE,
  canonical_term TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Controlled A/B experiments & feature-flag tracking (manual rollout only)
CREATE TABLE IF NOT EXISTS experiments (
  experiment_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  feature_flag_key TEXT NOT NULL UNIQUE,
  target_segment TEXT NOT NULL DEFAULT 'all',
  primary_metric TEXT NOT NULL DEFAULT 'incremental_gross_margin',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'paused', 'concluded')),
  holdout_pct NUMERIC(5, 2) NOT NULL DEFAULT 10.0,
  auto_deploy BOOLEAN NOT NULL DEFAULT FALSE CHECK (auto_deploy = FALSE),
  control_visitors INT NOT NULL DEFAULT 0,
  control_conversions INT NOT NULL DEFAULT 0,
  control_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
  control_margin NUMERIC(14, 2) NOT NULL DEFAULT 0,
  variant_visitors INT NOT NULL DEFAULT 0,
  variant_conversions INT NOT NULL DEFAULT 0,
  variant_revenue NUMERIC(14, 2) NOT NULL DEFAULT 0,
  variant_margin NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Verified AI Diagnostic briefs (Gemini output anchored to input hash)
CREATE TABLE IF NOT EXISTS ai_diagnostics (
  diagnostic_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  input_snapshot_hash TEXT NOT NULL,
  problem_detected TEXT NOT NULL,
  supporting_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  affected_segment TEXT NOT NULL,
  contributing_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
  estimated_financial_impact TEXT NOT NULL,
  recommended_investigation TEXT NOT NULL,
  proposed_experiment JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence_assessment TEXT NOT NULL,
  model_used TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Single-admin credentials (first-run bootstrap or env-managed) & immutable audit log
CREATE TABLE IF NOT EXISTS admin_credentials (
  email TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  totp_secret TEXT NOT NULL DEFAULT '',
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  log_id BIGSERIAL PRIMARY KEY,
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details JSONB DEFAULT '{}'::jsonb,
  ip_truncated TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON admin_audit_logs (created_at DESC);

-- Helper: Add is_synthetic / source / dispatched_at / cancel_reason to existing orders table if present
-- (Run manually against your production ecommerce orders table after verifying column names)
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_synthetic BOOLEAN NOT NULL DEFAULT FALSE;
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_source TEXT NOT NULL DEFAULT 'website';
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ;
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_type TEXT NOT NULL DEFAULT 'b2c';
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(14, 2) DEFAULT 0;
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(14, 2) DEFAULT 0;
-- ALTER TABLE orders ADD COLUMN IF NOT EXISTS gross_margin NUMERIC(14, 2) DEFAULT 0;
