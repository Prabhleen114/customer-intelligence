import { NextRequest, NextResponse } from "next/server";
import { runScheduledAnalyticsPipeline } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const expectedSecret = process.env.CRON_SECRET;

  if (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await runScheduledAnalyticsPipeline(false);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
