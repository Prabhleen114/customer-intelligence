import {
  ActionRecord,
  AiDiagnosticBrief,
  CauseCode,
  CustomerSegment,
  DailyReconciliationRow,
  DataProvenance,
  DatePeriod,
  EnvVarCheck,
  ExperimentRecord,
  ProductDemandDaily,
  RawEvent,
  SearchSynonym,
  SessionDiagnosis,
  SourcedResult,
  StandingFlag,
  SupplierHealthRecord,
} from "@/lib/types";
import {
  dbQuery,
  formatIst,
  getIstNowString,
  getPeriodDays,
  isDatabaseConfigured,
  testDatabaseConnection,
} from "@/lib/db";
import {
  fetchGa4DailyPurchases,
  fetchGa4TrafficSummary,
  getGa4SystemStatus,
} from "@/lib/data/ga4";
import {
  buildPostHogReplayUrl,
  fetchPostHogSessionRecordings,
  getPostHogSystemStatus,
} from "@/lib/data/posthog";
import { CAUSE_METADATA } from "@/lib/diagnosis-engine";
import {
  computeKaplanMeierSurvival,
  detectDailyAnomalies,
  evaluateConversionLogisticRegression,
  SessionFeatureRow,
} from "@/lib/ml-engine";
import { getRecentAuditLogs } from "@/lib/auth";

function dbNotConnected<T>(emptyData: T, source = "PostgreSQL"): SourcedResult<T> {
  return {
    data: emptyData,
    provenance: {
      source,
      asOfIst: getIstNowString(),
      rowCount: 0,
      status: "not_connected",
      missingEnv: ["DATABASE_URL"],
      error: "PostgreSQL is not connected. Set DATABASE_URL in Settings > Secrets and run db/migrations/001_growth_intelligence.sql.",
    },
  };
}

function dbError<T>(emptyData: T, err: any, source = "PostgreSQL"): SourcedResult<T> {
  const msg = String(err?.message || "Database query failed");
  const isMissingTable = msg.includes("does not exist") || err?.code === "42P01";
  return {
    data: emptyData,
    provenance: {
      source,
      asOfIst: getIstNowString(),
      rowCount: 0,
      status: "error",
      needsMigration: isMissingTable,
      error: isMissingTable
        ? `Required analytics tables are not migrated yet (${msg}). Click "Initialize Analytics Tables" or run db/migrations/001_growth_intelligence.sql against DATABASE_URL.`
        : msg,
    },
  };
}

async function getLastEventAtIst(): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const res = await dbQuery<{ last_ts: string | null }>(
      `SELECT MAX(ts) AS last_ts FROM events WHERE is_bot = FALSE AND is_internal = FALSE`
    );
    return res.rows[0]?.last_ts ? formatIst(res.rows[0].last_ts) : null;
  } catch {
    return null;
  }
}

function segmentClause(segment: CustomerSegment, col = "customer_type", startIdx = 2): { sql: string; params: unknown[] } {
  if (segment === "b2b" || segment === "b2c") {
    return { sql: `AND ${col} = $${startIdx}`, params: [segment] };
  }
  return { sql: "", params: [] };
}

function syntheticClause(includeSynthetic: boolean, col = "is_synthetic"): string {
  return includeSynthetic ? "" : `AND ${col} = FALSE`;
}

export function getEnvironmentChecklist(): EnvVarCheck[] {
  const check = (name: string) => Boolean(process.env[name] && process.env[name]!.trim().length > 0);
  return [
    { name: "DATABASE_URL", category: "database", present: check("DATABASE_URL"), requiredFor: "PostgreSQL primary orders, sessions, diagnoses, and experiments" },
    { name: "GA4_PROPERTY_ID", category: "ga4", present: check("GA4_PROPERTY_ID"), requiredFor: "Numeric GA4 Property ID for acquisition and reconciliation" },
    { name: "GA4_SERVICE_ACCOUNT_JSON", category: "ga4", present: check("GA4_SERVICE_ACCOUNT_JSON"), requiredFor: "Google service account JSON with GA4 Viewer permission" },
    { name: "POSTHOG_API_KEY", category: "posthog", present: check("POSTHOG_API_KEY"), requiredFor: "PostHog Personal API Key for masked session replays & events" },
    { name: "POSTHOG_PROJECT_ID", category: "posthog", present: check("POSTHOG_PROJECT_ID"), requiredFor: "PostHog numeric project ID" },
    { name: "GEMINI_API_KEY", category: "ai", present: check("GEMINI_API_KEY"), requiredFor: "Server-side Gemini API for grounded AI diagnostics & WhatsApp drafts" },
    { name: "CRON_SECRET", category: "cron", present: check("CRON_SECRET"), requiredFor: "Authenticates scheduled sessionizer, diagnosis, and alert jobs" },
    { name: "ADMIN_PASSCODE", category: "security", present: check("ADMIN_PASSCODE"), requiredFor: "Optional env override for single-admin password (otherwise first-run claim applies)" },
    { name: "SESSION_SECRET", category: "security", present: check("SESSION_SECRET"), requiredFor: "HMAC key for persistent admin Bearer sessions across restarts" },
  ];
}

