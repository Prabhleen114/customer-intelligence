import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import prisma from "@/lib/db";

const SESSION_COOKIE = "ci_admin_session";

function getJwtSecretBytes(): Uint8Array {
  const raw = process.env.CI_JWT_SECRET?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("CRITICAL CONFIG ERROR: CI_JWT_SECRET is required in production.");
    }
    return new TextEncoder().encode("ci-dev-only-jwt-secret-change-me");
  }
  return new TextEncoder().encode(raw);
}

export interface CISessionPayload {
  userId: string;
  email: string;
  role: string;
  name?: string | null;
}

export async function signAdminToken(payload: CISessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getJwtSecretBytes());
}

export async function verifyAdminToken(token: string): Promise<CISessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes());
    if (!payload.userId || !payload.email) return null;
    return {
      userId: String(payload.userId),
      email: String(payload.email),
      role: String(payload.role || "ADMIN"),
      name: payload.name ? String(payload.name) : null,
    };
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<CISessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const decoded = await verifyAdminToken(token);
    if (!decoded) return null;
    const user = await prisma.cIAdminUser.findUnique({
      where: { id: decoded.userId },
      select: { id: true, email: true, role: true, name: true, active: true },
    });
    if (!user || !user.active) return null;
    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    };
  } catch {
    return null;
  }
}

export async function requireAdmin(): Promise<CISessionPayload> {
  const session = await getAdminSession();
  if (!session) {
    const err = new Error("UNAUTHORIZED");
    (err as any).status = 401;
    throw err;
  }
  if (session.role !== "ADMIN") {
    const err = new Error("FORBIDDEN: Admin access required.");
    (err as any).status = 403;
    throw err;
  }
  return session;
}

export { SESSION_COOKIE };
