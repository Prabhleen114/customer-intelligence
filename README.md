# Ekora Customer Intelligence Service

Standalone analytics, conversion diagnostics, revenue reconciliation, and retention service for **Ekora Bazaar** (`https://ekorabazaar.in`), decoupled as an external REST/JSON + PostgreSQL microservice (`https://github.com/Prabhleen114/customer-intelligence`).

---

## 1. Architecture Overview

Ekora Bazaar delegates all behavioural telemetry, funnel diagnostics, customer segmentation, and experiment governance to this service over versioned `/api/v1/*` HTTPS endpoints (with Bearer + HMAC-SHA256 request signing). Both systems can point to the shared PostgreSQL instance for historical and ledger reporting while sharing **zero application code, runtime sessions, or deployment pipelines**.

```mermaid
flowchart LR
  subgraph Buyer["Buyer Browser"]
    StoreWeb["Ekora Bazaar Storefront<br/>(ekorabazaar.in)"]
  end

  subgraph EB["Ekora Bazaar Repository (Commerce)"]
    EBServer["EB Next.js Server & API"]
    EBClient["Fault-Tolerant Thin Client<br/>src/lib/ci-client.ts<br/>(1.5s/800ms timeout · 1 retry · Circuit Breaker)"]
  end

  subgraph CI["Customer Intelligence Repository (This Service)"]
    Auth["Service Auth & CORS<br/>lib/service-auth.ts<br/>(Bearer Rotation + HMAC-SHA256)"]
    V1API["Versioned Integration API<br/>/api/v1/{health,events/ingest,<br/>webhooks/orders,customers/*/insights,cron/run}"]
    Dash["Standalone Admin Portal<br/>Scrypt + TOTP MFA + Audit Log"]
    Engine["Core Pipelines & ML<br/>Sessionizer · 9-Rule Diagnosis ·<br/>RFM & Retention · Logistic Reg"]
    ML["FastAPI ML Service<br/>ml-service/main.py<br/>(XGBoost + SHAP)"]
  end

  PG[("PostgreSQL (Shared / Dedicated)<br/>events · sessions · identity_links ·<br/>customer_features · customer_flags ·<br/>product_daily · supplier_health · orders")]
  Ext["GA4 Data API · PostHog · Gemini"]

  StoreWeb -- "Checkout / Catalog (100% independent if CI down)" --> EBServer
  StoreWeb -. "Optional direct beacon (X-CI-Ingest-Key + CORS)" .-> V1API
  EBServer -. "Async non-blocking fire-and-forget" .-> EBClient
  EBClient -- "POST /api/v1/events/ingest & /webhooks/orders" --> Auth
  EBClient -. "Optional pull (GET /api/v1/customers/:id/insights)" .-> Auth
  Auth --> V1API
  V1API <--> Engine
  Dash <--> Engine
  Engine <--> PG
  ML <--> PG
  Engine --> Ext
```

### Decoupling & Reliability Guarantees

- **Zero Runtime Entanglement**: Ekora Bazaar keeps zero embedded CI pages, collectors, cron workflows, or analytics logic and degrades silently if CI is offline or unconfigured.
- **Zero Fake / Demo Data**: `scripts/check-no-fake-data.mjs` runs automatically before `next build` and fails if any mock/sample/faker import exists in `app/`, `lib/`, or `components/`. Every dashboard view shows explicit provenance (`Source · As of IST · Row count`) and honest **Not connected** / **No data yet** / **Source error** banners.
- **Separate Auth Boundary**: Admin UI uses `scrypt` password verification, optional RFC 6238 TOTP MFA (`admin_credentials`), HMAC-SHA256 session tokens stored only in memory, and `admin_audit_logs`. Machine-to-machine calls use rotated `CI_SERVICE_API_KEY` + HMAC signatures with a 300s replay window.
- **Safe Experiment Governance**: `experiments.auto_deploy = FALSE` is enforced in both schema constraints and API validation.

---

## 2. Repository Structure

