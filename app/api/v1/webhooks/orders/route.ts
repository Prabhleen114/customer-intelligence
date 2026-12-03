import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";
import { verifyServiceRequest } from "@/lib/service-auth";

export const dynamic = "force-dynamic";

const OrderWebhookSchema = z.object({
  idempotency_key: z.string().min(4).max(160),
  event_type: z.enum([
    "order.paid",
    "order.dispatched",
    "order.delivered",
    "order.cancelled",
    "order.refunded",
  ]),
  occurred_at: z.string().optional(),
  order: z.object({
    external_order_id: z.string().min(1).max(128),
    external_customer_id: z.string().max(128).nullable().optional(),
    external_seller_id: z.string().max(128).nullable().optional(),
    status: z.string().min(1).max(64),
    customer_type: z.enum(["b2b", "b2c", "unknown"]).optional().default("unknown"),
    currency: z.string().optional().default("INR"),
    total_inr: z.number().nonnegative(),
    gst_inr: z.number().nonnegative().optional().default(0),
    refund_inr: z.number().nonnegative().optional().default(0),
    gross_margin_inr: z.number().nullable().optional(),
    order_source: z.string().optional().default("website"),
    dispatched_at: z.string().nullable().optional(),
    cancel_reason: z.string().nullable().optional(),
    is_synthetic: z.boolean().optional().default(false),
    created_at: z.string().optional(),
    items: z
      .array(
        z.object({
          external_product_id: z.string(),
          external_seller_id: z.string().nullable().optional(),
          quantity: z.number().int().positive(),
          unit_price_inr: z.number().nonnegative(),
        })
      )
      .optional(),
  }),
});

function toDeterministicUuid(key: string): string {
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const auth = verifyServiceRequest(req, rawBody);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error || "Unauthorized" }, { status: auth.status });
    }

    if (!isDatabaseConfigured()) {
      return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody || "{}");
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = OrderWebhookSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid order webhook schema", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { idempotency_key, event_type, occurred_at, order } = parsed.data;
    const eventUuid = toDeterministicUuid(`order_webhook:${idempotency_key}`);
    const tsIso =
      occurred_at && !Number.isNaN(Date.parse(occurred_at))
        ? new Date(occurred_at).toISOString()
        : new Date().toISOString();

    const mappedEventName = event_type === "order.paid" ? "purchase" : event_type.replace(".", "_");
    const sessionId = `srv_${order.external_order_id}`;
    const anonymousId = `anon_srv_${order.external_customer_id || order.external_order_id}`;

    let deduplicated = 0;
    let accepted = 0;

    if (mappedEventName === "purchase") {
      const dup = await dbQuery<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM events WHERE event_name = 'purchase' AND order_id = $1`,
        [order.external_order_id]
      );
      if (Number(dup.rows[0]?.cnt || 0) > 0) {
        return NextResponse.json({ ok: true, accepted: 0, deduplicated: 1 }, { status: 200 });
      }
    }

    const ins = await dbQuery(
      `INSERT INTO events (
         event_id, ts, anonymous_id, session_id, customer_id, customer_type,
         event_name, order_id, page_path, device, props,
         is_bot, is_internal, is_synthetic, consent_granted, event_version
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'/api/v1/webhooks/orders','desktop',$9::jsonb,FALSE,FALSE,$10,TRUE,'1.0')
       ON CONFLICT (event_id, ts) DO NOTHING`,
      [
        eventUuid,
        tsIso,
        anonymousId,
        sessionId,
        order.external_customer_id || null,
        order.customer_type,
        mappedEventName,
        order.external_order_id,
        JSON.stringify({
          status: order.status,
          net_revenue: Math.max(0, order.total_inr - order.gst_inr - order.refund_inr),
          total_inr: order.total_inr,
          gst_inr: order.gst_inr,
          refund_inr: order.refund_inr,
          gross_margin_inr: order.gross_margin_inr ?? null,
          order_source: order.order_source,
          dispatched_at: order.dispatched_at ?? null,
          cancel_reason: order.cancel_reason ?? null,
          item_count: order.items?.length ?? 0,
        }),
        Boolean(order.is_synthetic),
      ]
    );

    if ((ins.rowCount || 0) > 0) accepted = 1;
    else deduplicated = 1;

    return NextResponse.json({ ok: true, accepted, deduplicated }, { status: 200 });
  } catch (err: any) {
    console.error("[POST /api/v1/webhooks/orders]:", err);
    return NextResponse.json({ error: err?.message || "Order webhook failed" }, { status: 500 });
  }
}
