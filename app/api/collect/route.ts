import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

const STRICTLY_NECESSARY_EVENTS = new Set(["client_error", "api_error", "server_error", "payment_fail"]);
const PROHIBITED_PII_KEYS = ["gstin", "gst_number", "phone", "mobile", "email", "address", "pan", "card_number"];

const EventPayloadSchema = z.object({
  event_id: z.string().uuid().or(z.string().min(8).max(64)),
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

const BatchSchema = z.union([
  EventPayloadSchema,
  z.array(EventPayloadSchema).max(50),
  z.object({
    events: z.array(EventPayloadSchema).max(50),
    consent_granted: z.boolean().optional(),
  }),
]);

function sanitizeProps(rawProps?: Record<string, any>): Record<string, any> {
  if (!rawProps || typeof rawProps !== "object") return {};
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawProps)) {
    const lower = k.toLowerCase();
    if (PROHIBITED_PII_KEYS.some((bad) => lower.includes(bad))) {
      continue;
    }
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

export async function POST(req: NextRequest) {
  try {
    const userAgent = req.headers.get("user-agent") || "";
    const isBot = /bot|crawler|spider|headless|crawl|slurp|facebookexternalhit|lighthouse|pingdom|uptime/i.test(
      userAgent
    );
    if (isBot) {
      return NextResponse.json({ success: true, dropped: "bot" });
    }

    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "DATABASE_URL is not configured — cannot persist events without PostgreSQL." },
        { status: 503 }
      );
    }

    const raw = await req.json();
    const parseResult = BatchSchema.safeParse(raw);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid event batch schema", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    let eventsList: z.infer<typeof EventPayloadSchema>[] = [];
    let batchConsent = false;
    if (Array.isArray(parseResult.data)) {
      eventsList = parseResult.data;
    } else if ("events" in parseResult.data && Array.isArray(parseResult.data.events)) {
      eventsList = parseResult.data.events;
      batchConsent = Boolean(parseResult.data.consent_granted);
    } else {
      const single = parseResult.data as z.infer<typeof EventPayloadSchema>;
      eventsList = [single];
      batchConsent = Boolean(single.consent_granted);
    }

    const internalEmails = new Set(
      (process.env.INTERNAL_ADMIN_EMAILS || "techekora@gmail.com,prabhleen.kaur1306@gmail.com,aryann1217@gmail.com")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    const internalIps = new Set(
      (process.env.INTERNAL_ADMIN_IPS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
    const reqIp = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();

    let accepted = 0;
    let skippedNoConsent = 0;

    for (const evt of eventsList) {
      const consentGranted = Boolean(evt.consent_granted ?? batchConsent);
      if (!consentGranted && !STRICTLY_NECESSARY_EVENTS.has(evt.event_name)) {
        skippedNoConsent++;
        continue;
      }

      const isInternal =
        (evt.customer_id && internalEmails.has(evt.customer_id.toLowerCase())) ||
        (reqIp && internalIps.has(reqIp));

      const eventUuid = toUuidOrDeterministic(evt.event_id);
      const tsIso = evt.ts && !Number.isNaN(Date.parse(evt.ts)) ? new Date(evt.ts).toISOString() : new Date().toISOString();
      const safeProps = sanitizeProps(evt.props);

      // Deduplicate purchase events on order_id if already present
      if (evt.event_name === "purchase" && evt.order_id) {
        const dup = await dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM events WHERE event_name = 'purchase' AND order_id = $1`,
          [evt.order_id]
        );
        if (Number(dup.rows[0]?.cnt || 0) > 0) {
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

      if ((ins.rowCount || 0) > 0) accepted++;

      if (evt.customer_id && evt.anonymous_id) {
        await dbQuery(
          `INSERT INTO identity_links (anonymous_id, customer_id, account_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (anonymous_id, customer_id) DO NOTHING`,
          [evt.anonymous_id, evt.customer_id, evt.account_id || null]
        );
      }
    }

    return NextResponse.json({
      success: true,
      processed: eventsList.length,
      accepted,
      skippedNoConsent,
    });
  } catch (err: any) {
    console.error("[POST /api/collect]:", err);
    return NextResponse.json({ error: err?.message || "Collector failure" }, { status: 500 });
  }
}
