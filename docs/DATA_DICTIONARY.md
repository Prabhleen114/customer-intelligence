# EkoRaa Growth Intelligence — Data Dictionary & Metric Definitions

Every metric shown in the admin dashboard obeys these canonical definitions so PostgreSQL, first-party events, PostHog, and GA4 remain auditable and reconcilable.

## 1. Time Zones
- **Storage**: All timestamps in PostgreSQL (`events.ts`, `sessions.started_at`, `orders.created_at`) are stored strictly in **UTC** (`TIMESTAMPTZ`).
- **Display & Daily Rollups**: Dashboard daily buckets and labels are rendered in **IST (`Asia/Kolkata`, UTC+05:30)**.
- **GA4 Alignment**: GA4 reports follow the GA4 Property Time Zone (`GA4_TIMEZONE`, recommended `Asia/Kolkata`). If the GA4 property timezone differs from IST, daily reconciliation calls out the timezone offset explicitly.

## 2. Revenue & Deduplication Rules
- **Verified Net Revenue**: Calculated solely from PostgreSQL backend `orders` where `status IN ('PAID', 'PROCESSING', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED')`, `is_synthetic = FALSE`, and customer is not in `INTERNAL_ADMIN_EMAILS`.
  - Formula: `SUM(order_total - COALESCE(gst_amount, 0) - COALESCE(refund_amount, 0))`
- **No Duplicate Purchases**: Purchases are deduplicated on `order_id` (`COUNT(DISTINCT order_id)`). Thank-you page refreshes or dual browser+server events never double count orders.
- **Gross Profit**: `Net Revenue - Supplier Payout / COGS` (or `Net Revenue * margin_pct / 100` where product margin is stored).
- **Daily Reconciliation Tolerance**: Compares per day: `(1) Backend DB Orders`, `(2) First-Party Purchase Events`, and `(3) GA4 Purchases`. Any gap > **5%** raises a reconciliation warning; **Event Coverage** = `Purchase Events / DB Orders`.

## 3. Session & Lost-Session Definitions
- **Visitor Key**: `customer_id` when known (joined via `identity_links` without mutating raw `events`), otherwise `anonymous_id`.
- **Session Rotation**: New `session_id` after 30 minutes idle or a new UTM campaign source.
- **Lost Session**: Reached `add_to_cart` or `begin_checkout` with no paid `purchase` within **24 hours** for that `visitor_key`.
- **Recovered Session**: A previously lost session where the same `visitor_key` completes a purchase within **7 days**.
- **Browse-Only Session**: Viewed products without reaching cart (classified separately: `no_result_search`, `out_of_stock_view`, or `quick_bounce` < 15s).
- **Synthetic & Internal Exclusion**: All live queries filter `is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE` unless the QA-only "Show test data" toggle is explicitly enabled.

## 4. Customer Type (B2B vs B2C)
- **B2B (Wholesale)**: Has a GSTIN / `account_id`, selected wholesale business type (`candle_maker`, `soap_maker`, `reseller`), or cart/order meets wholesale bulk tier thresholds.
- **B2C (Retail / Hobbyist)**: Standard retail buyer without GSTIN or wholesale account linkage.

## 5. Statistical & Experimentation Gates
- **Holdout Assignment**: Deterministic 10% holdout via hash of `visitor_key`. Holdout visitors receive zero automated/manual nudges.
- **Primary Experiment Metric**: Incremental gross margin (treated purchase rate minus holdout purchase rate, weighted by gross margin) over a fixed 7-day evaluation window.
- **Minimum Sample Gate**: Any comparison or ML model evaluation with `< 100` eligible visitors per group (or `< 200` labelled sessions for logistic regression) is explicitly labelled **"Too early — insufficient sample size"**.
- **No Auto-Deployment**: `experiments.auto_deploy` is constrained to `FALSE` at the database level; winning variants must be shipped deliberately by an engineer.
