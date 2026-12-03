# EkoRaa Growth Intelligence

Private conversion intelligence, revenue reconciliation, and behavioural diagnostics portal for **EkoRaa Bazaar** (`https://ekorabazaar.in`).

---

## Core Guarantees

- **Zero Fake / Demo Data**: No mock customers, seeded metrics, or silent fallback to sample numbers. Every view displays live data provenance (`Source · As of IST · Row count`) and explicit **Not connected**, **No data yet**, or **Source error** banners when a source is missing or unreachable.
- **Build-Time Guard**: `scripts/check-no-fake-data.mjs` runs automatically before `next build` and fails if any file in `app/`, `lib/`, or `components/` imports mock/faker/sample/seed modules or runs in production with demo flags enabled.
- **Single-Administrator Access**: Restricted to `techekora@gmail.com` (overrideable via `ADMIN_EMAIL`), authenticated with `scrypt` password hashing, server-verified HMAC-SHA256 Bearer tokens held strictly in React memory, and an immutable `admin_audit_logs` trail.
- **Manual Experimentation Only**: `experiments.auto_deploy = FALSE` is enforced at both database constraint and application levels.

---

## Dashboard Views

1. **Overview**: Verified net revenue & gross profit, 24h/7d cart value lost in ₹ (excluding WhatsApp & unknown), causes ranked by rupees lost, and 3-way daily reconciliation (Backend DB vs. First-Party Events vs. GA4, flagging drift > 5%).
2. **Conversion Funnel**: 5-stage funnel (`visit → view → cart → checkout → purchase`) segmented by device, traffic source, and B2B/B2C.
3. **Customer Behaviour**: Lost-session queue diagnosed across 9 ordered rules (`technical_failure → supply_problem → whatsapp_diverted → gst_block → shipping_shock → tier_confusion → trust_hesitation → price_concern → unknown`), audited contact masking, PostHog masked replay links, event timeline drawer, and on-demand Gemini WhatsApp draft/explanation.
4. **Product Intelligence**: 9 demand views from `product_daily` (most viewed, most carted, best sellers, leaky products, rising demand, top searches, unmet demand/no-result searches, out-of-stock revenue losses, ask on WhatsApp), editable `search_synonyms`, and `supplier_health` SLA flags.
5. **Checkout Diagnostics**: Payment method success/failure breakdown, gateway error codes, API 4xx/5xx latency by route, and GSTIN/shipping/coupon friction counters.
6. **Traffic Intelligence**: Live Google Analytics 4 Data API v1beta reports (30-minute server cache + quota tracking), acquisition source/medium/campaign, landing pages, first-party UTM quality, and daily reconciliation.
7. **B2B / B2C Analytics**: Side-by-side wholesale vs. retail funnel comparison, average & median cart value, tier/GST/WhatsApp friction, and Top-10 B2B account revenue concentration %.
8. **Retention**: RFM summary, monthly repeat cohorts, standing repeat-buyer flags (`reorder_due`, `high_value_at_risk` with 3-order high-confidence vs. 2-order low-confidence rule), and Kaplan-Meier survival curve (gated on ≥ 30 buyers).
9. **AI Recommendations & ML Workbench**: L2 Logistic Regression (80/20 holdout vs. majority baseline, gated on ≥ 200 sessions), XGBoost + SHAP 2,000-session readiness gate, rolling Z-score anomaly detection, and server-side Gemini 7-part diagnostic briefs with one-click Draft Experiment creation.
10. **Experiments**: 10% deterministic holdout attribution monitor (gated below 100 visitors/group) and manual A/B experiment registry.
11. **System Health & Audit**: Secret presence checklist (never exposes values), PostgreSQL/GA4/PostHog/Gemini diagnostics, one-click schema migration, scheduled pipeline runner, Task 8 9-rule synthetic verification suite (`is_synthetic = TRUE`), copyable first-party + masked PostHog storefront snippet, DPDP customer erasure tool, and audit log.

---

## Environment Configuration

Configure these server-side environment variables in **Settings > Secrets** (or `.env` for local development; see `.env.example`):

