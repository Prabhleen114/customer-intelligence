import { NextRequest, NextResponse } from "next/server";
import { runScheduledAnalyticsPipeline } from "@/lib/jobs";
import { verifyServiceRequest } from "@/lib/service-auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization") || "";
  const expectedCron = (process.env.CRON_SECRET || "").trim();
  const cronOk = Boolean(expectedCron && authHeader === `Bearer ${expectedCron}`);

  if (!cronOk) {
    const svc = verifyServiceRequest(req, "");
    if (!svc.ok) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const result = await runScheduledAnalyticsPipeline(false);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
