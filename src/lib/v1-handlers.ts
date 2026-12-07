import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import {
  buildCorsHeaders,
  verifyIngestRequest,
  verifyServiceKey,
  verifyServiceWebhookRequest,
} from "@/lib/security";

export const TelemetryEventSchema = z.object({
  event_id: z.string().min(4).max(128),
  ts: z.string().min(4),
  anonymous_id: z.string().min(2).max(128),
  session_id: z.string().min(2).max(128),
  customer_id: z.string().max(128).nullable().optional(),
  account_id: z.string().max(128).nullable().optional(),
  customer_type: z.enum(["b2b", "b2c", "unknown"]).optional(),
  event_name: z.string().min(2).max(64),
  product_id: z.string().max(128).nullable().optional(),
  order_id: z.string().max(128).nullable().optional(),
  page_path: z.string().max(512).optional(),
  device: z.enum(["mobile", "desktop", "tablet", "unknown"]).optional(),
  utm: z.record(z.string(), z.unknown()).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  is_synthetic: z.boolean().optional().default(false),
  consent_granted: z.boolean().optional().default(true),
});

export const IngestBatchSchema = z.object({
  consent_granted: z.boolean().optional().default(true),
  events: z.array(TelemetryEventSchema).min(1).max(100),
});

export const OrderWebhookSchema = z.object({
  idempotency_key: z.string().min(4).max(160),
  event_type: z.enum([
    "order.created",
    "order.paid",
    "order.dispatched",
    "order.delivered",
    "order.cancelled",
    "order.refunded",
  ]),
  occurred_at: z.string().min(4),
  order: z.object({
    external_order_id: z.string().min(1).max(160),
    external_customer_id: z.string().max(160).nullable().optional(),
    external_seller_id: z.string().max(160).nullable().optional(),
    status: z.string().min(1).max(64),
    customer_type: z.enum(["b2b", "b2c", "unknown"]).optional(),
    currency: z.string().max(12).optional().default("INR"),
    total_inr: z.number(),
    gst_inr: z.number().optional().default(0),
    refund_inr: z.number().optional().default(0),
    gross_margin_inr: z.number().nullable().optional(),
    order_source: z.string().max(64).optional().default("website"),
    dispatched_at: z.string().nullable().optional(),
    cancel_reason: z.string().max(512).nullable().optional(),
    is_synthetic: z.boolean().optional().default(false),
    created_at: z.string().optional(),
    items: z
      .array(
        z.object({
          external_product_id: z.string().min(1).max(160),
          external_seller_id: z.string().max(160).nullable().optional(),
          quantity: z.number().int().min(1),
          unit_price_inr: z.number(),
        })
      )
      .optional(),
  }),
});

export const CustomerWebhookSchema = z.object({
  idempotency_key: z.string().min(4).max(160),
  event_type: z.enum(["customer.created", "customer.updated"]),
  occurred_at: z.string().min(4),
  customer: z.object({
    external_customer_id: z.string().min(1).max(160),
    email: z.string().max(254).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    name: z.string().max(200).nullable().optional(),
    business_name: z.string().max(200).nullable().optional(),
    city: z.string().max(120).nullable().optional(),
    state: z.string().max(120).nullable().optional(),
    role: z.string().max(40).optional().default("CUSTOMER"),
    is_internal: z.boolean().optional().default(false),
    created_at: z.string().optional(),
  }),
});

export const CatalogWebhookSchema = z.object({
  idempotency_key: z.string().min(4).max(160),
  event_type: z.enum(["catalog.product_upserted", "catalog.product_deleted"]),
  occurred_at: z.string().min(4),
  product: z.object({
    external_product_id: z.string().min(1).max(160),
    external_seller_id: z.string().max(160).nullable().optional(),
    seller_name: z.string().max(200).nullable().optional(),
    title: z.string().max(300).nullable().optional(),
    category: z.string().max(160).nullable().optional(),
    price_inr: z.number().nullable().optional(),
    stock: z.number().int().nullable().optional(),
    has_coa_doc: z.boolean().optional(),
    has_photos: z.boolean().optional(),
    is_active: z.boolean().optional().default(true),
  }),
});

