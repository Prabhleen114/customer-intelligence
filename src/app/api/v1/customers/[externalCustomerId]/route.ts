import { NextRequest } from "next/server";
import { handleV1CustomerPrivacyDelete } from "@/lib/v1-handlers";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ externalCustomerId: string }> }
) {
  const { externalCustomerId } = await context.params;
  return handleV1CustomerPrivacyDelete(req, decodeURIComponent(externalCustomerId));
}
