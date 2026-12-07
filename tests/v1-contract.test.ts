import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { computeHmacSignature } from "@/lib/security";

const { mockState, prismaMock } = vi.hoisted(() => {
  const mockState = {
    deliveries: new Map<string, { idempotencyKey: string; eventType: string; occurredAt: Date }>(),
    customers: new Map<string, any>(),
    orders: new Map<string, any>(),
    catalog: new Map<string, any>(),
    events: new Map<string, any>(),
    links: new Set<string>(),
    flags: new Map<string, any>(),
    supplierHealth: new Map<string, any>(),
  };

  const prismaMock: any = {
    $queryRaw: vi.fn(async () => [{ "?column?": 1 }]),
    $transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn(prismaMock)),
    cIWebhookDelivery: {
      findUnique: vi.fn(async ({ where }: any) => mockState.deliveries.get(where.idempotencyKey) || null),
      create: vi.fn(async ({ data }: any) => {
        mockState.deliveries.set(data.idempotencyKey, data);
        return data;
      }),
    },
    cICustomer: {
      findUnique: vi.fn(async ({ where }: any) => mockState.customers.get(where.externalCustomerId) || null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = mockState.customers.get(where.externalCustomerId);
        const next = existing ? { ...existing, ...update } : { ...create };
        mockState.customers.set(where.externalCustomerId, next);
        return next;
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const existed = mockState.customers.delete(where.externalCustomerId);
        return { count: existed ? 1 : 0 };
      }),
    },
    cIOrder: {
      findUnique: vi.fn(async ({ where }: any) => mockState.orders.get(where.externalOrderId) || null),
      findMany: vi.fn(async ({ where }: any) =>
        Array.from(mockState.orders.values()).filter(
          (o) => !where?.externalCustomerId || o.externalCustomerId === where.externalCustomerId
        )
      ),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = mockState.orders.get(where.externalOrderId);
        const next = existing ? { ...existing, ...update } : { ...create };
        mockState.orders.set(where.externalOrderId, next);
        return next;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const [k, o] of mockState.orders) {
          if (o.externalCustomerId === where.externalCustomerId) {
            mockState.orders.set(k, { ...o, ...data });
            count++;
          }
        }
        return { count };
      }),
    },
    cIOrderItem: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      createMany: vi.fn(async () => ({ count: 0 })),
    },
    cICatalogItem: {
      findUnique: vi.fn(async ({ where }: any) => mockState.catalog.get(where.externalProductId) || null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = mockState.catalog.get(where.externalProductId);
        const next = existing ? { ...existing, ...update } : { ...create };
        mockState.catalog.set(where.externalProductId, next);
        return next;
      }),
    },
    cISupplierHealth: {
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const k = `${where.sellerId_productId.sellerId}:${where.sellerId_productId.productId}`;
        const existing = mockState.supplierHealth.get(k);
        const next = existing ? { ...existing, ...update } : { ...create };
        mockState.supplierHealth.set(k, next);
        return next;
      }),
    },
    cIEvent: {
      findMany: vi.fn(async ({ where }: any) => {
        const ids: string[] = where?.eventId?.in || [];
        return ids.filter((id) => mockState.events.has(id)).map((id) => ({ eventId: id }));
      }),
      createMany: vi.fn(async ({ data }: any) => {
        let count = 0;
        for (const row of data) {
          if (!mockState.events.has(row.eventId)) {
            mockState.events.set(row.eventId, row);
            count++;
          }
        }
        return { count };
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const [k, e] of mockState.events) {
          if (e.customerId === where.customerId) {
            mockState.events.set(k, { ...e, ...data });
            count++;
          }
        }
        return { count };
      }),
    },
    cIIdentityLink: {
      upsert: vi.fn(async ({ where }: any) => {
        mockState.links.add(`${where.anonymousId_customerId.anonymousId}:${where.anonymousId_customerId.customerId}`);
        return {};
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (const k of Array.from(mockState.links)) {
          if (k.endsWith(`:${where.customerId}`)) {
            mockState.links.delete(k);
            count++;
          }
        }
        return { count };
      }),
    },
    cICustomerFlag: {
      findMany: vi.fn(async ({ where }: any) =>
        Array.from(mockState.flags.values()).filter((f) => f.customerId === where.customerId && !f.resolved)
      ),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (const [k, f] of mockState.flags) {
          if (f.customerId === where.customerId) {
            mockState.flags.delete(k);
            count++;
          }
        }
        return { count };
      }),
    },
    cICustomerFeature: {
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    cISession: {
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    cIAction: {
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  };
  return { mockState, prismaMock };
});