const STRICTLY_NECESSARY_EVENTS = new Set([
  "payment_attempt",
  "payment_fail",
  "purchase",
  "api_error",
  "client_error",
]);

const COMPLETED_STATUSES = new Set([
  "PAID",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "COMPLETED",
]);

function apiError(
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>
) {
  return NextResponse.json(
    { ok: false, error: { code, message } },
    { status, headers }
  );
}

function parseIsoDateOrNull(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function handleHealthGet() {
  const timestamp = new Date().toISOString();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        ok: true,
        status: "ok",
        service: "customer-intelligence",
        db: "connected",
        timestamp,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        status: "degraded",
        service: "customer-intelligence",
        db: "unavailable",
        timestamp,
      },
      { status: 503 }
    );
  }
}

export async function handleIngestOptions(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: buildCorsHeaders(req.headers.get("origin")),
  });
}

export async function handleV1EventsIngest(req: NextRequest) {
  const corsHeaders = buildCorsHeaders(req.headers.get("origin"));
  const rawBody = await req.text();
  const auth = verifyIngestRequest(req, rawBody);
  if (!auth.ok) {
    return apiError(auth.status, auth.code || "UNAUTHORIZED", auth.message || "Unauthorized", corsHeaders);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.", corsHeaders);
  }

  const parsed = IngestBatchSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", "Invalid ingest batch payload.", corsHeaders);
  }

  const batchConsent = parsed.data.consent_granted !== false;
  const eligible = parsed.data.events.filter((evt) => {
    const evtConsent = evt.consent_granted !== false && batchConsent;
    return evtConsent || STRICTLY_NECESSARY_EVENTS.has(evt.event_name);
  });

  if (eligible.length === 0) {
    return NextResponse.json(
      { ok: true, accepted: 0, deduplicated: 0 },
      { status: 202, headers: corsHeaders }
    );
  }

  const candidateIds = eligible.map((e) => e.event_id);
  const existingRows = await prisma.cIEvent.findMany({
    where: { eventId: { in: candidateIds } },
    select: { eventId: true },
  });
  const existingSet = new Set(existingRows.map((r) => r.eventId));

  const internalEmails = new Set(
    (process.env.CI_INTERNAL_EMAILS || "prabhleen.kaur1306@gmail.com,aryann1217@gmail.com")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  const toInsert = [];
  const seenInBatch = new Set<string>();
  const links: Array<{ anonymousId: string; customerId: string }> = [];

  for (const evt of eligible) {
    if (existingSet.has(evt.event_id) || seenInBatch.has(evt.event_id)) {
      continue;
    }
    seenInBatch.add(evt.event_id);

    const parsedTs = parseIsoDateOrNull(evt.ts) || new Date();
    const isInternal =
      Boolean(evt.props && evt.props.is_internal === true) ||
      Boolean(evt.customer_id && internalEmails.has(evt.customer_id.toLowerCase()));

    toInsert.push({
      eventId: evt.event_id,
      ts: parsedTs,
      anonymousId: evt.anonymous_id,
      sessionId: evt.session_id,
      customerId: evt.customer_id || null,
      accountId: evt.account_id || null,
      customerType: evt.customer_type || null,
      eventName: evt.event_name,
      productId: evt.product_id || null,
      orderId: evt.order_id || null,
      pagePath: evt.page_path || "/",
      device: evt.device || "desktop",
      utm: (evt.utm as any) ?? undefined,
      props: (evt.props as any) ?? undefined,
      consentGranted: evt.consent_granted !== false && batchConsent,
      isBot: false,
      isInternal,
      isSynthetic: Boolean(evt.is_synthetic || evt.props?.is_synthetic),
    });

    if (evt.customer_id && evt.anonymous_id) {
      links.push({ anonymousId: evt.anonymous_id, customerId: evt.customer_id });
    }
  }

  let insertedCount = 0;
  if (toInsert.length > 0) {
    const result = await prisma.cIEvent.createMany({
      data: toInsert,
      skipDuplicates: true,
    });
    insertedCount = result.count;
  }

  if (links.length > 0) {
    await Promise.all(
      links.map((link) =>
        prisma.cIIdentityLink
          .upsert({
            where: {
              anonymousId_customerId: {
                anonymousId: link.anonymousId,
                customerId: link.customerId,
              },
            },
            create: {
              anonymousId: link.anonymousId,
              customerId: link.customerId,
            },
            update: {},
          })
          .catch(() => {})
      )
    );
  }

  return NextResponse.json(
    {
      ok: true,
      accepted: insertedCount,
      deduplicated: eligible.length - insertedCount,
    },
    { status: 202, headers: corsHeaders }
  );
}

