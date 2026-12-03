import { NextResponse } from "next/server";
import { isDatabaseConfigured, testDatabaseConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isDatabaseConfigured();
  if (!configured) {
    return NextResponse.json({
      status: "degraded",
      service: "customer-intelligence",
      version: "1.0.0",
      dbConnected: false,
      timestamp: new Date().toISOString(),
    });
  }

  const status = await testDatabaseConnection();
  return NextResponse.json({
    status: status.reachable ? "ok" : "degraded",
    service: "customer-intelligence",
    version: "1.0.0",
    dbConnected: status.reachable,
    latencyMs: status.latencyMs,
    missingAnalyticsTables: status.missingAnalyticsTables || [],
    timestamp: new Date().toISOString(),
  });
}
