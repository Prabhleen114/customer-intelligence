import { NextRequest, NextResponse } from "next/server";
import { recordAuditLog, requireAdmin } from "@/lib/auth";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let admin;
  try {
    admin = await requireAdmin(req);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
  }

  try {
    const body = await req.json();
    const visitorKey = String(body.visitor_key || body.userId || "").trim();
    const flag = String(body.flag || "").trim();
    if (!visitorKey || !flag) {
      return NextResponse.json({ error: "visitor_key and flag are required" }, { status: 400 });
    }
    await dbQuery(
      `UPDATE customer_flags SET resolved = TRUE, last_updated_at = NOW() WHERE visitor_key = $1 AND flag = $2`,
      [visitorKey, flag]
    );
    await recordAuditLog({
      adminEmail: admin.email,
      action: "resolve_customer_flag",
      target: `${visitorKey}:${flag}`,
    });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Resolve failed" }, { status: 500 });
  }
}