export async function handleV1OrdersWebhook(req: NextRequest) {
  const rawBody = await req.text();
  const auth = verifyServiceWebhookRequest(req, rawBody);
  if (!auth.ok) {
    return apiError(auth.status, auth.code || "UNAUTHORIZED", auth.message || "Unauthorized");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = OrderWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", "Invalid order webhook payload.");
  }

  const { idempotency_key, event_type, occurred_at, order } = parsed.data;
  const occurredAtDate = parseIsoDateOrNull(occurred_at);
  if (!occurredAtDate) {
    return apiError(400, "INVALID_TIMESTAMP", "occurred_at must be a valid ISO-8601 timestamp.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingDelivery = await tx.cIWebhookDelivery.findUnique({
      where: { idempotencyKey: idempotency_key },
    });
    if (existingDelivery) {
      return {
        ok: true,
        applied: false,
        deduplicated: true,
        stale: false,
        reason: "already_processed",
      };
    }

    const existingOrder = await tx.cIOrder.findUnique({
      where: { externalOrderId: order.external_order_id },
      select: { lastOccurredAt: true },
    });

    await tx.cIWebhookDelivery.create({
      data: {
        idempotencyKey: idempotency_key,
        eventType: event_type,
        occurredAt: occurredAtDate,
      },
    });

    if (existingOrder && occurredAtDate.getTime() < existingOrder.lastOccurredAt.getTime()) {
      return {
        ok: true,
        applied: false,
        deduplicated: false,
        stale: true,
        reason: "stale_occurred_at",
      };
    }

    const createdAtDate = parseIsoDateOrNull(order.created_at) || occurredAtDate;
    const dispatchedAtDate = parseIsoDateOrNull(order.dispatched_at);

    await tx.cIOrder.upsert({
      where: { externalOrderId: order.external_order_id },
      create: {
        externalOrderId: order.external_order_id,
        externalCustomerId: order.external_customer_id ?? null,
        externalSellerId: order.external_seller_id ?? null,
        status: order.status,
        customerType: order.customer_type ?? null,
        currency: order.currency || "INR",
        totalInr: order.total_inr,
        gstInr: order.gst_inr ?? 0,
        refundInr: order.refund_inr ?? 0,
        grossMarginInr: order.gross_margin_inr ?? null,
        orderSource: order.order_source || "website",
        dispatchedAt: dispatchedAtDate,
        cancelReason: order.cancel_reason ?? null,
        isSynthetic: Boolean(order.is_synthetic),
        lastOccurredAt: occurredAtDate,
        createdAt: createdAtDate,
      },
      update: {
        externalCustomerId: order.external_customer_id ?? undefined,
        externalSellerId: order.external_seller_id ?? undefined,
        status: order.status,
        customerType: order.customer_type ?? undefined,
        currency: order.currency || "INR",
        totalInr: order.total_inr,
        gstInr: order.gst_inr ?? undefined,
        refundInr: order.refund_inr ?? undefined,
        grossMarginInr: order.gross_margin_inr ?? undefined,
        orderSource: order.order_source || undefined,
        dispatchedAt: dispatchedAtDate ?? undefined,
        cancelReason: order.cancel_reason ?? undefined,
        isSynthetic: Boolean(order.is_synthetic),
        lastOccurredAt: occurredAtDate,
      },
    });

    if (Array.isArray(order.items)) {
      await tx.cIOrderItem.deleteMany({
        where: { externalOrderId: order.external_order_id },
      });
      if (order.items.length > 0) {
        await tx.cIOrderItem.createMany({
          data: order.items.map((item) => ({
            externalOrderId: order.external_order_id,
            externalProductId: item.external_product_id,
            externalSellerId: item.external_seller_id ?? order.external_seller_id ?? null,
            quantity: item.quantity,
            unitPriceInr: item.unit_price_inr,
          })),
        });
      }
    }

    return {
      ok: true,
      applied: true,
      deduplicated: false,
      stale: false,
    };
  });

  return NextResponse.json(result, { status: 202 });
}

