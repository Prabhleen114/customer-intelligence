import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const prismaMock = vi.hoisted(() => ({
  cIEvent: {
    findMany: vi.fn(async () => []),
    createMany: vi.fn(async ({ data }: any) => ({ count: data.length })),
  },
  cIIdentityLink: {
    upsert: vi.fn(async () => ({})),
  },
}));

vi.mock("@/lib/db", () => ({ default: prismaMock, prisma: prismaMock }));

import { handleV1EventsIngest } from "@/lib/v1-handlers";

describe("Customer Intelligence Collector Contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CI_INGEST_PUBLIC_KEYS = "pub_test_key";
    process.env.CI_ALLOWED_ORIGINS = "https://ekorabazaar.in";
  });

  it("drops non-consented optional events and preserves strictly necessary payment events", async () => {
    const req = new NextRequest("http://localhost:3100/api/v1/events/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CI-Ingest-Key": "pub_test_key",
        Origin: "https://ekorabazaar.in",
      },
      body: JSON.stringify({
        consent_granted: false,
        events: [
          {
            event_id: "evt_opt_1",
            ts: "2026-12-08T10:00:00.000Z",
            anonymous_id: "anon_a",
            session_id: "ses_a",
            event_name: "page_view",
          },
          {
            event_id: "evt_req_1",
            ts: "2026-12-08T10:00:01.000Z",
            anonymous_id: "anon_a",
            session_id: "ses_a",
            event_name: "payment_fail",
          },
        ],
      }),
    });

    const res = await handleV1EventsIngest(req);
    expect(res.status).toBe(202);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, accepted: 1, deduplicated: 0 });
    expect(prismaMock.cIEvent.createMany).toHaveBeenCalledTimes(1);
    const inserted = (prismaMock.cIEvent.createMany as any).mock.calls[0][0].data;
    expect(inserted).toHaveLength(1);
    expect(inserted[0].eventId).toBe("evt_req_1");
  });
});