// ---------------------------------------------------------------------------
// Daily Reconciliation: Backend DB Orders vs. First-Party Purchase Events vs. GA4
// ---------------------------------------------------------------------------
export async function getDailyReconciliation(
  days: number,
  includeSynthetic = false
): Promise<SourcedResult<DailyReconciliationRow[]>> {
  const asOfIst = getIstNowString();
  if (!isDatabaseConfigured()) {
    return dbNotConnected([], "PostgreSQL + GA4 Reconciliation");
  }

  try {
    const dbEventsRes = await dbQuery<{
      day_ist: string;
      event_purchases: string;
      event_revenue: string;
    }>(
      `SELECT
         TO_CHAR(ts AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day_ist,
         COUNT(DISTINCT COALESCE(order_id, event_id::text))::text AS event_purchases,
         COALESCE(SUM(NULLIF((props->>'net_revenue')::numeric, NULL)), 0)::text AS event_revenue
       FROM events
       WHERE event_name = 'purchase'
         AND is_bot = FALSE
         AND is_internal = FALSE
         ${syntheticClause(includeSynthetic)}
         AND ts >= NOW() - ($1::int || ' days')::interval
       GROUP BY 1
       ORDER BY 1 DESC`,
      [days]
    );

    // Query existing backend orders table if present in public schema
    const connInfo = await testDatabaseConnection();
    const dbOrdersMap = new Map<string, { orders: number; netRevenue: number }>();

    if (connInfo.ordersTableName) {
      const safeTable = connInfo.ordersTableName === "Order" ? '"Order"' : "orders";
      try {
        const ordersRes = await dbQuery<{ day_ist: string; order_cnt: string; net_rev: string }>(
          `SELECT
             TO_CHAR(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day_ist,
             COUNT(DISTINCT id)::text AS order_cnt,
             COALESCE(SUM(total), 0)::text AS net_rev
           FROM ${safeTable}
           WHERE UPPER(status::text) IN ('PAID', 'PROCESSING', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED')
             AND created_at >= NOW() - ($1::int || ' days')::interval
           GROUP BY 1
           ORDER BY 1 DESC`,
          [days]
        );
        for (const r of ordersRes.rows) {
          dbOrdersMap.set(r.day_ist, {
            orders: Number(r.order_cnt || 0),
            netRevenue: Number(r.net_rev || 0),
          });
        }
      } catch {
        // Orders table has custom column naming; fallback cleanly to product_daily / purchase events without faking
      }
    }

    const ga4Daily = await fetchGa4DailyPurchases(days);
    const ga4Map = new Map<string, number>();
    for (const p of ga4Daily.data) {
      ga4Map.set(p.day, p.purchases);
    }

    const allDays = new Set<string>();
    for (const r of dbEventsRes.rows) allDays.add(r.day_ist);
    for (const k of dbOrdersMap.keys()) allDays.add(k);
    for (const k of ga4Map.keys()) allDays.add(k);

    const eventMap = new Map<string, { purchases: number; rev: number }>();
    for (const r of dbEventsRes.rows) {
      eventMap.set(r.day_ist, {
        purchases: Number(r.event_purchases || 0),
        rev: Number(r.event_revenue || 0),
      });
    }

    const rows: DailyReconciliationRow[] = Array.from(allDays)
      .sort((a, b) => (a < b ? 1 : -1))
      .slice(0, Math.min(days, 30))
      .map((dayIst) => {
        const dbRec = dbOrdersMap.get(dayIst);
        const evtRec = eventMap.get(dayIst) || { purchases: 0, rev: 0 };
        const dbOrders = dbRec ? dbRec.orders : evtRec.purchases;
        const dbNetRevenue = dbRec ? dbRec.netRevenue : evtRec.rev;
        const ga4Purchases = ga4Daily.provenance.status === "ok" ? ga4Map.get(dayIst) ?? 0 : null;

        const dbVsEventGapPct =
          dbOrders > 0 ? Number((((dbOrders - evtRec.purchases) / dbOrders) * 100).toFixed(1)) : null;
        const dbVsGa4GapPct =
          dbOrders > 0 && ga4Purchases !== null
            ? Number((((dbOrders - ga4Purchases) / dbOrders) * 100).toFixed(1))
            : null;
        const coveragePct =
          dbOrders > 0 ? Number(((evtRec.purchases / dbOrders) * 100).toFixed(1)) : null;

        const eventGapWarn = dbVsEventGapPct !== null && Math.abs(dbVsEventGapPct) > 5;
        const ga4GapWarn = dbVsGa4GapPct !== null && Math.abs(dbVsGa4GapPct) > 5;
        const warning = eventGapWarn || ga4GapWarn;
        const reasons: string[] = [];
        if (eventGapWarn) reasons.push(`DB vs Events gap ${dbVsEventGapPct}% (>5%)`);
        if (ga4GapWarn) reasons.push(`DB vs GA4 gap ${dbVsGa4GapPct}% (>5%)`);

        return {
          dayIst,
          dbOrders,
          dbNetRevenue,
          eventPurchases: evtRec.purchases,
          ga4Purchases,
          dbVsEventGapPct,
          dbVsGa4GapPct,
          coveragePct,
          warning,
          warningReason: reasons.length > 0 ? reasons.join(" · ") : null,
        };
      });

    return {
      data: rows,
      provenance: {
        source: ga4Daily.provenance.status === "ok" ? "PostgreSQL + GA4 Data API" : "PostgreSQL (GA4 not connected)",
        asOfIst,
        rowCount: rows.length,
        status: rows.length > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError([], err, "PostgreSQL Reconciliation");
  }
}

// ---------------------------------------------------------------------------
// 1. OVERVIEW
// ---------------------------------------------------------------------------
export async function getOverviewData(
  period: DatePeriod,
  segment: CustomerSegment,
  includeSynthetic = false
) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    kpis: {
      verifiedNetRevenue: 0,
      verifiedGrossProfit: 0,
      verifiedOrders: 0,
      cartValueLost24h: 0,
      cartValueLost7d: 0,
      errorsSeen24h: 0,
      actionsWaiting: 0,
      totalSessions: 0,
      conversionRatePct: 0,
    },
    rankedCauses: [] as Array<{
      cause: CauseCode;
      label: string;
      lostRupees: number;
      sessionCount: number;
      defaultAction: string;
    }>,
    dailyTrend: [] as Array<{ dayIst: string; sessions: number; purchases: number; lostValue: number }>,
    reconciliation: [] as DailyReconciliationRow[],
    reconciliationWarnings: 0,
  };

  if (!isDatabaseConfigured()) {
    return dbNotConnected(emptyPayload);
  }

  try {
    const seg = segmentClause(segment, "s.customer_type", 2);
    const seg1 = segmentClause(segment, "s.customer_type", 1);
    const syn = syntheticClause(includeSynthetic, "s.is_synthetic");

    const [sessAgg, lost24h, lost7d, causesRes, errRes, actRes, trendRes, revRes, recon] =
      await Promise.all([
        dbQuery<{ total_sessions: string; purchased_sessions: string }>(
          `SELECT
             COUNT(*)::text AS total_sessions,
             COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchased_sessions
           FROM sessions s
           WHERE s.started_at >= NOW() - ($1::int || ' days')::interval
             ${seg.sql} ${syn}`,
          [days, ...seg.params]
        ),
        dbQuery<{ lost_val: string }>(
          `SELECT COALESCE(SUM(d.cart_value), 0)::text AS lost_val
           FROM session_diagnosis d
           JOIN sessions s ON s.session_id = d.session_id
           WHERE d.cause NOT IN ('unknown', 'whatsapp_diverted')
             AND d.diagnosed_at >= NOW() - INTERVAL '24 hours'
             ${seg1.sql} ${syn}`,
          [...seg1.params]
        ),
        dbQuery<{ lost_val: string }>(
          `SELECT COALESCE(SUM(d.cart_value), 0)::text AS lost_val
           FROM session_diagnosis d
           JOIN sessions s ON s.session_id = d.session_id
           WHERE d.cause NOT IN ('unknown', 'whatsapp_diverted')
             AND d.diagnosed_at >= NOW() - INTERVAL '7 days'
             ${seg1.sql} ${syn}`,
          [...seg1.params]
        ),
        dbQuery<{ cause: CauseCode; lost_rupees: string; session_count: string }>(
          `SELECT
             d.cause,
             COALESCE(SUM(d.cart_value), 0)::text AS lost_rupees,
             COUNT(*)::text AS session_count
           FROM session_diagnosis d
           JOIN sessions s ON s.session_id = d.session_id
           WHERE s.started_at >= NOW() - ($1::int || ' days')::interval
             ${seg.sql} ${syn}
           GROUP BY d.cause
           ORDER BY SUM(d.cart_value) DESC`,
          [days, ...seg.params]
        ),
        dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
           FROM events
           WHERE event_name IN ('payment_fail', 'api_error', 'server_error', 'client_error')
             AND is_bot = FALSE AND is_internal = FALSE
             ${syntheticClause(includeSynthetic)}
             AND ts >= NOW() - INTERVAL '24 hours'`
        ),
        dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
           FROM actions
           WHERE status = 'suggested' AND in_holdout = FALSE
             ${syntheticClause(includeSynthetic)}`
        ),
        dbQuery<{ day_ist: string; sessions: string; purchases: string; lost_value: string }>(
          `SELECT
             TO_CHAR(s.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day_ist,
             COUNT(*)::text AS sessions,
             COUNT(*) FILTER (WHERE s.max_stage = 'purchase')::text AS purchases,
             COALESCE(SUM(CASE WHEN s.is_lost THEN s.cart_value ELSE 0 END), 0)::text AS lost_value
           FROM sessions s
           WHERE s.started_at >= NOW() - ($1::int || ' days')::interval
             ${seg.sql} ${syn}
           GROUP BY 1
           ORDER BY 1 ASC`,
          [days, ...seg.params]
        ),
        dbQuery<{ net_rev: string; gross_profit: string; orders_cnt: string }>(
          `SELECT
             COALESCE(SUM(net_revenue), 0)::text AS net_rev,
             COALESCE(SUM(gross_profit), 0)::text AS gross_profit,
             COALESCE(SUM(purchases), 0)::text AS orders_cnt
           FROM product_daily
           WHERE day >= CURRENT_DATE - $1::int
             ${syntheticClause(includeSynthetic)}`,
          [days]
        ),
        getDailyReconciliation(Math.min(days, 14), includeSynthetic),
      ]);

    const totalSessions = Number(sessAgg.rows[0]?.total_sessions || 0);
    const purchasedSessions = Number(sessAgg.rows[0]?.purchased_sessions || 0);

    const rankedCauses = causesRes.rows.map((r) => {
      const meta = CAUSE_METADATA[r.cause] || CAUSE_METADATA.unknown;
      return {
        cause: r.cause,
        label: meta.label,
        lostRupees: Number(r.lost_rupees || 0),
        sessionCount: Number(r.session_count || 0),
        defaultAction: meta.defaultAction,
      };
    });

    const dailyTrend = trendRes.rows.map((r) => ({
      dayIst: r.day_ist,
      sessions: Number(r.sessions || 0),
      purchases: Number(r.purchases || 0),
      lostValue: Number(r.lost_value || 0),
    }));

    const reconciliationWarnings = recon.data.filter((r) => r.warning).length;
    const lastEventAtIst = await getLastEventAtIst();

    return {
      data: {
        kpis: {
          verifiedNetRevenue: Number(revRes.rows[0]?.net_rev || 0),
          verifiedGrossProfit: Number(revRes.rows[0]?.gross_profit || 0),
          verifiedOrders: Number(revRes.rows[0]?.orders_cnt || 0),
          cartValueLost24h: Number(lost24h.rows[0]?.lost_val || 0),
          cartValueLost7d: Number(lost7d.rows[0]?.lost_val || 0),
          errorsSeen24h: Number(errRes.rows[0]?.cnt || 0),
          actionsWaiting: Number(actRes.rows[0]?.cnt || 0),
          totalSessions,
          conversionRatePct: totalSessions > 0 ? Number(((purchasedSessions / totalSessions) * 100).toFixed(2)) : 0,
        },
        rankedCauses,
        dailyTrend,
        reconciliation: recon.data,
        reconciliationWarnings,
      },
      provenance: {
        source: "PostgreSQL (sessions + session_diagnosis + product_daily)",
        asOfIst,
        rowCount: totalSessions,
        status: totalSessions > 0 || recon.data.length > 0 ? "ok" : "empty",
        lastEventAtIst,
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 2. CONVERSION FUNNEL
// ---------------------------------------------------------------------------
export async function getFunnelData(
  period: DatePeriod,
  segment: CustomerSegment,
  includeSynthetic = false
) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    stages: [] as Array<{ stage: string; label: string; count: number; dropPct: number; dropCount: number; conversionFromVisitPct: number }>,
    deviceSplit: [] as Array<{ device: string; visits: number; views: number; carts: number; checkouts: number; purchases: number; conversionPct: number }>,
    sourceSplit: [] as Array<{ source: string; visits: number; carts: number; purchases: number; conversionPct: number }>,
    segmentSplit: [] as Array<{ segment: string; visits: number; carts: number; checkouts: number; purchases: number; conversionPct: number }>,
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const seg = segmentClause(segment, "customer_type", 2);
    const syn = syntheticClause(includeSynthetic);

    const [stageRes, deviceRes, sourceRes, segRes] = await Promise.all([
      dbQuery<{ visits: string; views: string; carts: string; checkouts: string; purchases: string }>(
        `SELECT
           COUNT(*)::text AS visits,
           COUNT(*) FILTER (WHERE max_stage IN ('view', 'cart', 'checkout', 'purchase'))::text AS views,
           COUNT(*) FILTER (WHERE max_stage IN ('cart', 'checkout', 'purchase'))::text AS carts,
           COUNT(*) FILTER (WHERE max_stage IN ('checkout', 'purchase'))::text AS checkouts,
           COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchases
         FROM sessions
         WHERE started_at >= NOW() - ($1::int || ' days')::interval
           ${seg.sql} ${syn}`,
        [days, ...seg.params]
      ),
      dbQuery<{ device: string; visits: string; views: string; carts: string; checkouts: string; purchases: string }>(
        `SELECT
           COALESCE(NULLIF(device, ''), 'unknown') AS device,
           COUNT(*)::text AS visits,
           COUNT(*) FILTER (WHERE max_stage IN ('view', 'cart', 'checkout', 'purchase'))::text AS views,
           COUNT(*) FILTER (WHERE max_stage IN ('cart', 'checkout', 'purchase'))::text AS carts,
           COUNT(*) FILTER (WHERE max_stage IN ('checkout', 'purchase'))::text AS checkouts,
           COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchases
         FROM sessions
         WHERE started_at >= NOW() - ($1::int || ' days')::interval
           ${seg.sql} ${syn}
         GROUP BY 1
         ORDER BY COUNT(*) DESC`,
        [days, ...seg.params]
      ),
      dbQuery<{ source: string; visits: string; carts: string; purchases: string }>(
        `SELECT
           COALESCE(NULLIF(source, ''), 'direct') AS source,
           COUNT(*)::text AS visits,
           COUNT(*) FILTER (WHERE max_stage IN ('cart', 'checkout', 'purchase'))::text AS carts,
           COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchases
         FROM sessions
         WHERE started_at >= NOW() - ($1::int || ' days')::interval
           ${seg.sql} ${syn}
         GROUP BY 1
         ORDER BY COUNT(*) DESC
         LIMIT 12`,
        [days, ...seg.params]
      ),
      dbQuery<{ customer_type: string; visits: string; carts: string; checkouts: string; purchases: string }>(
        `SELECT
           customer_type,
           COUNT(*)::text AS visits,
           COUNT(*) FILTER (WHERE max_stage IN ('cart', 'checkout', 'purchase'))::text AS carts,
           COUNT(*) FILTER (WHERE max_stage IN ('checkout', 'purchase'))::text AS checkouts,
           COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchases
         FROM sessions
         WHERE started_at >= NOW() - ($1::int || ' days')::interval
           ${syn}
         GROUP BY 1
         ORDER BY COUNT(*) DESC`,
        [days]
      ),
    ]);

    const s = stageRes.rows[0];
    const visits = Number(s?.visits || 0);
    const views = Number(s?.views || 0);
    const carts = Number(s?.carts || 0);
    const checkouts = Number(s?.checkouts || 0);
    const purchases = Number(s?.purchases || 0);

    const pctDrop = (prev: number, curr: number) =>
      prev > 0 ? Number((((prev - curr) / prev) * 100).toFixed(1)) : 0;
    const pctOfVisit = (curr: number) =>
      visits > 0 ? Number(((curr / visits) * 100).toFixed(1)) : 0;

    const stages =
      visits === 0
        ? []
        : [
            { stage: "visit", label: "Site Visits", count: visits, dropPct: 0, dropCount: 0, conversionFromVisitPct: 100 },
            { stage: "view", label: "Product PDP Views", count: views, dropPct: pctDrop(visits, views), dropCount: Math.max(0, visits - views), conversionFromVisitPct: pctOfVisit(views) },
            { stage: "cart", label: "Added to Cart", count: carts, dropPct: pctDrop(views, carts), dropCount: Math.max(0, views - carts), conversionFromVisitPct: pctOfVisit(carts) },
            { stage: "checkout", label: "Initiated Checkout", count: checkouts, dropPct: pctDrop(carts, checkouts), dropCount: Math.max(0, carts - checkouts), conversionFromVisitPct: pctOfVisit(checkouts) },
            { stage: "purchase", label: "Verified Purchases", count: purchases, dropPct: pctDrop(checkouts, purchases), dropCount: Math.max(0, checkouts - purchases), conversionFromVisitPct: pctOfVisit(purchases) },
          ];

    return {
      data: {
        stages,
        deviceSplit: deviceRes.rows.map((r) => {
          const v = Number(r.visits);
          const p = Number(r.purchases);
          return {
            device: r.device,
            visits: v,
            views: Number(r.views),
            carts: Number(r.carts),
            checkouts: Number(r.checkouts),
            purchases: p,
            conversionPct: v > 0 ? Number(((p / v) * 100).toFixed(2)) : 0,
          };
        }),
        sourceSplit: sourceRes.rows.map((r) => {
          const v = Number(r.visits);
          const p = Number(r.purchases);
          return {
            source: r.source,
            visits: v,
            carts: Number(r.carts),
            purchases: p,
            conversionPct: v > 0 ? Number(((p / v) * 100).toFixed(2)) : 0,
          };
        }),
        segmentSplit: segRes.rows.map((r) => {
          const v = Number(r.visits);
          const p = Number(r.purchases);
          return {
            segment: r.customer_type.toUpperCase(),
            visits: v,
            carts: Number(r.carts),
            checkouts: Number(r.checkouts),
            purchases: p,
            conversionPct: v > 0 ? Number(((p / v) * 100).toFixed(2)) : 0,
          };
        }),
      },
      provenance: {
        source: "PostgreSQL (sessions)",
        asOfIst,
        rowCount: visits,
        status: visits > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 3. CUSTOMER BEHAVIOUR (Lost Sessions + Evidence + PostHog Replay + Standing Flags)
// ---------------------------------------------------------------------------
export async function getCustomerBehaviourData(
  period: DatePeriod,
  segment: CustomerSegment,
  causeFilter = "all",
  search = "",
  includeSynthetic = false
) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    lostSessions: [] as SessionDiagnosis[],
    posthogRecordings: [] as Array<{ id: string; distinct_id: string; start_time: string; recording_duration: number; replay_url: string | null }>,
    posthogProvenance: null as DataProvenance | null,
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const params: unknown[] = [days];
    let idx = 2;
    const conditions: string[] = [
      `s.started_at >= NOW() - ($1::int || ' days')::interval`,
    ];
    if (!includeSynthetic) conditions.push(`d.is_synthetic = FALSE`);
    if (segment === "b2b" || segment === "b2c") {
      conditions.push(`s.customer_type = $${idx++}`);
      params.push(segment);
    }
    if (causeFilter && causeFilter !== "all") {
      conditions.push(`d.cause = $${idx++}`);
      params.push(causeFilter);
    }
    if (search.trim()) {
      conditions.push(`(d.visitor_key ILIKE $${idx} OR d.session_id ILIKE $${idx} OR d.evidence::text ILIKE $${idx})`);
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const [diagRes, posthogRes] = await Promise.all([
      dbQuery<{
        session_id: string;
        visitor_key: string;
        customer_type: "b2b" | "b2c" | "unknown";
        posthog_session_id: string | null;
        cart_value: string;
        cause: CauseCode;
        confidence: "high" | "medium" | "low" | "unknown";
        evidence: string[];
        secondary_causes: string[];
        suggested_action: string;
        rule_version: string;
        diagnosed_at: string;
        handled: boolean;
        handled_at: string | null;
        handled_by: string | null;
        is_synthetic: boolean;
        whatsapp_opt_in: boolean | null;
      }>(
        `SELECT
           d.session_id,
           d.visitor_key,
           s.customer_type,
           s.posthog_session_id,
           d.cart_value::text,
           d.cause,
           d.confidence,
           d.evidence,
           d.secondary_causes,
           d.suggested_action,
           d.rule_version,
           d.diagnosed_at,
           d.handled,
           d.handled_at,
           d.handled_by,
           d.is_synthetic,
           cf.whatsapp_opt_in
         FROM session_diagnosis d
         JOIN sessions s ON s.session_id = d.session_id
         LEFT JOIN customer_features cf ON cf.visitor_key = d.visitor_key
         WHERE ${conditions.join(" AND ")}
         ORDER BY d.cart_value DESC, d.diagnosed_at DESC
         LIMIT 100`,
        params
      ),
      fetchPostHogSessionRecordings(15),
    ]);

    const lostSessions: SessionDiagnosis[] = diagRes.rows.map((r) => {
      const meta = CAUSE_METADATA[r.cause] || CAUSE_METADATA.unknown;
      return {
        session_id: r.session_id,
        visitor_key: r.visitor_key,
        customer_type: r.customer_type,
        whatsapp_opt_in: Boolean(r.whatsapp_opt_in),
        posthog_replay_url: buildPostHogReplayUrl(r.posthog_session_id),
        cart_value: Number(r.cart_value || 0),
        cause: r.cause,
        cause_label: meta.label,
        confidence: r.confidence,
        evidence: Array.isArray(r.evidence) ? r.evidence : [],
        secondary_causes: Array.isArray(r.secondary_causes) ? r.secondary_causes : [],
        suggested_action: r.suggested_action || meta.defaultAction,
        rule_version: r.rule_version,
        diagnosed_at: r.diagnosed_at,
        handled: r.handled,
        handled_at: r.handled_at,
        handled_by: r.handled_by,
        is_synthetic: r.is_synthetic,
      };
    });

    return {
      data: {
        lostSessions,
        posthogRecordings: posthogRes.data,
        posthogProvenance: posthogRes.provenance,
      },
      provenance: {
        source: "PostgreSQL (session_diagnosis + sessions)",
        asOfIst,
        rowCount: lostSessions.length,
        status: lostSessions.length > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

export async function getSessionEventTimeline(sessionId: string): Promise<SourcedResult<RawEvent[]>> {
  const asOfIst = getIstNowString();
  if (!isDatabaseConfigured()) return dbNotConnected([]);
  try {
    const res = await dbQuery<RawEvent>(
      `SELECT event_id, ts, anonymous_id, session_id, customer_id, account_id, customer_type,
              event_name, product_id, order_id, page_path, device, utm, props, is_synthetic
       FROM events
       WHERE session_id = $1
       ORDER BY ts ASC
       LIMIT 200`,
      [sessionId]
    );
    return {
      data: res.rows,
      provenance: {
        source: "PostgreSQL (events)",
        asOfIst,
        rowCount: res.rows.length,
        status: res.rows.length > 0 ? "ok" : "empty",
      },
    };
  } catch (err: any) {
    return dbError([], err);
  }
}

// ---------------------------------------------------------------------------
// 4. PRODUCT INTELLIGENCE (9 Demand Lists + Synonyms + Supplier Health)
// ---------------------------------------------------------------------------
export async function getProductIntelligenceData(period: DatePeriod, includeSynthetic = false) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    mostViewed: [] as ProductDemandDaily[],
    mostCarted: [] as ProductDemandDaily[],
    bestSellers: [] as ProductDemandDaily[],
    leakyProducts: [] as Array<ProductDemandDaily & { cartToPurchaseRate: number }>,
    rising: [] as Array<{ product_id: string; product_name: string; category: string; currentViews: number; baselineViews: number; surgePct: number }>,
    topSearches: [] as Array<{ query: string; uniqueVisitors: number }>,
    unmetDemand: [] as Array<{ requestedPhrase: string; type: string; uniqueVisitors: number }>,
    outOfStockLosses: [] as Array<{ product_id: string; product_name: string; oos_views: number; requestsCount: number; estimatedLossRupees: number }>,
    askOnWhatsApp: [] as Array<{ product_id: string; product_name: string; whatsapp_clicks: number; category: string }>,
    synonyms: [] as SearchSynonym[],
    suppliers: [] as SupplierHealthRecord[],
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const syn = syntheticClause(includeSynthetic);
    const [prodRes, risingRes, searchRes, unmetRes, synRes, supRes] = await Promise.all([
      dbQuery<any>(
        `SELECT
           product_id,
           MAX(product_name) AS product_name,
           MAX(category) AS category,
           MAX(price_inr)::numeric AS price_inr,
           AVG(margin_pct)::numeric AS margin_pct,
           MIN(stock_count)::int AS stock_count,
           SUM(views)::int AS views,
           SUM(unique_viewers)::int AS unique_viewers,
           SUM(carts)::int AS carts,
           SUM(unique_carters)::int AS unique_carters,
           SUM(purchases)::int AS purchases,
           SUM(units_sold)::int AS units_sold,
           SUM(net_revenue)::numeric AS net_revenue,
           SUM(gross_profit)::numeric AS gross_profit,
           SUM(searches)::int AS searches,
           SUM(no_result_searches)::int AS no_result_searches,
           SUM(oos_views)::int AS oos_views,
           SUM(requests)::int AS requests,
           SUM(whatsapp_clicks)::int AS whatsapp_clicks
         FROM product_daily
         WHERE day >= CURRENT_DATE - $1::int ${syn}
         GROUP BY product_id`,
        [days]
      ),
      dbQuery<any>(
        `WITH recent AS (
           SELECT product_id, MAX(product_name) AS product_name, MAX(category) AS category,
                  AVG(views) AS recent_avg
           FROM product_daily
           WHERE day >= CURRENT_DATE - 7 ${syn}
           GROUP BY product_id
         ),
         prior AS (
           SELECT product_id, AVG(views) AS prior_avg
           FROM product_daily
           WHERE day >= CURRENT_DATE - 35 AND day < CURRENT_DATE - 7 ${syn}
           GROUP BY product_id
         )
         SELECT r.product_id, r.product_name, r.category,
                ROUND(r.recent_avg, 1) AS recent_avg,
                ROUND(COALESCE(p.prior_avg, 0), 1) AS prior_avg
         FROM recent r
         JOIN prior p ON p.product_id = r.product_id
         WHERE p.prior_avg >= 5 AND r.recent_avg > p.prior_avg * 1.15
         ORDER BY (r.recent_avg / NULLIF(p.prior_avg, 0)) DESC
         LIMIT 15`
      ),
      dbQuery<{ query: string; unique_visitors: string }>(
        `SELECT
           COALESCE(ss.canonical_term, LOWER(TRIM(e.props->>'query'))) AS query,
           COUNT(DISTINCT COALESCE(e.customer_id, e.anonymous_id))::text AS unique_visitors
         FROM events e
         LEFT JOIN search_synonyms ss ON ss.raw_term = LOWER(TRIM(e.props->>'query'))
         WHERE e.event_name = 'search'
           AND COALESCE(TRIM(e.props->>'query'), '') <> ''
           AND e.is_bot = FALSE AND e.is_internal = FALSE
           ${syntheticClause(includeSynthetic, "e.is_synthetic")}
           AND e.ts >= NOW() - ($1::int || ' days')::interval
         GROUP BY 1
         ORDER BY COUNT(DISTINCT COALESCE(e.customer_id, e.anonymous_id)) DESC
         LIMIT 20`,
        [days]
      ),
      dbQuery<{ phrase: string; evt_type: string; unique_visitors: string }>(
        `SELECT
           COALESCE(ss.canonical_term, LOWER(TRIM(COALESCE(e.props->>'query', e.props->>'item_name', e.props->>'requested_item')))) AS phrase,
           e.event_name AS evt_type,
           COUNT(DISTINCT COALESCE(e.customer_id, e.anonymous_id))::text AS unique_visitors
         FROM events e
         LEFT JOIN search_synonyms ss ON ss.raw_term = LOWER(TRIM(COALESCE(e.props->>'query', e.props->>'item_name')))
         WHERE e.event_name IN ('search_no_results', 'item_request')
           AND e.is_bot = FALSE AND e.is_internal = FALSE
           ${syntheticClause(includeSynthetic, "e.is_synthetic")}
           AND e.ts >= NOW() - ($1::int || ' days')::interval
         GROUP BY 1, 2
         HAVING COALESCE(ss.canonical_term, LOWER(TRIM(COALESCE(e.props->>'query', e.props->>'item_name', e.props->>'requested_item')))) IS NOT NULL
         ORDER BY COUNT(DISTINCT COALESCE(e.customer_id, e.anonymous_id)) DESC
         LIMIT 25`,
        [days]
      ),
      dbQuery<SearchSynonym>(`SELECT id, raw_term, canonical_term, notes FROM search_synonyms ORDER BY raw_term ASC`),
      dbQuery<SupplierHealthRecord>(
        `SELECT seller_id, seller_name, product_id, product_name, avg_dispatch_days, cancel_rate,
                stockout_days_30d, listing_completeness, has_coa_upload, has_photos, is_flagged,
                flag_reasons, updated_at
         FROM supplier_health
         ORDER BY is_flagged DESC, avg_dispatch_days DESC NULLS LAST
         LIMIT 100`
      ),
    ]);

    const products: ProductDemandDaily[] = prodRes.rows.map((r: any) => ({
      day: asOfIst,
      product_id: r.product_id,
      product_name: r.product_name || r.product_id,
      category: r.category || "Uncategorized",
      price_inr: Number(r.price_inr || 0),
      margin_pct: Number(r.margin_pct || 0),
      stock_count: Number(r.stock_count || 0),
      views: Number(r.views || 0),
      unique_viewers: Number(r.unique_viewers || 0),
      carts: Number(r.carts || 0),
      unique_carters: Number(r.unique_carters || 0),
      purchases: Number(r.purchases || 0),
      units_sold: Number(r.units_sold || 0),
      net_revenue: Number(r.net_revenue || 0),
      gross_profit: Number(r.gross_profit || 0),
      searches: Number(r.searches || 0),
      no_result_searches: Number(r.no_result_searches || 0),
      oos_views: Number(r.oos_views || 0),
      requests: Number(r.requests || 0),
      whatsapp_clicks: Number(r.whatsapp_clicks || 0),
    }));

    const mostViewed = [...products].sort((a, b) => b.views - a.views).slice(0, 15);
    const mostCarted = [...products].sort((a, b) => b.carts - a.carts).slice(0, 15);
    const bestSellers = [...products].sort((a, b) => b.net_revenue - a.net_revenue).slice(0, 15);
    const leakyProducts = products
      .map((p) => ({
        ...p,
        cartToPurchaseRate: p.carts > 0 ? Math.round((p.purchases / p.carts) * 100) : 0,
      }))
      .filter((p) => p.carts >= 5 && p.cartToPurchaseRate < 45)
      .sort((a, b) => a.cartToPurchaseRate - b.cartToPurchaseRate)
      .slice(0, 15);

    const outOfStockLosses = products
      .filter((p) => p.oos_views > 0)
      .map((p) => {
        const cartRate = p.views > 0 && p.carts > 0 ? Math.min(0.5, p.carts / p.views) : 0.15;
        const unitValue = p.price_inr > 0 ? p.price_inr : 0;
        return {
          product_id: p.product_id,
          product_name: p.product_name,
          oos_views: p.oos_views,
          requestsCount: p.requests,
          estimatedLossRupees: Math.round(p.oos_views * cartRate * unitValue),
        };
      })
      .sort((a, b) => b.estimatedLossRupees - a.estimatedLossRupees);

    const askOnWhatsApp = products
      .filter((p) => p.whatsapp_clicks > 0)
      .map((p) => ({
        product_id: p.product_id,
        product_name: p.product_name,
        whatsapp_clicks: p.whatsapp_clicks,
        category: p.category,
      }))
      .sort((a, b) => b.whatsapp_clicks - a.whatsapp_clicks);

    const totalRows = products.length + searchRes.rows.length + supRes.rows.length;

    return {
      data: {
        mostViewed,
        mostCarted,
        bestSellers,
        leakyProducts,
        rising: risingRes.rows.map((r: any) => ({
          product_id: r.product_id,
          product_name: r.product_name || r.product_id,
          category: r.category || "Uncategorized",
          currentViews: Number(r.recent_avg),
          baselineViews: Number(r.prior_avg),
          surgePct: Number((((Number(r.recent_avg) - Number(r.prior_avg)) / Number(r.prior_avg)) * 100).toFixed(1)),
        })),
        topSearches: searchRes.rows.map((r) => ({ query: r.query, uniqueVisitors: Number(r.unique_visitors) })),
        unmetDemand: unmetRes.rows.map((r) => ({
          requestedPhrase: r.phrase,
          type: r.evt_type,
          uniqueVisitors: Number(r.unique_visitors),
        })),
        outOfStockLosses,
        askOnWhatsApp,
        synonyms: synRes.rows,
        suppliers: supRes.rows,
      },
      provenance: {
        source: "PostgreSQL (product_daily + events + supplier_health)",
        asOfIst,
        rowCount: totalRows,
        status: totalRows > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 5. CHECKOUT DIAGNOSTICS
// ---------------------------------------------------------------------------
export async function getCheckoutDiagnosticsData(
  period: DatePeriod,
  segment: CustomerSegment,
  includeSynthetic = false
) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    paymentMethods: [] as Array<{ method: string; attempts: number; successes: number; failures: number; successRatePct: number }>,
    gatewayErrors: [] as Array<{ errorCode: string; occurrences: number; affectedValueInr: number }>,
    apiErrorsByRoute: [] as Array<{ route: string; errors5xx: number; errors4xx: number; avgLatencyMs: number }>,
    frictionCounters: {
      checkoutStarted: 0,
      gstFocused: 0,
      gstAbandoned: 0,
      shippingThresholdViews: 0,
      paymentFailures: 0,
      couponFailures: 0,
    },
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const seg = segmentClause(segment, "customer_type", 2);
    const syn = syntheticClause(includeSynthetic);

    const [methodsRes, gatewayRes, routeRes, countersRes] = await Promise.all([
      dbQuery<{ method: string; successes: string; failures: string }>(
        `SELECT
           COALESCE(NULLIF(props->>'payment_method', ''), 'unspecified') AS method,
           COUNT(*) FILTER (WHERE event_name = 'purchase')::text AS successes,
           COUNT(*) FILTER (WHERE event_name = 'payment_fail')::text AS failures
         FROM events
         WHERE event_name IN ('purchase', 'payment_fail')
           AND is_bot = FALSE AND is_internal = FALSE
           ${seg.sql} ${syn}
           AND ts >= NOW() - ($1::int || ' days')::interval
         GROUP BY 1
         ORDER BY (COUNT(*)) DESC`,
        [days, ...seg.params]
      ),
      dbQuery<{ error_code: string; occurrences: string; affected_value: string }>(
        `SELECT
           COALESCE(NULLIF(props->>'error_code', ''), NULLIF(props->>'reason', ''), 'UNKNOWN_GATEWAY_ERROR') AS error_code,
           COUNT(*)::text AS occurrences,
           COALESCE(SUM(NULLIF((props->>'amount')::numeric, NULL)), 0)::text AS affected_value
         FROM events
         WHERE event_name = 'payment_fail'
           AND is_bot = FALSE AND is_internal = FALSE
           ${seg.sql} ${syn}
           AND ts >= NOW() - ($1::int || ' days')::interval
         GROUP BY 1
         ORDER BY COUNT(*) DESC
         LIMIT 15`,
        [days, ...seg.params]
      ),
      dbQuery<{ route: string; errors_5xx: string; errors_4xx: string; avg_latency_ms: string }>(
        `SELECT
           COALESCE(NULLIF(page_path, ''), '/unknown') AS route,
           COUNT(*) FILTER (WHERE COALESCE((props->>'status')::int, 500) >= 500)::text AS errors_5xx,
           COUNT(*) FILTER (WHERE COALESCE((props->>'status')::int, 0) BETWEEN 400 AND 499)::text AS errors_4xx,
           ROUND(AVG(NULLIF((props->>'latency_ms')::numeric, NULL)), 0)::text AS avg_latency_ms
         FROM events
         WHERE event_name IN ('api_error', 'server_error', 'client_error')
           AND is_bot = FALSE AND is_internal = FALSE
           ${syn}
           AND ts >= NOW() - ($1::int || ' days')::interval
         GROUP BY 1
         ORDER BY COUNT(*) DESC
         LIMIT 20`,
        [days]
      ),
      dbQuery<any>(
        `SELECT
           COUNT(*) FILTER (WHERE event_name = 'begin_checkout')::text AS checkout_started,
           COUNT(*) FILTER (WHERE event_name = 'gst_field_focus')::text AS gst_focused,
           COUNT(*) FILTER (WHERE event_name = 'gst_field_abandon')::text AS gst_abandoned,
           COUNT(*) FILTER (WHERE event_name = 'shipping_threshold_view')::text AS shipping_views,
           COUNT(*) FILTER (WHERE event_name = 'payment_fail')::text AS payment_failures,
           COUNT(*) FILTER (WHERE event_name IN ('coupon_fail', 'coupon_attempt'))::text AS coupon_failures
         FROM events
         WHERE is_bot = FALSE AND is_internal = FALSE
           ${seg.sql} ${syn}
           AND ts >= NOW() - ($1::int || ' days')::interval`,
        [days, ...seg.params]
      ),
    ]);

    const c = countersRes.rows[0] || {};
    const totalRows =
      methodsRes.rows.length +
      gatewayRes.rows.length +
      routeRes.rows.length +
      Number(c.checkout_started || 0);

    return {
      data: {
        paymentMethods: methodsRes.rows.map((r) => {
          const successes = Number(r.successes || 0);
          const failures = Number(r.failures || 0);
          const attempts = successes + failures;
          return {
            method: r.method,
            attempts,
            successes,
            failures,
            successRatePct: attempts > 0 ? Number(((successes / attempts) * 100).toFixed(1)) : 0,
          };
        }),
        gatewayErrors: gatewayRes.rows.map((r) => ({
          errorCode: r.error_code,
          occurrences: Number(r.occurrences || 0),
          affectedValueInr: Number(r.affected_value || 0),
        })),
        apiErrorsByRoute: routeRes.rows.map((r) => ({
          route: r.route,
          errors5xx: Number(r.errors_5xx || 0),
          errors4xx: Number(r.errors_4xx || 0),
          avgLatencyMs: Number(r.avg_latency_ms || 0),
        })),
        frictionCounters: {
          checkoutStarted: Number(c.checkout_started || 0),
          gstFocused: Number(c.gst_focused || 0),
          gstAbandoned: Number(c.gst_abandoned || 0),
          shippingThresholdViews: Number(c.shipping_views || 0),
          paymentFailures: Number(c.payment_failures || 0),
          couponFailures: Number(c.coupon_failures || 0),
        },
      },
      provenance: {
        source: "PostgreSQL (events: checkout, payment_fail, api_error)",
        asOfIst,
        rowCount: totalRows,
        status: totalRows > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 6. TRAFFIC INTELLIGENCE (GA4 Data API + First-Party UTM Quality)
// ---------------------------------------------------------------------------
export async function getTrafficIntelligenceData(period: DatePeriod, includeSynthetic = false) {
  const days = getPeriodDays(period);
  const [ga4Res, reconciliationRes] = await Promise.all([
    fetchGa4TrafficSummary(days),
    getDailyReconciliation(Math.min(days, 30), includeSynthetic),
  ]);

  let firstPartyChannels: Array<{
    source: string;
    medium: string;
    sessions: number;
    purchases: number;
    lostCartValue: number;
    conversionPct: number;
  }> = [];

  if (isDatabaseConfigured()) {
    try {
      const chRes = await dbQuery<any>(
        `SELECT
           COALESCE(NULLIF(source, ''), 'direct') AS source,
           COALESCE(NULLIF(medium, ''), 'none') AS medium,
           COUNT(*)::text AS sessions,
           COUNT(*) FILTER (WHERE max_stage = 'purchase')::text AS purchases,
           COALESCE(SUM(CASE WHEN is_lost THEN cart_value ELSE 0 END), 0)::text AS lost_cart_value
         FROM sessions
         WHERE started_at >= NOW() - ($1::int || ' days')::interval
           ${syntheticClause(includeSynthetic)}
         GROUP BY 1, 2
         ORDER BY COUNT(*) DESC
         LIMIT 20`,
        [days]
      );
      firstPartyChannels = chRes.rows.map((r: any) => {
        const sess = Number(r.sessions || 0);
        const purch = Number(r.purchases || 0);
        return {
          source: r.source,
          medium: r.medium,
          sessions: sess,
          purchases: purch,
          lostCartValue: Number(r.lost_cart_value || 0),
          conversionPct: sess > 0 ? Number(((purch / sess) * 100).toFixed(2)) : 0,
        };
      });
    } catch {
      firstPartyChannels = [];
    }
  }

  return {
    ga4: ga4Res,
    firstPartyChannels,
    reconciliation: reconciliationRes,
  };
}

// ---------------------------------------------------------------------------
// 7. B2B / B2C ANALYTICS (Including Median Order Value & Top-10 Concentration)
// ---------------------------------------------------------------------------
export async function getB2bB2cAnalyticsData(period: DatePeriod, includeSynthetic = false) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    comparison: [] as Array<{
      segment: string;
      sessions: number;
      carts: number;
      checkouts: number;
      purchases: number;
      conversionPct: number;
      avgCartValue: number;
      medianCartValue: number;
      tierConfusionSessions: number;
      gstBlockSessions: number;
      whatsappDivertedSessions: number;
    }>,
    topAccounts: [] as Array<{
      account_id: string;
      orders_total: number;
      lifetime_net_revenue: number;
      shareOfRevenuePct: number;
    }>,
    top10ConcentrationPct: 0,
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const syn = syntheticClause(includeSynthetic, "s.is_synthetic");
    const [compRes, topAccRes] = await Promise.all([
      dbQuery<any>(
        `SELECT
           s.customer_type AS segment,
           COUNT(*)::text AS sessions,
           COUNT(*) FILTER (WHERE s.max_stage IN ('cart', 'checkout', 'purchase'))::text AS carts,
           COUNT(*) FILTER (WHERE s.max_stage IN ('checkout', 'purchase'))::text AS checkouts,
           COUNT(*) FILTER (WHERE s.max_stage = 'purchase')::text AS purchases,
           COALESCE(AVG(NULLIF(s.cart_value, 0)), 0)::text AS avg_cart,
           COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY NULLIF(s.cart_value, 0)), 0)::text AS median_cart,
           COUNT(*) FILTER (WHERE d.cause = 'tier_confusion')::text AS tier_conf,
           COUNT(*) FILTER (WHERE d.cause = 'gst_block')::text AS gst_blk,
           COUNT(*) FILTER (WHERE d.cause = 'whatsapp_diverted')::text AS wa_div
         FROM sessions s
         LEFT JOIN session_diagnosis d ON d.session_id = s.session_id
         WHERE s.started_at >= NOW() - ($1::int || ' days')::interval
           ${syn}
         GROUP BY s.customer_type
         ORDER BY COUNT(*) DESC`,
        [days]
      ),
      dbQuery<{ account_id: string; orders_total: string; rev: string }>(
        `SELECT
           COALESCE(account_id, visitor_key) AS account_id,
           SUM(orders_total)::text AS orders_total,
           SUM(lifetime_net_revenue)::text AS rev
         FROM customer_features
         WHERE customer_type = 'b2b' AND lifetime_net_revenue > 0
         GROUP BY 1
         ORDER BY SUM(lifetime_net_revenue) DESC
         LIMIT 10`
      ),
    ]);

    const totalRevRes = await dbQuery<{ total_rev: string }>(
      `SELECT COALESCE(SUM(lifetime_net_revenue), 0)::text AS total_rev FROM customer_features WHERE lifetime_net_revenue > 0`
    );
    const totalLifetimeRev = Number(totalRevRes.rows[0]?.total_rev || 0);

    const topAccounts = topAccRes.rows.map((r) => {
      const rev = Number(r.rev || 0);
      return {
        account_id: r.account_id,
        orders_total: Number(r.orders_total || 0),
        lifetime_net_revenue: rev,
        shareOfRevenuePct: totalLifetimeRev > 0 ? Number(((rev / totalLifetimeRev) * 100).toFixed(1)) : 0,
      };
    });

    const top10Sum = topAccounts.reduce((s, a) => s + a.lifetime_net_revenue, 0);
    const top10ConcentrationPct =
      totalLifetimeRev > 0 ? Number(((top10Sum / totalLifetimeRev) * 100).toFixed(1)) : 0;

    const comparison = compRes.rows.map((r: any) => {
      const sessions = Number(r.sessions || 0);
      const purchases = Number(r.purchases || 0);
      return {
        segment: String(r.segment || "unknown").toUpperCase(),
        sessions,
        carts: Number(r.carts || 0),
        checkouts: Number(r.checkouts || 0),
        purchases,
        conversionPct: sessions > 0 ? Number(((purchases / sessions) * 100).toFixed(2)) : 0,
        avgCartValue: Math.round(Number(r.avg_cart || 0)),
        medianCartValue: Math.round(Number(r.median_cart || 0)),
        tierConfusionSessions: Number(r.tier_conf || 0),
        gstBlockSessions: Number(r.gst_blk || 0),
        whatsappDivertedSessions: Number(r.wa_div || 0),
      };
    });

    return {
      data: { comparison, topAccounts, top10ConcentrationPct },
      provenance: {
        source: "PostgreSQL (sessions + customer_features)",
        asOfIst,
        rowCount: comparison.reduce((s, c) => s + c.sessions, 0),
        status: comparison.length > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 8. RETENTION (Cohorts, Standing Flags, RFM & Kaplan-Meier Survival)
// ---------------------------------------------------------------------------
export async function getRetentionData(segment: CustomerSegment, includeSynthetic = false) {
  const asOfIst = getIstNowString();
  const emptyPayload = {
    standingFlags: [] as StandingFlag[],
    rfmSummary: {
      champions: 0,
      activeRepeat: 0,
      atRisk: 0,
      dormant: 0,
      oneTime: 0,
    },
    cohorts: [] as Array<{ cohortMonth: string; cohortSize: number; repeatBuyers: number; repeatRatePct: number }>,
    survival: computeKaplanMeierSurvival([]),
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const seg = segmentClause(segment, "customer_type", 1);

    const [flagsRes, featuresRes] = await Promise.all([
      dbQuery<any>(
        `SELECT visitor_key, flag, confidence, evidence, suggested_action, first_detected_at, last_updated_at, resolved
         FROM customer_flags
         WHERE resolved = FALSE
         ORDER BY last_updated_at DESC
         LIMIT 100`
      ),
      dbQuery<any>(
        `SELECT visitor_key, customer_type, orders_total, last_order_at, avg_order_value, lifetime_net_revenue, updated_at
         FROM customer_features
         WHERE orders_total > 0 ${seg.sql}
         LIMIT 2000`,
        seg.params
      ),
    ]);

    const nowMs = Date.now();
    const rfmSummary = { champions: 0, activeRepeat: 0, atRisk: 0, dormant: 0, oneTime: 0 };
    const survivalObs: Array<{ durationDays: number; churnedOrReordered: boolean }> = [];
    const cohortMap = new Map<string, { size: number; repeat: number }>();

    for (const f of featuresRes.rows) {
      const orders = Number(f.orders_total || 0);
      const rev = Number(f.lifetime_net_revenue || 0);
      const lastOrderMs = f.last_order_at ? new Date(f.last_order_at).getTime() : 0;
      const recencyDays = lastOrderMs > 0 ? Math.floor((nowMs - lastOrderMs) / 86_400_000) : 999;

      if (orders >= 3 && recencyDays <= 45 && rev >= 15000) rfmSummary.champions++;
      else if (orders >= 2 && recencyDays <= 60) rfmSummary.activeRepeat++;
      else if (recencyDays > 60 && recencyDays <= 90) rfmSummary.atRisk++;
      else if (recencyDays > 90) rfmSummary.dormant++;
      else rfmSummary.oneTime++;

      if (lastOrderMs > 0) {
        survivalObs.push({ durationDays: Math.min(180, recencyDays), churnedOrReordered: recencyDays > 60 });
        const month = new Date(lastOrderMs).toISOString().slice(0, 7);
        const c = cohortMap.get(month) || { size: 0, repeat: 0 };
        c.size++;
        if (orders >= 2) c.repeat++;
        cohortMap.set(month, c);
      }
    }

    const cohorts = Array.from(cohortMap.entries())
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 8)
      .map(([cohortMonth, c]) => ({
        cohortMonth,
        cohortSize: c.size,
        repeatBuyers: c.repeat,
        repeatRatePct: c.size > 0 ? Number(((c.repeat / c.size) * 100).toFixed(1)) : 0,
      }));

    const standingFlags: StandingFlag[] = flagsRes.rows.map((r: any) => ({
      visitor_key: r.visitor_key,
      customer_name: r.visitor_key,
      customer_phone: "",
      customer_email: "",
      flag: r.flag,
      flag_label:
        r.flag === "reorder_due"
          ? "Reorder Due"
          : r.flag === "high_value_at_risk"
          ? "High Value at Risk"
          : "Dormant Buyer",
      evidence: Array.isArray(r.evidence) ? r.evidence : [],
      confidence: r.confidence || "medium",
      action: r.suggested_action || "",
      first_detected_at: r.first_detected_at,
      last_updated_at: r.last_updated_at,
      resolved: r.resolved,
    }));

    const totalRows = standingFlags.length + featuresRes.rows.length;
    return {
      data: {
        standingFlags,
        rfmSummary,
        cohorts,
        survival: computeKaplanMeierSurvival(survivalObs),
      },
      provenance: {
        source: "PostgreSQL (customer_features + customer_flags)",
        asOfIst,
        rowCount: totalRows,
        status: totalRows > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
        note: includeSynthetic ? "Includes QA synthetic records if flagged" : "Live buyer records only",
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 9. AI RECOMMENDATIONS + ML EVALUATION & ANOMALY DETECTION
// ---------------------------------------------------------------------------
export async function getAiAndMlData(period: DatePeriod, includeSynthetic = false) {
  const days = getPeriodDays(period);
  const asOfIst = getIstNowString();
  const emptyPayload = {
    savedBriefs: [] as AiDiagnosticBrief[],
    logisticModel: evaluateConversionLogisticRegression([]),
    anomalies: [] as ReturnType<typeof detectDailyAnomalies>,
    xgboostGate: {
      status: "too_early" as "too_early" | "ready",
      labelledSessions: 0,
      requiredForXgboostShap: 2000,
      note: "XGBoost + SHAP (Python FastAPI ML service) activates once at least 2,000 real labelled sessions exist.",
    },
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const syn = syntheticClause(includeSynthetic, "s.is_synthetic");

    const [briefsRes, featuresRes, dailyConvRes] = await Promise.all([
      dbQuery<any>(
        `SELECT diagnostic_id, scope, problem_detected, supporting_evidence, affected_segment,
                contributing_factors, estimated_financial_impact, recommended_investigation,
                proposed_experiment, confidence_assessment, model_used, created_at
         FROM ai_diagnostics
         ORDER BY created_at DESC
         LIMIT 12`
      ),
      dbQuery<any>(
        `SELECT
           s.session_id,
           s.pages,
           s.event_count,
           s.cart_value::numeric AS cart_value,
           s.had_error,
           (s.device = 'mobile') AS is_mobile,
           (s.customer_type = 'b2b') AS is_b2b,
           (s.max_stage = 'purchase') AS converted,
           COALESCE(e_agg.coa_clicks, 0)::int AS coa_clicks,
           COALESCE(e_agg.tier_views, 0)::int AS tier_views,
           COALESCE(e_agg.wa_clicks, 0)::int AS whatsapp_clicks
         FROM sessions s
         LEFT JOIN (
           SELECT
             session_id,
             COUNT(*) FILTER (WHERE event_name = 'coa_click') AS coa_clicks,
             COUNT(*) FILTER (WHERE event_name = 'tier_pricing_view') AS tier_views,
             COUNT(*) FILTER (WHERE event_name = 'whatsapp_click') AS wa_clicks
           FROM events
           WHERE ts >= NOW() - ($1::int || ' days')::interval
           GROUP BY session_id
         ) e_agg ON e_agg.session_id = s.session_id
         WHERE s.started_at >= NOW() - ($1::int || ' days')::interval
           ${syn}
         LIMIT 3000`,
        [days]
      ),
      dbQuery<{ day_ist: string; conv_rate: string }>(
        `SELECT
           TO_CHAR(s.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day_ist,
           CASE WHEN COUNT(*) > 0 THEN ROUND((COUNT(*) FILTER (WHERE s.max_stage = 'purchase')::numeric / COUNT(*)) * 100, 2) ELSE 0 END::text AS conv_rate
         FROM sessions s
         WHERE s.started_at >= NOW() - INTERVAL '30 days'
           ${syn}
         GROUP BY 1
         ORDER BY 1 ASC`
      ),
    ]);

    const featureRows: SessionFeatureRow[] = featuresRes.rows.map((r: any) => ({
      session_id: r.session_id,
      pages: Number(r.pages || 0),
      event_count: Number(r.event_count || 0),
      cart_value: Number(r.cart_value || 0),
      had_error: Boolean(r.had_error),
      is_mobile: Boolean(r.is_mobile),
      is_b2b: Boolean(r.is_b2b),
      coa_clicks: Number(r.coa_clicks || 0),
      tier_views: Number(r.tier_views || 0),
      whatsapp_clicks: Number(r.whatsapp_clicks || 0),
      converted: Boolean(r.converted),
    }));

    const logisticModel = evaluateConversionLogisticRegression(featureRows);
    const anomalies = detectDailyAnomalies(
      "Daily Session Conversion Rate (%)",
      dailyConvRes.rows.map((r) => ({ dayIst: r.day_ist, value: Number(r.conv_rate || 0) }))
    );

    const savedBriefs: AiDiagnosticBrief[] = briefsRes.rows.map((r: any) => ({
      diagnostic_id: r.diagnostic_id,
      scope: r.scope,
      created_at_ist: formatIst(r.created_at),
      model_used: r.model_used,
      problem_detected: r.problem_detected,
      supporting_evidence: Array.isArray(r.supporting_evidence) ? r.supporting_evidence : [],
      affected_segment: r.affected_segment,
      contributing_factors: Array.isArray(r.contributing_factors) ? r.contributing_factors : [],
      estimated_financial_impact: r.estimated_financial_impact,
      recommended_investigation: r.recommended_investigation,
      proposed_experiment: r.proposed_experiment || {},
      confidence_assessment: r.confidence_assessment,
    }));

    return {
      data: {
        savedBriefs,
        logisticModel,
        anomalies,
        xgboostGate: {
          status: featureRows.length >= 2000 ? ("ready" as const) : ("too_early" as const),
          labelledSessions: featureRows.length,
          requiredForXgboostShap: 2000,
          note:
            featureRows.length >= 2000
              ? "Sample size meets the 2,000-session threshold for XGBoost + SHAP training in ml-service."
              : `Currently ${featureRows.length} labelled sessions. XGBoost + SHAP unlocks at 2,000+ real sessions to prevent overfitting.`,
        },
      },
      provenance: {
        source: "PostgreSQL (sessions + ai_diagnostics) + Statistical Engine",
        asOfIst,
        rowCount: featureRows.length + savedBriefs.length,
        status: featureRows.length > 0 || savedBriefs.length > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 10. EXPERIMENTS & HOLDOUT ATTRIBUTION
// ---------------------------------------------------------------------------
export async function getExperimentsData(includeSynthetic = false) {
  const asOfIst = getIstNowString();
  const emptyPayload = {
    experiments: [] as ExperimentRecord[],
    holdoutSummary: {
      treatedCount: 0,
      holdoutCount: 0,
      treatedPurchases: 0,
      holdoutPurchases: 0,
      treatedConversionPct: 0,
      holdoutConversionPct: 0,
      incrementalConversionPct: 0,
      treatedMarginInr: 0,
      holdoutMarginInr: 0,
      isTooEarly: true,
      tooEarlyReason: "Requires at least 100 eligible visitors in both treated and holdout groups.",
    },
    recentActions: [] as ActionRecord[],
  };

  if (!isDatabaseConfigured()) return dbNotConnected(emptyPayload);

  try {
    const syn = syntheticClause(includeSynthetic, "a.is_synthetic");
    const [expRes, actRes] = await Promise.all([
      dbQuery<any>(`SELECT * FROM experiments ORDER BY updated_at DESC LIMIT 50`),
      dbQuery<any>(
        `SELECT
           a.action_id, a.visitor_key, a.session_id, a.cause, a.action_type,
           a.in_holdout, a.status, a.created_at, a.handled_by, a.handled_at,
           o.purchased AS outcome_purchased,
           COALESCE(o.order_value, 0)::numeric AS outcome_value,
           COALESCE(o.gross_margin, 0)::numeric AS outcome_margin
         FROM actions a
         LEFT JOIN outcomes o ON o.action_id = a.action_id
         WHERE 1=1 ${syn}
         ORDER BY a.created_at DESC
         LIMIT 500`
      ),
    ]);

    const actions: ActionRecord[] = actRes.rows.map((r: any) => ({
      action_id: Number(r.action_id),
      visitor_key: r.visitor_key,
      session_id: r.session_id,
      cause: r.cause,
      action_type: r.action_type,
      in_holdout: Boolean(r.in_holdout),
      status: r.status,
      created_at: r.created_at,
      handled_by: r.handled_by,
      handled_at: r.handled_at,
      outcome_purchased: Boolean(r.outcome_purchased),
      outcome_value: Number(r.outcome_value || 0),
      outcome_margin: Number(r.outcome_margin || 0),
    }));

    const treated = actions.filter((a) => !a.in_holdout);
    const holdout = actions.filter((a) => a.in_holdout);
    const treatedPurchases = treated.filter((a) => a.outcome_purchased).length;
    const holdoutPurchases = holdout.filter((a) => a.outcome_purchased).length;
    const treatedRate = treated.length > 0 ? (treatedPurchases / treated.length) * 100 : 0;
    const holdoutRate = holdout.length > 0 ? (holdoutPurchases / holdout.length) * 100 : 0;
    const isTooEarly = treated.length < 100 || holdout.length < 100;

    const experiments: ExperimentRecord[] = expRes.rows.map((r: any) => {
      const cVis = Number(r.control_visitors || 0);
      const cConv = Number(r.control_conversions || 0);
      const vVis = Number(r.variant_visitors || 0);
      const vConv = Number(r.variant_conversions || 0);
      const cRate = cVis > 0 ? (cConv / cVis) * 100 : 0;
      const vRate = vVis > 0 ? (vConv / vVis) * 100 : 0;
      return {
        experiment_id: r.experiment_id,
        name: r.name,
        hypothesis: r.hypothesis,
        feature_flag_key: r.feature_flag_key,
        target_segment: r.target_segment,
        primary_metric: r.primary_metric,
        status: r.status,
        holdout_pct: Number(r.holdout_pct || 10),
        auto_deploy: false,
        control_visitors: cVis,
        control_conversions: cConv,
        control_revenue: Number(r.control_revenue || 0),
        control_margin: Number(r.control_margin || 0),
        variant_visitors: vVis,
        variant_conversions: vConv,
        variant_revenue: Number(r.variant_revenue || 0),
        variant_margin: Number(r.variant_margin || 0),
        control_rate_pct: Number(cRate.toFixed(2)),
        variant_rate_pct: Number(vRate.toFixed(2)),
        incremental_lift_pct: Number((vRate - cRate).toFixed(2)),
        incremental_margin_inr: Number(r.variant_margin || 0) - Number(r.control_margin || 0),
        is_too_early: cVis < 100 || vVis < 100,
        created_at: r.created_at,
        updated_at: r.updated_at,
      };
    });

    const totalRows = experiments.length + actions.length;
    return {
      data: {
        experiments,
        holdoutSummary: {
          treatedCount: treated.length,
          holdoutCount: holdout.length,
          treatedPurchases,
          holdoutPurchases,
          treatedConversionPct: Number(treatedRate.toFixed(1)),
          holdoutConversionPct: Number(holdoutRate.toFixed(1)),
          incrementalConversionPct: Number((treatedRate - holdoutRate).toFixed(1)),
          treatedMarginInr: treated.reduce((s, a) => s + (a.outcome_margin || 0), 0),
          holdoutMarginInr: holdout.reduce((s, a) => s + (a.outcome_margin || 0), 0),
          isTooEarly,
          tooEarlyReason: isTooEarly
            ? `Too early: treated=${treated.length}, holdout=${holdout.length} (requires ≥ 100 eligible visitors in each group).`
            : null,
        },
        recentActions: actions.slice(0, 40),
      },
      provenance: {
        source: "PostgreSQL (experiments + actions + outcomes)",
        asOfIst,
        rowCount: totalRows,
        status: totalRows > 0 ? "ok" : "empty",
        lastEventAtIst: await getLastEventAtIst(),
      },
    };
  } catch (err: any) {
    return dbError(emptyPayload, err);
  }
}

// ---------------------------------------------------------------------------
// 11. SYSTEM HEALTH, RECONCILIATION & SECURITY AUDIT
// ---------------------------------------------------------------------------
export async function getSystemHealthData() {
  const [dbStatus, ga4Status, posthogStatus, auditLogs] = await Promise.all([
    testDatabaseConnection(),
    getGa4SystemStatus(),
    getPostHogSystemStatus(),
    getRecentAuditLogs(30),
  ]);

  let trackerMetrics = {
    totalEvents24h: 0,
    identifiedSharePct: 0,
    eventsPerSession: 0,
    lastEventAtIst: null as string | null,
    syntheticEventsCount: 0,
    botEventsDroppedNote: "Bots dropped prior to insert in /api/collect",
  };

  if (dbStatus.reachable) {
    try {
      const res = await dbQuery<any>(
        `SELECT
           COUNT(*) FILTER (WHERE ts >= NOW() - INTERVAL '24 hours' AND is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE)::text AS evts_24h,
           COUNT(*) FILTER (WHERE customer_id IS NOT NULL AND is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE)::text AS id_evts,
           COUNT(*) FILTER (WHERE is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE)::text AS total_live,
           COUNT(DISTINCT session_id) FILTER (WHERE is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE)::text AS total_sess,
           COUNT(*) FILTER (WHERE is_synthetic = TRUE)::text AS synth_cnt,
           MAX(ts) FILTER (WHERE is_bot = FALSE AND is_internal = FALSE AND is_synthetic = FALSE) AS last_ts
         FROM events`
      );
      const r = res.rows[0];
      const totalLive = Number(r?.total_live || 0);
      const idEvts = Number(r?.id_evts || 0);
      const totalSess = Number(r?.total_sess || 0);
      trackerMetrics = {
        totalEvents24h: Number(r?.evts_24h || 0),
        identifiedSharePct: totalLive > 0 ? Math.round((idEvts / totalLive) * 100) : 0,
        eventsPerSession: totalSess > 0 ? Number((totalLive / totalSess).toFixed(1)) : 0,
        lastEventAtIst: r?.last_ts ? formatIst(r.last_ts) : null,
        syntheticEventsCount: Number(r?.synth_cnt || 0),
        botEventsDroppedNote: "Bots filtered at /api/collect; internal emails flagged is_internal = TRUE",
      };
    } catch {
      // Analytics tables not yet migrated
    }
  }

  return {
    asOfIst: getIstNowString(),
    envVars: getEnvironmentChecklist(),
    database: dbStatus,
    ga4: ga4Status,
    posthog: posthogStatus,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    trackerMetrics,
    auditLogs,
  };
}