export async function handleV1CustomersWebhook(req: NextRequest) {
  const rawBody = await req.text();
  const auth = verifyServiceWebhookRequest(req, rawBody);
  if (!auth.ok) {
    return apiError(auth.status, auth.code || "UNAUTHORIZED", auth.message || "Unauthorized");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = CustomerWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", "Invalid customer webhook payload.");
  }

  const { idempotency_key, event_type, occurred_at, customer } = parsed.data;
  const occurredAtDate = parseIsoDateOrNull(occurred_at);
  if (!occurredAtDate) {
    return apiError(400, "INVALID_TIMESTAMP", "occurred_at must be a valid ISO-8601 timestamp.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingDelivery = await tx.cIWebhookDelivery.findUnique({
      where: { idempotencyKey: idempotency_key },
    });
    if (existingDelivery) {
      return {
        ok: true,
        applied: false,
        deduplicated: true,
        stale: false,
        reason: "already_processed",
      };
    }

    const existingCustomer = await tx.cICustomer.findUnique({
      where: { externalCustomerId: customer.external_customer_id },
      select: { lastOccurredAt: true, deletedAt: true },
    });

    await tx.cIWebhookDelivery.create({
      data: {
        idempotencyKey: idempotency_key,
        eventType: event_type,
        occurredAt: occurredAtDate,
      },
    });

    if (
      existingCustomer?.lastOccurredAt &&
      occurredAtDate.getTime() < existingCustomer.lastOccurredAt.getTime()
    ) {
      return {
        ok: true,
        applied: false,
        deduplicated: false,
        stale: true,
        reason: "stale_occurred_at",
      };
    }

    const createdAtDate = parseIsoDateOrNull(customer.created_at) || occurredAtDate;
    await tx.cICustomer.upsert({
      where: { externalCustomerId: customer.external_customer_id },
      create: {
        externalCustomerId: customer.external_customer_id,
        email: customer.email ?? null,
        phone: customer.phone ?? null,
        name: customer.name ?? null,
        businessName: customer.business_name ?? null,
        city: customer.city ?? null,
        state: customer.state ?? null,
        role: customer.role || "CUSTOMER",
        isInternal: Boolean(customer.is_internal),
        lastOccurredAt: occurredAtDate,
        createdAt: createdAtDate,
      },
      update: {
        email: customer.email ?? undefined,
        phone: customer.phone ?? undefined,
        name: customer.name ?? undefined,
        businessName: customer.business_name ?? undefined,
        city: customer.city ?? undefined,
        state: customer.state ?? undefined,
        role: customer.role || undefined,
        isInternal: customer.is_internal ?? undefined,
        lastOccurredAt: occurredAtDate,
        deletedAt: null,
      },
    });

    return {
      ok: true,
      applied: true,
      deduplicated: false,
      stale: false,
    };
  });

  return NextResponse.json(result, { status: 202 });
}

