import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { recordAuditLog, requireAdmin } from "@/lib/auth";
import {
  getAiAndMlData,
  getB2bB2cAnalyticsData,
  getCheckoutDiagnosticsData,
  getCustomerBehaviourData,
  getExperimentsData,
  getFunnelData,
  getOverviewData,
  getProductIntelligenceData,
  getRetentionData,
  getSessionEventTimeline,
  getSystemHealthData,
  getTrafficIntelligenceData,
} from "@/lib/data";
import { dbQuery, isDatabaseConfigured, runAnalyticsSchemaMigration } from "@/lib/db";
import {
  explainStoredSessionWithGemini,
  generateVerifiedAiDiagnostic,
} from "@/lib/gemini-diagnostics";
import {
  eraseCustomerAnalyticsData,
  runScheduledAnalyticsPipeline,
  runTask8SyntheticVerification,
} from "@/lib/jobs";
import { CustomerSegment, DatePeriod } from "@/lib/types";

export const dynamic = "force-dynamic";

function parsePeriod(raw: string | null): DatePeriod {
  if (raw === "7d" || raw === "30d" || raw === "90d" || raw === "12m") return raw;
  return "30d";
}

function parseSegment(raw: string | null): CustomerSegment {
  if (raw === "b2b" || raw === "b2c") return raw;
  return "all";
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
  } catch {
    return NextResponse.json({ error: "Unauthorized — administrator sign-in required." }, { status: 401 });
  }

  try {
    const sp = req.nextUrl.searchParams;
    const page = sp.get("page") || "overview";
    const period = parsePeriod(sp.get("period"));
    const segment = parseSegment(sp.get("segment"));
    const cause = sp.get("cause") || "all";
    const q = sp.get("q") || "";
    const includeSynthetic = sp.get("includeSynthetic") === "true";

    switch (page) {
      case "overview":
        return NextResponse.json({ success: true, page, payload: await getOverviewData(period, segment, includeSynthetic) });
      case "funnel":
        return NextResponse.json({ success: true, page, payload: await getFunnelData(period, segment, includeSynthetic) });
      case "behaviour":
        return NextResponse.json({
          success: true,
          page,
          payload: await getCustomerBehaviourData(period, segment, cause, q, includeSynthetic),
        });
      case "products":
        return NextResponse.json({ success: true, page, payload: await getProductIntelligenceData(period, includeSynthetic) });
      case "checkout":
        return NextResponse.json({ success: true, page, payload: await getCheckoutDiagnosticsData(period, segment, includeSynthetic) });
      case "traffic":
        return NextResponse.json({ success: true, page, payload: await getTrafficIntelligenceData(period, includeSynthetic) });
      case "b2b_b2c":
        return NextResponse.json({ success: true, page, payload: await getB2bB2cAnalyticsData(period, includeSynthetic) });
      case "retention":
        return NextResponse.json({ success: true, page, payload: await getRetentionData(segment, includeSynthetic) });
      case "ai_recommendations":
        return NextResponse.json({ success: true, page, payload: await getAiAndMlData(period, includeSynthetic) });
      case "experiments":
        return NextResponse.json({ success: true, page, payload: await getExperimentsData(includeSynthetic) });
      case "system":
        return NextResponse.json({ success: true, page, payload: await getSystemHealthData() });
      default:
        return NextResponse.json({ error: "Unknown page requested" }, { status: 400 });
    }
  } catch (err: any) {
    console.error("[GET /api/admin/intelligence-e2e]:", err);
    return NextResponse.json({ error: err?.message || "Failed to load data" }, { status: 500 });
  }
}

const ExperimentCreateSchema = z.object({
  name: z.string().min(3).max(120),
  hypothesis: z.string().min(5).max(500),
  feature_flag_key: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9_]+$/),
  target_segment: z.enum(["all", "b2b", "b2c"]).default("all"),
  primary_metric: z.string().min(2).max(80).default("incremental_gross_margin"),
  holdout_pct: z.number().min(5).max(50).default(10),
});