```text
customer-intelligence/
├── app/
│   ├── layout.tsx                        # Standalone Next.js App Router root shell
│   ├── page.tsx                          # Standalone Intelligence Portal UI
│   └── api/
│       ├── health/route.ts               # Unauthenticated liveness/DB readiness alias
│       ├── collect/route.ts              # Legacy browser collector endpoint
│       ├── track-hesitation/route.ts     # Client hesitation event collector
│       ├── cron/route.ts                 # Scheduled job runner endpoint
│       ├── admin/                        # Authenticated dashboard APIs (scrypt + TOTP):
│       │   ├── auth/route.ts             #   Sign-in, TOTP setup/verify, session check
│       │   ├── analytics/route.ts        #   Funnel, behaviour, B2B/B2C, RFM, ML metrics
│       │   ├── customers/route.ts        #   Customer list, masked contacts, segment queues
│       │   ├── resolve/route.ts          #   Dismiss/resolve action & flag state transitions
│       │   ├── run-jobs/route.ts         #   Manual pipeline execution trigger
│       │   ├── intelligence-e2e/route.ts #   Task 8 synthetic 9-rule diagnosis suite
│       │   └── route.ts                  #   Action drafts, synonyms, DPDP erasure, migrations
│       └── v1/                           # Decoupled service contract for Ekora Bazaar:
│           ├── health/route.ts           #   GET  /api/v1/health
│           ├── events/ingest/route.ts    #   POST/OPTIONS /api/v1/events/ingest (idempotent)
│           ├── webhooks/orders/route.ts  #   POST /api/v1/webhooks/orders (order lifecycle)
│           ├── customers/[externalId]/insights/route.ts # GET /api/v1/customers/:id/insights
│           └── cron/run/route.ts         #   POST /api/v1/cron/run
├── components/
│   ├── AuthGate.tsx                      # Scrypt + TOTP login gate & setup flow
│   ├── CoreViews.tsx                     # Overview, Funnel, Behaviour, Product, Checkout views
│   ├── AdvancedViews.tsx                 # Traffic, B2B/B2C, Retention, ML, Experiments, System Health
│   └── ProvenanceBar.tsx                 # Source / IST timestamp / row-count verification strip
├── lib/
│   ├── auth.ts                           # Password hashing, TOTP verification, session tokens, audit log
│   ├── db.ts                             # PostgreSQL pool, TLS normalization, connectivity diagnostics
│   ├── service-auth.ts                   # Service API key rotation, HMAC-SHA256 verify, CORS builder
│   ├── diagnosis-engine.ts               # Deterministic 9-rule session drop-off classifier
│   ├── jobs.ts                           # Sessionizer, product/supplier rollups, RFM & flag builders
│   ├── ml-engine.ts                      # In-process L2 Logistic Regression, Z-score anomaly detector
│   ├── gemini-diagnostics.ts             # Server-side Gemini 7-part diagnostic & WhatsApp drafts
│   ├── tracker-snippet.ts                # Storefront snippet targeting /api/v1/events/ingest
│   ├── validation.ts                     # Zod request schemas & PII stripping guards
│   ├── types.ts                          # Shared domain interfaces across views and pipelines
│   └── data/
│       ├── index.ts                      # Live query & aggregation orchestrator (3-way reconcile)
│       ├── ga4.ts                        # GA4 Data API v1beta client (30m cache + quota tracking)
│       └── posthog.ts                    # PostHog REST events & masked session replay fetcher
├── db/
│   └── migrations/
│       └── 001_growth_intelligence.sql   # Analytics schema (events, sessions, customer_features, etc.)
├── docs/
│   ├── openapi-v1.yaml                   # OpenAPI 3.1 contract (single source of truth for /api/v1/*)
│   └── DATA_DICTIONARY.md                # Table contracts, attribution rules, KPI definitions
├── ml-service/
│   ├── main.py                           # Optional FastAPI XGBoost + SHAP readiness service
│   └── requirements.txt                  # Python ML runtime dependencies
├── scripts/
│   └── check-no-fake-data.mjs            # Build-time guard prohibiting mock/sample/faker data
├── tests/
│   └── v1-contract.test.mjs              # Contract tests (HMAC compatibility, OpenAPI, isolation)
├── .github/workflows/cron.yml            # Scheduled 15-min pipeline trigger targeting CI /api/v1/cron/run
├── Dockerfile                            # Production standalone Next.js container image (port 3100)
├── docker-compose.yml                    # Local PostgreSQL + Customer Intelligence + ML compose stack
└── package.json                          # Scripts: dev (port 3100), build, lint, check:no-fake, test:contract
```

---

## 3. Features & Capabilities

### Core Analytics & Dashboard Views

