import { NextRequest, NextResponse } from "next/server";
import {
  authenticateAdminLogin,
  claimFirstRunAdmin,
  extractBearerToken,
  getAuthBootstrapStatus,
  recordAuditLog,
  verifyAdminToken,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const token = extractBearerToken(req);
    const session = verifyAdminToken(token);
    const bootstrap = await getAuthBootstrapStatus();

    return NextResponse.json({
      authenticated: Boolean(session),
      session: session ? { email: session.email, role: session.role, mfaVerified: session.mfaVerified } : null,
      ...bootstrap,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Auth status check failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action;
    const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null;

    if (action === "claim") {
      const result = await claimFirstRunAdmin({
        email: String(body.email || ""),
        password: String(body.password || ""),
      });
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      await recordAuditLog({
        adminEmail: String(body.email || ""),
        action: "admin_first_run_claim",
        details: { mfaEnabled: false },
        ip,
      });
      return NextResponse.json({ success: true, token: result.token });
    }

    if (action === "login") {
      const result = await authenticateAdminLogin({
        email: String(body.email || ""),
        password: String(body.password || ""),
      });
      if (!result.ok) {
        await recordAuditLog({
          adminEmail: String(body.email || "unknown"),
          action: "admin_login_failed",
          details: { reason: result.error },
          ip,
        });
        return NextResponse.json({ error: result.error }, { status: 401 });
      }
      await recordAuditLog({
        adminEmail: String(body.email || ""),
        action: "admin_login_success",
        details: { mfa: false },
        ip,
      });
      return NextResponse.json({ success: true, token: result.token });
    }

    if (action === "logout") {
      const session = verifyAdminToken(extractBearerToken(req));
      if (session) {
        await recordAuditLog({
          adminEmail: session.email,
          action: "admin_logout",
          ip,
        });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown auth action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Authentication failed" }, { status: 500 });
  }
}
