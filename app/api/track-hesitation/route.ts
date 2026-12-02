import { NextRequest, NextResponse } from "next/server";
import { POST as collectPost } from "@/app/api/collect/route";

export const dynamic = "force-dynamic";

/**
 * Backwards-compatible alias forwarding hesitation beacons into the primary /api/collect endpoint.
 */
export async function POST(req: NextRequest) {
  return collectPost(req);
}
