import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";
import { buildCorsHeaders, verifyBrowserOrServiceIngest } from "@/lib/service-auth";

export const dynamic = "force-dynamic";

const STRICTLY_NECESSARY_EVENTS = new Set([
  "client_error",
  "api_error",
  "server_error",
  "payment_fail",
  "payment_attempt",
  "purchase",
]);
const PROHIBITED_PII_KEYS = [
  "gstin",
  "gst_number",
  "phone",
  "mobile",
  "email",
  "address",
  "pan",
  "card_number",
];

const EventPayloadSchema = z.object({
  event_id: z.string().min(5).max(128),
  anonymous_id: z.string().min(3).max(128),
  session_id: z.string().min(3).max(128),
  customer_id: z.string().max(128).nullable().optional(),
  account_id: z.string().max(128).nullable().optional(),
  customer_type: z.enum(["b2b", "b2c", "unknown"]).optional(),
  event_name: z.string().min(2).max(80),
  product_id: z.string().max(128).nullable().optional(),
  order_id: z.string().max(128).nullable().optional(),
  page_path: z.string().max(512).optional(),
  device: z.enum(["mobile", "desktop", "tablet", "unknown"]).optional(),
  utm: z
    .object({
      source: z.string().max(120).optional(),
      medium: z.string().max(120).optional(),
      campaign: z.string().max(120).optional(),
    })
    .optional(),
  props: z.record(z.any()).optional(),
  ts: z.string().optional(),
  is_synthetic: z.boolean().optional(),
  consent_granted: z.boolean().optional(),
});

const IngestBatchSchema = z.union([
  EventPayloadSchema,
  z.array(EventPayloadSchema).max(100),
  z.object({
    events: z.array(EventPayloadSchema).max(100),
    consent_granted: z.boolean().optional(),
  }),
]);

function sanitizeProps(rawProps?: Record<string, any>): Record<string, any> {
  if (!rawProps || typeof rawProps !== "object") return {};
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawProps)) {
    const lower = k.toLowerCase();
    if (PROHIBITED_PII_KEYS.some((bad) => lower.includes(bad))) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

function toUuidOrDeterministic(raw: string): string {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRe.test(raw)) return raw;
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const headers = buildCorsHeaders(req);

  try {
    const rawBody = await req.text();
    const auth = verifyBrowserOrServiceIngest(req, rawBody);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error || "Unauthorized" }, { status: auth.status, headers });
    }

    const userAgent = req.headers.get("user-agent") || "";
    if (/bot|crawler|spider|headless|crawl|slurp|facebookexternalhit|lighthouse|pingdom|uptime/i.test(userAgent)) {
      return NextResponse.json({ ok: true, accepted: 0, deduplicated: 0, dropped: "bot" }, { status: 202, headers });
    }

    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "DATABASE_URL is not configured on Customer Intelligence service." },
        { status: 503, headers }
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody || "{}");
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400, headers });
    }

    const parsed = IngestBatchSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid v1 event batch schema", details: parsed.error.flatten() },
        { status: 400, headers }
      );
    }

    let eventsList: z.infer<typeof EventPayloadSchema>[] = [];
    let batchConsent = true;
    if (Array.isArray(parsed.data)) {
      eventsList = parsed.data;
    } else if ("events" in parsed.data && Array.isArray(parsed.data.events)) {
      eventsList = parsed.data.events;
      if (parsed.data.consent_granted !== undefined) batchConsent = parsed.data.consent_granted;
    } else {
      const single = parsed.data as z.infer<typeof EventPayloadSchema>;
      eventsList = [single];
      if (single.consent_granted !== undefined) batchConsent = single.consent_granted;
    }

    const internalEmails = new Set(
      (process.env.INTERNAL_ADMIN_EMAILS || "techekora@gmail.com,prabhleen.kaur1306@gmail.com,aryann1217@gmail.com")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    const reqIp = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    const internalIps = new Set(
      (process.env.INTERNAL_ADMIN_IPS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );

    let accepted = 0;
    let deduplicated = 0;

    for (const evt of eventsList) {
      const consentGranted = Boolean(evt.consent_granted ?? batchConsent);
      if (!consentGranted && !STRICTLY_NECESSARY_EVENTS.has(evt.event_name)) {
        continue;
      }

      const isInternal =
        (evt.customer_id && internalEmails.has(evt.customer_id.toLowerCase())) ||
        Boolean(reqIp && internalIps.has(reqIp)) ||
        Boolean(evt.props?.is_internal);

      const eventUuid = toUuidOrDeterministic(evt.event_id);
      const tsIso = evt.ts && !Number.isNaN(Date.parse(evt.ts)) ? new Date(evt.ts).toISOString() : new Date().toISOString();
      const safeProps = sanitizeProps(evt.props);

      if (evt.event_name === "purchase" && evt.order_id) {
        const dup = await dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM events WHERE event_name = 'purchase' AND order_id = $1`,
          [evt.order_id]
        );
        if (Number(dup.rows[0]?.cnt || 0) > 0) {
          deduplicated++;
          continue;
        }
      }

      const ins = await dbQuery(
        `INSERT INTO events (
           event_id, ts, anonymous_id, session_id, customer_id, account_id, customer_type,
           event_name, product_id, order_id, page_path, device, utm, props,
           is_bot, is_internal, is_synthetic, consent_granted, event_version
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,FALSE,$15,$16,$17,'1.0')
         ON CONFLICT (event_id, ts) DO NOTHING`,
        [
          eventUuid,
          tsIso,
          evt.anonymous_id,
          evt.session_id,
          evt.customer_id || null,
          evt.account_id || null,
          evt.customer_type || "unknown",
          evt.event_name,
          evt.product_id || null,
          evt.order_id || null,
          evt.page_path || "/",
          evt.device || "unknown",
          JSON.stringify(evt.utm || {}),
          JSON.stringify(safeProps),
          Boolean(isInternal),
          Boolean(evt.is_synthetic),
          consentGranted,
        ]
      );

      if ((ins.rowCount || 0) > 0) {
        accepted++;
      } else {
        deduplicated++;
      }

      if (evt.customer_id && evt.anonymous_id) {
        await dbQuery(
          `INSERT INTO identity_links (anonymous_id, customer_id, account_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (anonymous_id, customer_id) DO NOTHING`,
          [evt.anonymous_id, evt.customer_id, evt.account_id || null]
        );
      }
    }

    return NextResponse.json({ ok: true, accepted, deduplicated }, { status: 202, headers });
  } catch (err: any) {
    console.error("[POST /api/v1/events/ingest]:", err);
    return NextResponse.json(
      { error: err?.message || "Event ingestion failed", code: "INGEST_ERROR" },
      { status: 500, headers }
    );
  }
}
