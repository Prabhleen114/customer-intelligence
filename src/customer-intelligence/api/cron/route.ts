import { NextRequest, NextResponse } from "next/server";
import { runIntelligenceFlagJobs } from "@/customer-intelligence/lib/intelligence";
import { runAllIntelligenceCronJobs } from "@/customer-intelligence/lib/cron-jobs";
import { verifyCronSecret } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const flagsResult = await runIntelligenceFlagJobs();
    const ciRollupResult = await runAllIntelligenceCronJobs();

    console.log(
      `[Cron Intelligence] Completed at ${new Date().toISOString()} — flags: ${flagsResult.totalFlagsGenerated}, sessions: ${ciRollupResult.sessionizer.sessionsProcessed}, diagnosed: ${ciRollupResult.diagnosis.diagnosedCount}`
    );

    return NextResponse.json({
      success: true,
      runAt: new Date().toISOString(),
      flags: flagsResult,
      pipeline: ciRollupResult,
    });
  } catch (err: any) {
    console.error("[Cron Intelligence Error]:", err);
    return NextResponse.json(
      { error: err.message || "Cron job failed" },
      { status: 500 }
    );
  }
}