1. **Overview & 3-Way Revenue Reconciliation**: Verified net revenue & gross profit, 24h/7d cart value lost in INR (excluding WhatsApp and unknown noise), drop-off causes ranked by rupees lost, and 3-way daily reconciliation comparing Backend DB orders vs. First-Party Events vs. GA4 (flagging drift > 5%).
2. **Conversion Funnel**: 5-stage funnel (`visit -> view -> cart -> checkout -> purchase`) segmented by device (`mobile`/`desktop`/`tablet`), UTM traffic source, and buyer type (`b2b`/`b2c`).
3. **Customer Behaviour & 9-Rule Diagnosis Engine**: Deterministic, ordered session classifier (`technical_failure -> supply_problem -> whatsapp_diverted -> gst_block -> shipping_shock -> tier_confusion -> trust_hesitation -> price_concern -> unknown`), audited contact reveal masking, PostHog masked replay links, per-session event timelines, and on-demand Gemini recovery drafts.
4. **Product & Supplier Intelligence**: 9 demand views backed by `product_daily` (most viewed, most carted, best sellers, leaky products, rising demand, top searches, unmet/zero-result searches, out-of-stock revenue losses, ask on WhatsApp), editable `search_synonyms`, and `supplier_health` dispatch SLA tracking.
5. **Checkout Diagnostics**: Payment method success/failure rates, Razorpay/gateway error codes, API 4xx/5xx error tracking, and GSTIN/shipping/coupon friction counters.
6. **Traffic & Attribution Intelligence**: Live GA4 Data API v1beta integration with 30-minute caching & quota monitoring, landing page conversion breakdown, and first-party UTM quality checks.
7. **B2B / B2C Segmentation**: Wholesale vs. retail funnel comparison, average & median cart values, GST/bulk-tier hesitation signals, and Top-10 B2B revenue concentration.
8. **Retention & Standing Customer Flags**: RFM scoring, monthly repeat cohorts, Kaplan-Meier survival curves (gated on >= 30 buyers), and `customer_flags` (`reorder_due`, `high_value_at_risk` using 3-order high-confidence vs. 2-order low-confidence thresholds).
9. **AI Briefs & ML Workbench**: L2 Logistic Regression (80/20 holdout evaluation vs. majority baseline, gated on >= 200 sessions), optional FastAPI XGBoost + SHAP service (`ml-service/`, gated on >= 2,000 sessions), rolling Z-score anomaly detection, and structured Gemini briefs capable of drafting manual experiments.
10. **Experiments & Holdouts**: Deterministic 10% holdout attribution tracker (gated below 100 visitors/group) and manual-only A/B test registry.
11. **System Health, Privacy & Audit**: Secret presence diagnostics (values never exposed), one-click schema migration runner, synthetic Task 8 9-rule end-to-end verification (`is_synthetic = TRUE`), copyable browser telemetry snippet, DPDP customer erasure tool, and immutable audit log.

### Behavioural Ingestion & Hygiene Protections

- **Strict PII Stripping**: Ingestion (`POST /api/v1/events/ingest`) strips prohibited keys (`gstin`, `gst_number`, `phone`, `mobile`, `email`, `address`, `pan`, `card_number`) before writing JSONB `props`.
- **Idempotency**: Events deduplicate on `(event_id, ts)` (`ON CONFLICT DO NOTHING`) and order lifecycle webhooks derive deterministic UUIDs from `idempotency_key`.
- **Bot & Internal Exclusion**: Filters known crawler/headless user agents and flags internal team traffic (`INTERNAL_ADMIN_EMAILS`) out of revenue KPIs.

---

## 4. Integration Contract (`/api/v1/*`)

