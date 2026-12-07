import { NextRequest } from "next/server";
import { handleV1CustomerInsightsGet } from "@/lib/v1-handlers";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ externalCustomerId: string }> }
) {
  const { externalCustomerId } = await context.params;
  return handleV1CustomerInsightsGet(req, decodeURIComponent(externalCustomerId));
}
