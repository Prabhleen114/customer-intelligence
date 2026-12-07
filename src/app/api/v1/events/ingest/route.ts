import { NextRequest } from "next/server";
import { handleIngestOptions, handleV1EventsIngest } from "@/lib/v1-handlers";

export const dynamic = "force-dynamic";

export async function OPTIONS(req: NextRequest) {
  return handleIngestOptions(req);
}

export async function POST(req: NextRequest) {
  return handleV1EventsIngest(req);
}
