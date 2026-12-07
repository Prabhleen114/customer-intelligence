import { NextRequest } from "next/server";
import { handleV1CatalogWebhook } from "@/lib/v1-handlers";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handleV1CatalogWebhook(req);
}
