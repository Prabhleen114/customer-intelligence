import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getCustomerBehaviourData } from "@/lib/data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sp = req.nextUrl.searchParams;
  const data = await getCustomerBehaviourData(
    (sp.get("period") as any) || "30d",
    (sp.get("segment") as any) || "all",
    sp.get("cause") || "all",
    sp.get("q") || "",
    false
  );
  return NextResponse.json(data);
}