export async function handleV1CatalogWebhook(req: NextRequest) {
  const rawBody = await req.text();
  const auth = verifyServiceWebhookRequest(req, rawBody);
  if (!auth.ok) {
    return apiError(auth.status, auth.code || "UNAUTHORIZED", auth.message || "Unauthorized");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return apiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = CatalogWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "VALIDATION_ERROR", "Invalid catalog webhook payload.");
  }

  const { idempotency_key, event_type, occurred_at, product } = parsed.data;
  const occurredAtDate = parseIsoDateOrNull(occurred_at);
  if (!occurredAtDate) {
    return apiError(400, "INVALID_TIMESTAMP", "occurred_at must be a valid ISO-8601 timestamp.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingDelivery = await tx.cIWebhookDelivery.findUnique({
      where: { idempotencyKey: idempotency_key },
    });
    if (existingDelivery) {
      return {
        ok: true,
        applied: false,
        deduplicated: true,
        stale: false,
        reason: "already_processed",
      };
    }

    const existingItem = await tx.cICatalogItem.findUnique({
      where: { externalProductId: product.external_product_id },
      select: { lastOccurredAt: true },
    });

    await tx.cIWebhookDelivery.create({
      data: {
        idempotencyKey: idempotency_key,
        eventType: event_type,
        occurredAt: occurredAtDate,
      },
    });

    if (
      existingItem?.lastOccurredAt &&
      occurredAtDate.getTime() < existingItem.lastOccurredAt.getTime()
    ) {
      return {
        ok: true,
        applied: false,
        deduplicated: false,
        stale: true,
        reason: "stale_occurred_at",
      };
    }

    const isActive = event_type === "catalog.product_deleted" ? false : product.is_active !== false;

    await tx.cICatalogItem.upsert({
      where: { externalProductId: product.external_product_id },
      create: {
        externalProductId: product.external_product_id,
        externalSellerId: product.external_seller_id ?? null,
        sellerName: product.seller_name ?? null,
        title: product.title ?? null,
        category: product.category ?? null,
        priceInr: product.price_inr ?? null,
        stock: product.stock ?? null,
        hasCoaDoc: Boolean(product.has_coa_doc),
        hasPhotos: Boolean(product.has_photos),
        isActive,
        lastOccurredAt: occurredAtDate,
      },
      update: {
        externalSellerId: product.external_seller_id ?? undefined,
        sellerName: product.seller_name ?? undefined,
        title: product.title ?? undefined,
        category: product.category ?? undefined,
        priceInr: product.price_inr ?? undefined,
        stock: product.stock ?? undefined,
        hasCoaDoc: product.has_coa_doc ?? undefined,
        hasPhotos: product.has_photos ?? undefined,
        isActive,
        lastOccurredAt: occurredAtDate,
      },
    });

    if (product.external_seller_id) {
      await tx.cISupplierHealth.upsert({
        where: {
          sellerId_productId: {
            sellerId: product.external_seller_id,
            productId: product.external_product_id,
          },
        },
        create: {
          sellerId: product.external_seller_id,
          productId: product.external_product_id,
          avgDispatchDays: 2,
          cancelRate: 0,
          stockoutDays30d: product.stock === 0 ? 1 : 0,
          isFlagged: false,
          hasCoaDoc: Boolean(product.has_coa_doc),
          listingScore: product.has_photos && product.has_coa_doc ? 100 : product.has_photos ? 75 : 50,
          updatedAt: occurredAtDate,
        },
        update: {
          hasCoaDoc: product.has_coa_doc ?? undefined,
          updatedAt: occurredAtDate,
        },
      });
    }

    return {
      ok: true,
      applied: true,
      deduplicated: false,
      stale: false,
    };
  });

  return NextResponse.json(result, { status: 202 });
}