| Variable | Required For | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Primary PostgreSQL connection | Must be a **reachable hosted PostgreSQL URI** (e.g., Supabase, Neon, RDS, Cloud SQL) on port `5432`. Do **not** use `127.0.0.1` or `localhost` in cloud deployments. |
| `DATABASE_SSL` | Optional SSL override | Auto-enabled for `sslmode=`, Supabase, Neon, Render, RDS, and Aiven. Set `true` or `false` to override. |
| `ADMIN_EMAIL` | Single administrator email | Defaults to `techekora@gmail.com`. |
| `ADMIN_PASSCODE` | Optional env password | If unset, first-run UI lets `techekora@gmail.com` create a password stored hashed in `admin_credentials`. |
| `SESSION_SECRET` | Persistent Bearer tokens | Recommended ≥ 16-char random secret so sessions survive server restarts. |
| `GA4_PROPERTY_ID` | GA4 Data API v1beta | Numeric Property ID from GA4 Admin > Property Details (not the `G-` measurement ID). |
| `GA4_SERVICE_ACCOUNT_JSON` | GA4 Data API auth | JSON (or base64 JSON) of a Google service account granted **Viewer** access on the GA4 property. |
| `GA4_TIMEZONE` | GA4 reporting timezone | Defaults to `Asia/Kolkata`. |
| `POSTHOG_API_KEY` | PostHog REST API | Personal API Key with `events:read` and `session_recording:read`. |
| `POSTHOG_PROJECT_ID` | PostHog project ID | Numeric project ID. |
| `POSTHOG_HOST` | PostHog host | Defaults to `https://app.posthog.com`. |
| `GEMINI_API_KEY` | AI Diagnostic briefs | Server-side Gemini API key (`@google/genai`). |
| `CRON_SECRET` | Scheduled pipeline endpoint | Authorizes `POST /api/cron` & `POST /api/v1/cron/run` (`Bearer <CRON_SECRET>`). |
| `CI_SERVICE_API_KEY` | Service-to-service API auth | Required Bearer / `X-CI-Api-Key` token for Ekora Bazaar backend calls (supports `CI_SERVICE_API_KEYS` for zero-downtime key rotation). |
| `CI_WEBHOOK_SECRET` | Optional HMAC request signing | Verifies `X-Signature` + `X-Signature-Timestamp` on `/api/v1/*` calls (supports `CI_WEBHOOK_SECRETS` for rotation). |
| `CI_INGEST_PUBLIC_KEY` | Browser beacon key | Optional `X-CI-Ingest-Key` header for direct browser beacons from Ekora Bazaar. |
| `ALLOWED_ORIGIN` | CORS origin allowlist | Comma-separated storefront origins (defaults to `https://ekorabazaar.in,https://www.ekorabazaar.in,http://localhost:3000`). |
| `INTERNAL_ADMIN_EMAILS` | Internal traffic exclusion | Defaults to `techekora@gmail.com,prabhleen.kaur1306@gmail.com,aryann1217@gmail.com`. |

---

## Ekora Bazaar Integration Contract (`/api/v1/*`)

See [`docs/openapi-v1.yaml`](docs/openapi-v1.yaml) for the complete OpenAPI 3.1 contract:

- `GET /api/v1/health` (also `/api/health`) — unauthenticated liveness + database readiness check.
- `POST /api/v1/events/ingest` — idempotent telemetry ingestion from Ekora Bazaar's thin `ci-client` or CORS-authenticated browser beacons.
- `POST /api/v1/webhooks/orders` — idempotent order lifecycle webhooks (`order.paid`, `order.dispatched`, `order.delivered`, `order.cancelled`, `order.refunded`).
- `GET /api/v1/customers/:externalId/insights` — authenticated pull endpoint returning customer segment, active flags, and RFM metrics.
- `POST /api/v1/cron/run` — scheduled sessionizer & 9-rule diagnosis pipeline trigger.

Note: Direct shared PostgreSQL reads (`DATABASE_URL`) remain supported alongside the `/api/v1/*` network API.

### Docker & Independent Execution

```bash
docker build -t ekora-ci .
docker run -p 3100:3100 --env-file .env ekora-ci
```

Run contract tests independently of Ekora Bazaar:

```bash
npm run test:contract
```

---

## Database Setup & Migrations

1. Point `DATABASE_URL` to your PostgreSQL database.
2. Either run `db/migrations/001_growth_intelligence.sql` directly:
   ```bash
   psql "$DATABASE_URL" -f db/migrations/001_growth_intelligence.sql
   ```
   **Or** sign in to the dashboard and click **Initialize Analytics Tables** inside the error banner or **System Health & Audit**.

See [`docs/DATA_DICTIONARY.md`](docs/DATA_DICTIONARY.md) for metric definitions, sessionization rules, and table contracts.

---

## Local Development & Verification

```bash
npm install
npm run check:no-fake
npm run dev
```

Production build & lint:

```bash
npm run build
npm run lint
```

### Companion Python FastAPI ML Service (`ml-service/`)

Once ≥ 2,000 verified labelled sessions exist in PostgreSQL, run the optional XGBoost + SHAP service:

```bash
cd ml-service
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```