vi.mock("@/lib/db", () => ({
  default: prismaMock,
  prisma: prismaMock,
}));

import {
  handleHealthGet,
  handleV1CatalogWebhook,
  handleV1CustomerInsightsGet,
  handleV1CustomerPrivacyDelete,
  handleV1CustomersWebhook,
  handleV1EventsIngest,
  handleV1OrdersWebhook,
} from "@/lib/v1-handlers";

function makeSignedReq(
  url: string,
  method: string,
  bodyObj?: unknown,
  opts: { apiKey?: string; secret?: string; tsSec?: string; headers?: Record<string, string> } = {}
) {
  const rawBody = bodyObj !== undefined ? JSON.stringify(bodyObj) : "";
  const ts = opts.tsSec || String(Math.floor(Date.now() / 1000));
  const apiKey = opts.apiKey ?? "key_current";
  const secret = opts.secret ?? "sec_current";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(secret
      ? {
          "X-Signature-Timestamp": ts,
          "X-Signature": computeHmacSignature(secret, ts, rawBody),
        }
      : {}),
    ...opts.headers,
  };

  return new NextRequest(url, {
    method,
    headers,
    body: method === "GET" ? undefined : rawBody,
  });
}

describe("Customer Intelligence OpenAPI v1 Contract", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    mockState.deliveries.clear();
    mockState.customers.clear();
    mockState.orders.clear();
    mockState.catalog.clear();
    mockState.events.clear();
    mockState.links.clear();
    mockState.flags.clear();
    mockState.supplierHealth.clear();
    vi.clearAllMocks();

    process.env.CI_SERVICE_API_KEYS = "key_current,key_previous";
    process.env.CI_WEBHOOK_SECRETS = "sec_current,sec_previous";
    process.env.CI_INGEST_PUBLIC_KEYS = "pub_ingest_1";
    process.env.CI_ALLOWED_ORIGINS = "https://ekorabazaar.in";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("exposes GET /api/v1/health with 200 healthy and 503 degraded", async () => {
    const okRes = await handleHealthGet();
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({ ok: true, status: "ok", db: "connected" });

    prismaMock.$queryRaw.mockRejectedValueOnce(new Error("DB down"));
    const failRes = await handleHealthGet();
    expect(failRes.status).toBe(503);
    expect(await failRes.json()).toMatchObject({ ok: false, status: "degraded", db: "unavailable" });
  });

  it("supports API key & HMAC rotation and rejects expired replay signatures", async () => {
    const payload = {
      idempotency_key: "cust:u1:1",
      event_type: "customer.created",
      occurred_at: "2026-12-08T00:00:00.000Z",
      customer: { external_customer_id: "u1", email: "maker@example.com", name: "Riya" },
    };

    // Rotated previous key & previous secret succeed cleanly
    const prevKeyRes = await handleV1CustomersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/customers", "POST", payload, {
        apiKey: "key_previous",
        secret: "sec_previous",
      })
    );
    expect(prevKeyRes.status).toBe(202);
    expect(await prevKeyRes.json()).toMatchObject({ ok: true, applied: true, stale: false });

    // Expired timestamp (>300s) is rejected
    const expiredTs = String(Math.floor(Date.now() / 1000) - 600);
    const expiredRes = await handleV1CustomersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/customers", "POST", payload, {
        tsSec: expiredTs,
      })
    );
    expect(expiredRes.status).toBe(401);
  });

  it("rejects stale order and customer updates based on occurred_at", async () => {
    const newerOrder = {
      idempotency_key: "ord.delivered:o1:t2",
      event_type: "order.delivered",
      occurred_at: "2026-12-08T10:00:00.000Z",
      order: {
        external_order_id: "o1",
        external_customer_id: "u1",
        status: "DELIVERED",
        total_inr: 2400,
      },
    };
    const r1 = await handleV1OrdersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/orders", "POST", newerOrder)
    );
    expect(r1.status).toBe(202);
    expect(await r1.json()).toMatchObject({ ok: true, applied: true, stale: false });

    // Older webhook arrives out of order -> acknowledged but NOT applied
    const staleOrder = {
      idempotency_key: "ord.paid:o1:t1",
      event_type: "order.paid",
      occurred_at: "2026-12-08T09:00:00.000Z",
      order: {
        external_order_id: "o1",
        external_customer_id: "u1",
        status: "PAID",
        total_inr: 2400,
      },
    };
    const r2 = await handleV1OrdersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/orders", "POST", staleOrder)
    );
    expect(r2.status).toBe(202);
    expect(await r2.json()).toMatchObject({
      ok: true,
      applied: false,
      stale: true,
      reason: "stale_occurred_at",
    });
    expect(mockState.orders.get("o1").status).toBe("DELIVERED");
  });

  it("supports catalog webhook and batch ingest deduplication + origin check", async () => {
    const catRes = await handleV1CatalogWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/catalog", "POST", {
        idempotency_key: "cat:p1:1",
        event_type: "catalog.product_upserted",
        occurred_at: "2026-12-08T11:00:00.000Z",
        product: {
          external_product_id: "p1",
          external_seller_id: "s1",
          title: "Soy Wax 464",
          has_coa_doc: true,
          has_photos: true,
        },
      })
    );
    expect(catRes.status).toBe(202);
    expect(mockState.catalog.get("p1")).toMatchObject({ hasCoaDoc: true });

    // Untrusted Origin with browser key returns 403
    const badOriginReq = new NextRequest("http://localhost:3100/api/v1/events/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CI-Ingest-Key": "pub_ingest_1",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({
        events: [
          {
            event_id: "evt_1001",
            ts: "2026-12-08T11:05:00.000Z",
            anonymous_id: "anon_1",
            session_id: "ses_1",
            event_name: "page_view",
          },
        ],
      }),
    });
    const blocked = await handleV1EventsIngest(badOriginReq);
    expect(blocked.status).toBe(403);

    // Valid browser origin + key accepts and deduplicates on retry
    const goodBody = {
      events: [
        {
          event_id: "evt_1001",
          ts: "2026-12-08T11:05:00.000Z",
          anonymous_id: "anon_1",
          session_id: "ses_1",
          customer_id: "u1",
          event_name: "view_item",
        },
      ],
    };
    const makeBrowserReq = () =>
      new NextRequest("http://localhost:3100/api/v1/events/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CI-Ingest-Key": "pub_ingest_1",
          Origin: "https://ekorabazaar.in",
        },
        body: JSON.stringify(goodBody),
      });

    const ing1 = await handleV1EventsIngest(makeBrowserReq());
    expect(ing1.status).toBe(202);
    expect(await ing1.json()).toMatchObject({ ok: true, accepted: 1, deduplicated: 0 });

    const ing2 = await handleV1EventsIngest(makeBrowserReq());
    expect(ing2.status).toBe(202);
    expect(await ing2.json()).toMatchObject({ ok: true, accepted: 0, deduplicated: 1 });
  });

  it("returns customer insights and handles privacy deletion cleanly", async () => {
    await handleV1CustomersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/customers", "POST", {
        idempotency_key: "cust:u_del:1",
        event_type: "customer.created",
        occurred_at: "2026-12-08T08:00:00.000Z",
        customer: { external_customer_id: "u_del", email: "erase@example.com", name: "Erase Me" },
      })
    );
    await handleV1OrdersWebhook(
      makeSignedReq("http://localhost:3100/api/v1/webhooks/orders", "POST", {
        idempotency_key: "ord:o_del:1",
        event_type: "order.paid",
        occurred_at: "2026-12-08T08:05:00.000Z",
        order: { external_order_id: "o_del", external_customer_id: "u_del", status: "PAID", total_inr: 1500 },
      })
    );

    const insightsRes = await handleV1CustomerInsightsGet(
      makeSignedReq("http://localhost:3100/api/v1/customers/u_del/insights", "GET", undefined, {
        secret: "",
      }),
      "u_del"
    );
    expect(insightsRes.status).toBe(200);
    expect(await insightsRes.json()).toMatchObject({
      external_customer_id: "u_del",
      segment: "First-Time Buyer",
      metrics: { orders_total: 1, lifetime_net_revenue_inr: 1500 },
    });

    const delRes = await handleV1CustomerPrivacyDelete(
      makeSignedReq("http://localhost:3100/api/v1/customers/u_del", "DELETE"),
      "u_del"
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toMatchObject({
      ok: true,
      deleted_customer_id: "u_del",
      purged_records: { customers: 1, anonymized_orders: 1 },
    });

    const afterDeleteRes = await handleV1CustomerInsightsGet(
      makeSignedReq("http://localhost:3100/api/v1/customers/u_del/insights", "GET", undefined, {
        secret: "",
      }),
      "u_del"
    );
    expect(afterDeleteRes.status).toBe(404);
  });
});
