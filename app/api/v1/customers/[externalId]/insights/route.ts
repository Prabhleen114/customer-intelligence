import { NextRequest, NextResponse } from "next/server";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";
import { verifyServiceRequest } from "@/lib/service-auth";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ externalId: string }> }
) {
  const auth = verifyServiceRequest(req, "");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error || "Unauthorized" }, { status: auth.status });
  }

  const { externalId } = await context.params;
  if (!externalId) {
    return NextResponse.json({ error: "externalId is required" }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }

  try {
    const featRes = await dbQuery<{
      customer_type: string;
      orders_total: number;
      lifetime_net_revenue: string;
      avg_order_value: string;
      last_order_at: string | null;
    }>(
      `SELECT customer_type, orders_total, lifetime_net_revenue::text, avg_order_value::text, last_order_at::text
       FROM customer_features
       WHERE visitor_key = $1
       LIMIT 1`,
      [externalId]
    );

    const flagsRes = await dbQuery<{
      flag: string;
      confidence: string;
      suggested_action: string;
    }>(
      `SELECT flag, confidence, suggested_action
       FROM customer_flags
       WHERE visitor_key = $1 AND resolved = FALSE
       ORDER BY last_updated_at DESC`,
      [externalId]
    );

    const feat = featRes.rows[0];
    return NextResponse.json({
      external_customer_id: externalId,
      segment: feat?.customer_type || "unknown",
      flags: flagsRes.rows || [],
      metrics: {
        orders_total: feat?.orders_total || 0,
        lifetime_net_revenue_inr: Number(feat?.lifetime_net_revenue || 0),
        avg_order_value_inr: Number(feat?.avg_order_value || 0),
        last_order_at: feat?.last_order_at || null,
      },
    });
  } catch (err: any) {
    console.error("[GET /api/v1/customers/[externalId]/insights]:", err);
    return NextResponse.json({ error: err?.message || "Failed to query customer insights" }, { status: 500 });
  }
}