export async function POST(req: NextRequest) {
  let adminSession;
  try {
    adminSession = await requireAdmin(req);
  } catch {
    return NextResponse.json({ error: "Unauthorized — administrator sign-in required." }, { status: 401 });
  }

  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null;

  try {
    const body = await req.json();
    const action = body?.action;

    if (action === "handle_session") {
      if (!isDatabaseConfigured()) {
        return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
      }
      const sessionId = String(body.session_id || "").trim();
      if (!sessionId) return NextResponse.json({ error: "session_id required" }, { status: 400 });

      await dbQuery(
        `UPDATE session_diagnosis
         SET handled = TRUE, handled_by = $2, handled_at = NOW()
         WHERE session_id = $1`,
        [sessionId, adminSession.email]
      );
      await dbQuery(
        `UPDATE actions
         SET status = 'done', handled_by = $2, handled_at = NOW()
         WHERE session_id = $1 AND status = 'suggested'`,
        [sessionId, adminSession.email]
      );
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "mark_session_handled",
        target: sessionId,
        ip,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "reveal_contact") {
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "reveal_masked_contact",
        target: String(body.target || "behaviour_table"),
        ip,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "session_timeline") {
      const sessionId = String(body.session_id || "").trim();
      if (!sessionId) return NextResponse.json({ error: "session_id required" }, { status: 400 });
      const timeline = await getSessionEventTimeline(sessionId);
      return NextResponse.json({ success: true, timeline });
    }

    if (action === "explain_session") {
      const sessionId = String(body.session_id || "").trim();
      const diagnosis = body.diagnosis;
      if (!sessionId || !diagnosis) {
        return NextResponse.json({ error: "session_id and stored diagnosis are required" }, { status: 400 });
      }
      const timeline = await getSessionEventTimeline(sessionId);
      const explanation = await explainStoredSessionWithGemini({
        diagnosis,
        events: timeline.data,
      });
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "gemini_explain_session",
        target: sessionId,
        details: { model: explanation.modelUsed },
        ip,
      });
      return NextResponse.json({ success: true, ...explanation });
    }

    if (action === "generate_ai_diagnostic") {
      const period = parsePeriod(body.period || "30d");
      const segment = parseSegment(body.segment || "all");
      const includeSynthetic = Boolean(body.includeSynthetic);
      const scope = String(body.scope || "Full Funnel & Checkout").slice(0, 80);

      const [overview, funnel, checkout, b2b, aiMl] = await Promise.all([
        getOverviewData(period, segment, includeSynthetic),
        getFunnelData(period, segment, includeSynthetic),
        getCheckoutDiagnosticsData(period, segment, includeSynthetic),
        getB2bB2cAnalyticsData(period, includeSynthetic),
        getAiAndMlData(period, includeSynthetic),
      ]);

      const verifiedMetricsSnapshot = {
        period,
        segment,
        database_status: overview.provenance.status,
        overview_kpis: overview.data.kpis,
        ranked_causes_by_rupees: overview.data.rankedCauses,
        reconciliation_warnings: overview.data.reconciliationWarnings,
        funnel_stages: funnel.data.stages,
        device_split: funnel.data.deviceSplit,
        checkout_friction: checkout.data.frictionCounters,
        gateway_errors: checkout.data.gatewayErrors,
        api_errors: checkout.data.apiErrorsByRoute,
        b2b_vs_b2c: b2b.data.comparison,
        ml_logistic_regression: aiMl.data.logisticModel,
        anomalies: aiMl.data.anomalies,
      };

      const brief = await generateVerifiedAiDiagnostic({ scope, verifiedMetricsSnapshot });
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "gemini_generate_diagnostic",
        target: brief.diagnostic_id,
        details: { scope, model: brief.model_used },
        ip,
      });
      return NextResponse.json({ success: true, brief });
    }

    if (action === "add_synonym") {
      if (!isDatabaseConfigured()) {
        return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
      }
      const rawTerm = String(body.raw_term || "").trim().toLowerCase();
      const canonicalTerm = String(body.canonical_term || "").trim().toLowerCase();
      const notes = String(body.notes || "").trim().slice(0, 200);
      if (!rawTerm || !canonicalTerm) {
        return NextResponse.json({ error: "raw_term and canonical_term are required." }, { status: 400 });
      }
      const id = `syn_${crypto.randomBytes(6).toString("hex")}`;
      await dbQuery(
        `INSERT INTO search_synonyms (id, raw_term, canonical_term, notes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (raw_term) DO UPDATE SET canonical_term = EXCLUDED.canonical_term, notes = EXCLUDED.notes`,
        [id, rawTerm, canonicalTerm, notes]
      );
      await recordAuditLog({ adminEmail: adminSession.email, action: "upsert_search_synonym", target: rawTerm, ip });
      return NextResponse.json({ success: true, synonym: { id, raw_term: rawTerm, canonical_term: canonicalTerm, notes } });
    }

    if (action === "delete_synonym") {
      if (!isDatabaseConfigured()) {
        return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
      }
      const id = String(body.id || "").trim();
      await dbQuery(`DELETE FROM search_synonyms WHERE id = $1`, [id]);
      return NextResponse.json({ success: true });
    }

    if (action === "create_experiment") {
      if (!isDatabaseConfigured()) {
        return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
      }
      const parsed = ExperimentCreateSchema.safeParse(body.experiment);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid experiment fields", details: parsed.error.flatten() }, { status: 400 });
      }
      const expId = `exp_${crypto.randomBytes(6).toString("hex")}`;
      const e = parsed.data;
      await dbQuery(
        `INSERT INTO experiments (experiment_id, name, hypothesis, feature_flag_key, target_segment, primary_metric, status, holdout_pct, auto_deploy)
         VALUES ($1,$2,$3,$4,$5,$6,'draft',$7,FALSE)`,
        [expId, e.name, e.hypothesis, e.feature_flag_key, e.target_segment, e.primary_metric, e.holdout_pct]
      );
      await recordAuditLog({ adminEmail: adminSession.email, action: "create_experiment", target: expId, ip });
      return NextResponse.json({ success: true, experiment_id: expId });
    }

    if (action === "update_experiment_status") {
      if (!isDatabaseConfigured()) {
        return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
      }
      const expId = String(body.experiment_id || "").trim();
      const status = String(body.status || "");
      if (!["draft", "running", "paused", "concluded"].includes(status)) {
        return NextResponse.json({ error: "Invalid experiment status" }, { status: 400 });
      }
      await dbQuery(
        `UPDATE experiments SET status = $2, updated_at = NOW() WHERE experiment_id = $1`,
        [expId, status]
      );
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "update_experiment_status",
        target: expId,
        details: { status },
        ip,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "run_schema_migration") {
      const res = await runAnalyticsSchemaMigration();
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "run_schema_migration",
        details: { ok: res.ok, tablesCount: res.detectedTables?.length || 0 },
        ip,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 500 });
    }

    if (action === "run_pipeline") {
      const res = await runScheduledAnalyticsPipeline(Boolean(body.includeSynthetic));
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "manual_run_pipeline",
        details: { ok: res.ok, sessionsProcessed: res.sessionsProcessed },
        ip,
      });
      return NextResponse.json({ success: res.ok, ...res });
    }

    if (action === "run_synthetic_tests") {
      const results = await runTask8SyntheticVerification(Boolean(body.persistToDb));
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "run_task8_synthetic_verification",
        details: { passed: results.passedCount, total: results.totalTests },
        ip,
      });
      return NextResponse.json({ success: true, ...results });
    }

    if (action === "erase_customer") {
      const customerId = String(body.customer_id || "").trim();
      const res = await eraseCustomerAnalyticsData(customerId);
      await recordAuditLog({
        adminEmail: adminSession.email,
        action: "dpdp_customer_erasure",
        target: customerId,
        details: { ok: res.ok },
        ip,
      });
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    console.error("[POST /api/admin/intelligence-e2e]:", err);
    return NextResponse.json({ error: err?.message || "Action failed" }, { status: 500 });
  }
}