export async function handleV1CustomerInsightsGet(
  req: NextRequest,
  externalCustomerId: string
) {
  if (!verifyServiceKey(req)) {
    return apiError(401, "UNAUTHORIZED", "Invalid or missing service API key.");
  }

  const [customer, orders, flags] = await Promise.all([
    prisma.cICustomer.findUnique({
      where: { externalCustomerId },
      select: { externalCustomerId: true, deletedAt: true },
    }),
    prisma.cIOrder.findMany({
      where: {
        externalCustomerId,
        isSynthetic: false,
      },
      orderBy: { createdAt: "desc" },
      select: {
        status: true,
        totalInr: true,
        refundInr: true,
        createdAt: true,
      },
    }),
    prisma.cICustomerFlag.findMany({
      where: { customerId: externalCustomerId, resolved: false },
      orderBy: { lastUpdatedAt: "desc" },
    }),
  ]);

  if ((!customer || customer.deletedAt) && orders.length === 0 && flags.length === 0) {
    return apiError(404, "NOT_FOUND", "Customer not found.");
  }

  const eligibleOrders = orders.filter((o) =>
    COMPLETED_STATUSES.has(String(o.status).toUpperCase())
  );
  const ordersTotal = eligibleOrders.length;
  const lifetimeNetRevenueInr = eligibleOrders.reduce(
    (sum, o) => sum + Math.max(0, Number(o.totalInr || 0) - Number(o.refundInr || 0)),
    0
  );
  const avgOrderValueInr = ordersTotal > 0 ? lifetimeNetRevenueInr / ordersTotal : 0;
  const lastOrderAt = eligibleOrders[0]?.createdAt ?? null;

  let segment = "Never Purchased";
  if (ordersTotal > 0 && lastOrderAt) {
    const recencyDays = Math.floor((Date.now() - lastOrderAt.getTime()) / (1000 * 3600 * 24));
    if (recencyDays > 90) segment = "Inactive";
    else if (recencyDays > 60) segment = "At Risk";
    else if (ordersTotal >= 2) segment = "Repeat Buyer";
    else segment = "First-Time Buyer";
  }

  return NextResponse.json({
    external_customer_id: externalCustomerId,
    segment,
    flags: flags.map((f) => ({
      flag: f.flag,
      confidence: Array.isArray(f.evidence) ? "high" : "medium",
      suggested_action: f.flag.replace(/_/g, " "),
    })),
    metrics: {
      orders_total: ordersTotal,
      lifetime_net_revenue_inr: Math.round(lifetimeNetRevenueInr * 100) / 100,
      avg_order_value_inr: Math.round(avgOrderValueInr * 100) / 100,
      last_order_at: lastOrderAt ? lastOrderAt.toISOString() : null,
    },
  });
}

export async function handleV1CustomerPrivacyDelete(
  req: NextRequest,
  externalCustomerId: string
) {
  const rawBody = await req.text();
  const auth = verifyServiceWebhookRequest(req, rawBody);
  if (!auth.ok) {
    return apiError(auth.status, auth.code || "UNAUTHORIZED", auth.message || "Unauthorized");
  }

  const purged = await prisma.$transaction(async (tx) => {
    const delCustomers = await tx.cICustomer.deleteMany({
      where: { externalCustomerId },
    });
    const delFlags = await tx.cICustomerFlag.deleteMany({
      where: { customerId: externalCustomerId },
    });
    const delLinks = await tx.cIIdentityLink.deleteMany({
      where: { customerId: externalCustomerId },
    });
    const delFeatures = await tx.cICustomerFeature.deleteMany({
      where: { visitorKey: externalCustomerId },
    });
    const anonOrders = await tx.cIOrder.updateMany({
      where: { externalCustomerId },
      data: { externalCustomerId: null },
    });
    const anonEvents = await tx.cIEvent.updateMany({
      where: { customerId: externalCustomerId },
      data: { customerId: null },
    });
    await tx.cISession.updateMany({
      where: { visitorKey: externalCustomerId },
      data: { visitorKey: `anon_deleted_${Date.now()}` },
    });
    await tx.cIAction.updateMany({
      where: { visitorKey: externalCustomerId },
      data: { visitorKey: `anon_deleted_${Date.now()}` },
    });

    return {
      customers: delCustomers.count,
      flags: delFlags.count,
      identity_links: delLinks.count,
      features: delFeatures.count,
      anonymized_orders: anonOrders.count,
      anonymized_events: anonEvents.count,
    };
  });

  return NextResponse.json({
    ok: true,
    deleted_customer_id: externalCustomerId,
    purged_records: purged,
  });
}
