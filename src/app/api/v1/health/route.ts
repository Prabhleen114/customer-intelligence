import { handleHealthGet } from "@/lib/v1-handlers";

export const dynamic = "force-dynamic";

export async function GET() {
  return handleHealthGet();
}
