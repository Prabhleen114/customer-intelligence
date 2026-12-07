-- Customer Intelligence Standalone Schema (Separate PostgreSQL Instance)

CREATE TABLE IF NOT EXISTS "ci_admin_users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT,
    "role" TEXT NOT NULL DEFAULT 'ADMIN',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_admin_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ci_admin_users_email_key" ON "ci_admin_users"("email");

CREATE TABLE IF NOT EXISTS "ci_webhook_deliveries" (
    "idempotency_key" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_webhook_deliveries_pkey" PRIMARY KEY ("idempotency_key")
);
CREATE INDEX IF NOT EXISTS "ci_webhook_deliveries_event_type_received_at_idx" ON "ci_webhook_deliveries"("event_type", "received_at");

CREATE TABLE IF NOT EXISTS "ci_customers" (
    "external_customer_id" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "name" TEXT,
    "business_name" TEXT,
    "city" TEXT,
    "state" TEXT,
    "role" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "last_occurred_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_customers_pkey" PRIMARY KEY ("external_customer_id")
);
CREATE INDEX IF NOT EXISTS "ci_customers_email_idx" ON "ci_customers"("email");
CREATE INDEX IF NOT EXISTS "ci_customers_phone_idx" ON "ci_customers"("phone");

CREATE TABLE IF NOT EXISTS "ci_orders" (
    "external_order_id" TEXT NOT NULL,
    "external_customer_id" TEXT,
    "external_seller_id" TEXT,
    "status" TEXT NOT NULL,
    "customer_type" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "total_inr" DECIMAL(12,2) NOT NULL,
    "gst_inr" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refund_inr" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "gross_margin_inr" DECIMAL(12,2),
    "order_source" TEXT DEFAULT 'website',
    "dispatched_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "last_occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_orders_pkey" PRIMARY KEY ("external_order_id")
);
CREATE INDEX IF NOT EXISTS "ci_orders_external_customer_id_created_at_idx" ON "ci_orders"("external_customer_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "ci_orders_status_created_at_idx" ON "ci_orders"("status", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "ci_order_items" (
    "id" BIGSERIAL NOT NULL,
    "external_order_id" TEXT NOT NULL,
    "external_product_id" TEXT NOT NULL,
    "external_seller_id" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_price_inr" DECIMAL(12,2) NOT NULL,
    CONSTRAINT "ci_order_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ci_order_items_external_order_id_fkey" FOREIGN KEY ("external_order_id") REFERENCES "ci_orders"("external_order_id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ci_order_items_external_order_id_idx" ON "ci_order_items"("external_order_id");
CREATE INDEX IF NOT EXISTS "ci_order_items_external_product_id_idx" ON "ci_order_items"("external_product_id");

CREATE TABLE IF NOT EXISTS "ci_catalog_items" (
    "external_product_id" TEXT NOT NULL,
    "external_seller_id" TEXT,
    "seller_name" TEXT,
    "title" TEXT,
    "category" TEXT,
    "price_inr" DECIMAL(12,2),
    "stock" INTEGER,
    "has_coa_doc" BOOLEAN NOT NULL DEFAULT false,
    "has_photos" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_occurred_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_catalog_items_pkey" PRIMARY KEY ("external_product_id")
);
CREATE INDEX IF NOT EXISTS "ci_catalog_items_external_seller_id_idx" ON "ci_catalog_items"("external_seller_id");

CREATE TABLE IF NOT EXISTS "ci_events" (
    "event_id" TEXT NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "anonymous_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "customer_id" TEXT,
    "account_id" TEXT,
    "customer_type" TEXT,
    "event_name" TEXT NOT NULL,
    "product_id" TEXT,
    "order_id" TEXT,
    "page_path" TEXT,
    "device" TEXT,
    "utm" JSONB,
    "props" JSONB,
    "consent_granted" BOOLEAN NOT NULL DEFAULT true,
    "is_bot" BOOLEAN NOT NULL DEFAULT false,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ci_events_pkey" PRIMARY KEY ("event_id")
);
CREATE INDEX IF NOT EXISTS "ci_events_session_id_ts_idx" ON "ci_events"("session_id", "ts");
CREATE INDEX IF NOT EXISTS "ci_events_event_name_ts_idx" ON "ci_events"("event_name", "ts");
CREATE INDEX IF NOT EXISTS "ci_events_anonymous_id_ts_idx" ON "ci_events"("anonymous_id", "ts");
CREATE INDEX IF NOT EXISTS "ci_events_customer_id_ts_idx" ON "ci_events"("customer_id", "ts");

CREATE TABLE IF NOT EXISTS "ci_identity_links" (
    "anonymous_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_identity_links_pkey" PRIMARY KEY ("anonymous_id", "customer_id")
);
CREATE INDEX IF NOT EXISTS "ci_identity_links_customer_id_idx" ON "ci_identity_links"("customer_id");

CREATE TABLE IF NOT EXISTS "ci_sessions" (
    "session_id" TEXT NOT NULL,
    "visitor_key" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3) NOT NULL,
    "source" TEXT,
    "device" TEXT,
    "pages" INTEGER NOT NULL DEFAULT 0,
    "max_stage" TEXT,
    "cart_value" DECIMAL(12,2),
    "had_error" BOOLEAN NOT NULL DEFAULT false,
    "is_lost" BOOLEAN NOT NULL DEFAULT false,
    "is_recovered" BOOLEAN,
    CONSTRAINT "ci_sessions_pkey" PRIMARY KEY ("session_id")
);
CREATE INDEX IF NOT EXISTS "ci_sessions_visitor_key_started_at_idx" ON "ci_sessions"("visitor_key", "started_at");
CREATE INDEX IF NOT EXISTS "ci_sessions_is_lost_started_at_idx" ON "ci_sessions"("is_lost", "started_at");

CREATE TABLE IF NOT EXISTS "ci_customer_features" (
    "visitor_key" TEXT NOT NULL,
    "sessions_30d" INTEGER NOT NULL DEFAULT 0,
    "product_views_30d" INTEGER NOT NULL DEFAULT 0,
    "carts_30d" INTEGER NOT NULL DEFAULT 0,
    "checkouts_30d" INTEGER NOT NULL DEFAULT 0,
    "orders_total" INTEGER NOT NULL DEFAULT 0,
    "last_order_at" TIMESTAMP(3),
    "avg_order_value" DECIMAL(12,2),
    "coa_clicks_30d" INTEGER NOT NULL DEFAULT 0,
    "whatsapp_clicks_30d" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_customer_features_pkey" PRIMARY KEY ("visitor_key")
);

CREATE TABLE IF NOT EXISTS "ci_product_daily" (
    "day" DATE NOT NULL,
    "product_id" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "carts" INTEGER NOT NULL DEFAULT 0,
    "purchases" INTEGER NOT NULL DEFAULT 0,
    "units_sold" INTEGER NOT NULL DEFAULT 0,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "no_result_searches" INTEGER NOT NULL DEFAULT 0,
    "oos_views" INTEGER NOT NULL DEFAULT 0,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "whatsapp_clicks" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ci_product_daily_pkey" PRIMARY KEY ("day", "product_id")
);
CREATE INDEX IF NOT EXISTS "ci_product_daily_product_id_day_idx" ON "ci_product_daily"("product_id", "day");

CREATE TABLE IF NOT EXISTS "ci_session_diagnosis" (
    "session_id" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "rule_version" TEXT NOT NULL,
    "diagnosed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "handled_at" TIMESTAMP(3),
    "handled_by" TEXT,
    CONSTRAINT "ci_session_diagnosis_pkey" PRIMARY KEY ("session_id"),
    CONSTRAINT "ci_session_diagnosis_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "ci_sessions"("session_id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ci_session_diagnosis_cause_diagnosed_at_idx" ON "ci_session_diagnosis"("cause", "diagnosed_at");
CREATE INDEX IF NOT EXISTS "ci_session_diagnosis_handled_diagnosed_at_idx" ON "ci_session_diagnosis"("handled", "diagnosed_at");

CREATE TABLE IF NOT EXISTS "ci_actions" (
    "action_id" BIGSERIAL NOT NULL,
    "visitor_key" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "action_type" TEXT NOT NULL,
    "in_holdout" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'suggested',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled_by" TEXT,
    "handled_at" TIMESTAMP(3),
    CONSTRAINT "ci_actions_pkey" PRIMARY KEY ("action_id")
);
CREATE INDEX IF NOT EXISTS "ci_actions_visitor_key_created_at_idx" ON "ci_actions"("visitor_key", "created_at");
CREATE INDEX IF NOT EXISTS "ci_actions_status_created_at_idx" ON "ci_actions"("status", "created_at");

CREATE TABLE IF NOT EXISTS "ci_outcomes" (
    "action_id" BIGINT NOT NULL,
    "purchased" BOOLEAN NOT NULL DEFAULT false,
    "order_value" DECIMAL(12,2),
    "gross_margin" DECIMAL(12,2),
    "window_end" TIMESTAMP(3),
    CONSTRAINT "ci_outcomes_pkey" PRIMARY KEY ("action_id"),
    CONSTRAINT "ci_outcomes_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "ci_actions"("action_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ci_supplier_health" (
    "seller_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "avg_dispatch_days" DECIMAL(6,2) NOT NULL,
    "cancel_rate" DECIMAL(6,4) NOT NULL,
    "stockout_days_30d" INTEGER NOT NULL,
    "is_flagged" BOOLEAN NOT NULL DEFAULT false,
    "has_coa_doc" BOOLEAN NOT NULL DEFAULT false,
    "listing_score" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ci_supplier_health_pkey" PRIMARY KEY ("seller_id", "product_id")
);
CREATE INDEX IF NOT EXISTS "ci_supplier_health_is_flagged_idx" ON "ci_supplier_health"("is_flagged");

CREATE TABLE IF NOT EXISTS "ci_customer_flags" (
    "customer_id" TEXT NOT NULL,
    "flag" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "first_detected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ci_customer_flags_pkey" PRIMARY KEY ("customer_id", "flag")
);
CREATE INDEX IF NOT EXISTS "ci_customer_flags_flag_resolved_idx" ON "ci_customer_flags"("flag", "resolved");
