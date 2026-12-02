import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getOverviewData } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const period = (req.nextUrl.searchParams.get("period") as any) || "30d";
  const segment = (req.nextUrl.searchParams.get("segment") as any) || "all";
  const data = await getOverviewData(period, segment, false);
  return NextResponse.json(data);
}