See [`docs/openapi-v1.yaml`](docs/openapi-v1.yaml) for full schemas and error envelopes.

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/v1/health` (alias `/api/health`) | None | Service liveness + PostgreSQL connectivity & table readiness check |
| `POST /api/v1/events/ingest` | Bearer + HMAC **or** `X-CI-Ingest-Key` + CORS Origin | Single or batched (`<= 100`) idempotent storefront/server event ingest |
| `OPTIONS /api/v1/events/ingest` | CORS Origin check | Preflight response for allowed storefront origins |
| `POST /api/v1/webhooks/orders` | Bearer + HMAC-SHA256 | Order lifecycle webhook (`order.paid`, `order.dispatched`, `order.delivered`, `order.cancelled`, `order.refunded`) |
| `GET /api/v1/customers/:externalId/insights` | Bearer (+ optional HMAC) | Pull buyer segment, active retention flags, and RFM metrics |
| `POST /api/v1/cron/run` | `Bearer <CRON_SECRET>` **or** Service Key | Executes sessionizer, 9-rule diagnosis, and daily rollups |

### Service Authentication Headers

Every server-to-server call from Ekora Bazaar (`src/lib/ci-client.ts`) signs requests as:
- `Authorization: Bearer <CI_SERVICE_API_KEY>` (or `X-CI-Api-Key`)
- `X-Signature-Timestamp: <unix_epoch_seconds>` (validated within `+/- 300s` replay window)
- `X-Signature: sha256=<HMAC_SHA256(CI_WEBHOOK_SECRET, "${timestamp}.${rawBody}")>`

Multi-key zero-downtime rotation is supported via comma-separated `CI_SERVICE_API_KEYS` and `CI_WEBHOOK_SECRETS` (all keys must be >= 16 characters).

---

## 5. Environment Configuration

Configure these server-side variables in `.env` or your hosting provider's Secrets Manager (see `.env.example`):

| Variable | Required For | Notes |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection | Reachable PostgreSQL URI (shared with Ekora Bazaar or dedicated CI DB). Do **not** use `localhost` in cloud deployments. |
| `DATABASE_SSL` | Optional SSL override | Auto-enabled for Supabase, Neon, Render, RDS, Aiven, or `sslmode=`. |
| `ADMIN_EMAIL` | Single administrator email | Defaults to `techekora@gmail.com`. |
| `ADMIN_PASSCODE` | Optional env password | If unset, first-run UI stores hashed password in `admin_credentials`. |
| `SESSION_SECRET` | Admin session tokens | Recommended >= 16-char random secret so sessions persist across restarts. |
| `CI_SERVICE_API_KEY` | Service-to-service API auth | Required Bearer / `X-CI-Api-Key` token (>= 16 chars; rotation via `CI_SERVICE_API_KEYS`). |
| `CI_WEBHOOK_SECRET` | HMAC-SHA256 request signing | Verifies `X-Signature` + `X-Signature-Timestamp` (>= 16 chars; rotation via `CI_WEBHOOK_SECRETS`). |
| `CI_INGEST_PUBLIC_KEY` | Browser beacon key | Optional `X-CI-Ingest-Key` for direct browser ingestion from allowed origins. |
| `ALLOWED_ORIGIN` | CORS origin allowlist | Comma-separated storefront origins (defaults to `https://ekorabazaar.in,https://www.ekorabazaar.in,http://localhost:3000`). |
| `CRON_SECRET` | Scheduled pipeline runs | Authorizes `POST /api/cron` and `POST /api/v1/cron/run`. |
| `GA4_PROPERTY_ID` | GA4 Data API v1beta | Numeric GA4 Property ID. |
| `GA4_SERVICE_ACCOUNT_JSON` | GA4 Data API auth | JSON or base64 JSON service account with **Viewer** role. |
| `GA4_TIMEZONE` | Reporting timezone | Defaults to `Asia/Kolkata`. |
| `POSTHOG_API_KEY` | PostHog REST API | Personal API Key (`events:read`, `session_recording:read`). |
| `POSTHOG_PROJECT_ID` | PostHog project ID | Numeric PostHog project ID. |
| `POSTHOG_HOST` | PostHog host | Defaults to `https://app.posthog.com`. |
| `GEMINI_API_KEY` | AI Diagnostic briefs | Server-side Gemini API key (`@google/genai`). |
| `INTERNAL_ADMIN_EMAILS` | Internal traffic exclusion | Defaults to `techekora@gmail.com,prabhleen.kaur1306@gmail.com,aryann1217@gmail.com`. |

---

## 6. Database Schema & Migrations

Core tables defined in `db/migrations/001_growth_intelligence.sql` (and documented in [`docs/DATA_DICTIONARY.md`](docs/DATA_DICTIONARY.md)):
`events`, `identity_links`, `sessions`, `session_diagnosis`, `customer_features`, `customer_flags`, `product_daily`, `supplier_health`, `experiments`, `experiment_assignments`, `actions`, `outcomes`, `search_synonyms`, `admin_credentials`, `admin_audit_logs`.

Apply the migration directly or click **Initialize Analytics Tables** in **System Health & Audit**:

```bash
psql "$DATABASE_URL" -f db/migrations/001_growth_intelligence.sql
```

---

## 7. Local Development, Docker & Verification

### Local Next.js Service (Port 3100)

```bash
npm install
npm run check:no-fake
npm run dev
```

Run verification suite (fake-data guard, OpenAPI/HMAC contract tests, ESLint, production build):

```bash
npm run check:no-fake
npm run test:contract
npm run lint
npm run build
```

### Docker / Compose Stack

```bash
# Single container
docker build -t ekora-ci .
docker run -p 3100:3100 --env-file .env ekora-ci

# Full local stack (Postgres + Customer Intelligence + FastAPI ML Service)
docker compose up --build
```

### Companion Python FastAPI ML Service (`ml-service/`)

Once >= 2,000 verified labelled sessions exist in PostgreSQL:

```bash
cd ml-service
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```
