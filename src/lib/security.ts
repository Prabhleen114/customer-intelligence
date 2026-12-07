import crypto from "node:crypto";
import { NextRequest } from "next/server";

const REPLAY_WINDOW_SECONDS = 300;

function parseKeyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

export function getServiceApiKeys(): string[] {
  const combined = [
    ...parseKeyList(process.env.CI_SERVICE_API_KEYS),
    ...parseKeyList(process.env.CI_SERVICE_API_KEY),
  ];
  return Array.from(new Set(combined));
}

export function getWebhookSecrets(): string[] {
  const combined = [
    ...parseKeyList(process.env.CI_WEBHOOK_SECRETS),
    ...parseKeyList(process.env.CI_WEBHOOK_SECRET),
  ];
  return Array.from(new Set(combined));
}

export function getPublicIngestKeys(): string[] {
  return Array.from(
    new Set([
      ...parseKeyList(process.env.CI_INGEST_PUBLIC_KEYS),
      ...parseKeyList(process.env.CI_INGEST_PUBLIC_KEY),
    ])
  );
}

export function getAllowedOrigins(): string[] {
  return parseKeyList(process.env.CI_ALLOWED_ORIGINS);
}

export function sha256Equal(a: string, b: string): boolean {
  const da = crypto.createHash("sha256").update(a).digest();
  const db = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

export function matchesAnySecret(candidate: string | null | undefined, allowed: string[]): boolean {
  if (!candidate || allowed.length === 0) return false;
  return allowed.some((secret) => sha256Equal(candidate, secret));
}

export function extractBearerOrApiKey(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const headerKey = req.headers.get("x-ci-api-key")?.trim();
  return headerKey || null;
}

export function verifyServiceKey(req: NextRequest): boolean {
  const keys = getServiceApiKeys();
  const presented = extractBearerOrApiKey(req);
  return matchesAnySecret(presented, keys);
}

export function computeHmacSignature(secret: string, timestampSec: string, rawBody: string): string {
  return (
    "sha256=" +
    crypto.createHmac("sha256", secret).update(`${timestampSec}.${rawBody}`).digest("hex")
  );
}

export function verifyWebhookSignature(
  req: NextRequest,
  rawBody: string,
  nowSec = Math.floor(Date.now() / 1000)
): { ok: boolean; reason?: string } {
  const secrets = getWebhookSecrets();
  if (secrets.length === 0) {
    if (process.env.NODE_ENV === "production") {
      return { ok: false, reason: "webhook_secret_not_configured" };
    }
    return { ok: true };
  }

  const ts = req.headers.get("x-signature-timestamp")?.trim();
  const sig = req.headers.get("x-signature")?.trim();
  if (!ts || !sig) {
    return { ok: false, reason: "missing_signature_headers" };
  }

  const parsedTs = Number.parseInt(ts, 10);
  if (!Number.isFinite(parsedTs) || Math.abs(nowSec - parsedTs) > REPLAY_WINDOW_SECONDS) {
    return { ok: false, reason: "signature_timestamp_expired" };
  }

  const valid = secrets.some((sec) => sha256Equal(sig, computeHmacSignature(sec, ts, rawBody)));
  return valid ? { ok: true } : { ok: false, reason: "invalid_signature" };
}

export function isOriginAllowed(origin: string | null): boolean {
  const allowlist = getAllowedOrigins();
  if (allowlist.length === 0) return process.env.NODE_ENV !== "production";
  if (!origin) return false;
  return allowlist.includes(origin.trim());
}

export function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-CI-Api-Key, X-CI-Ingest-Key, X-Signature, X-Signature-Timestamp",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && isOriginAllowed(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function verifyServiceWebhookRequest(
  req: NextRequest,
  rawBody: string
): { ok: boolean; status: number; code?: string; message?: string } {
  if (!verifyServiceKey(req)) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Invalid or missing service API key.",
    };
  }
  const sigCheck = verifyWebhookSignature(req, rawBody);
  if (!sigCheck.ok) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_SIGNATURE",
      message: sigCheck.reason || "Invalid HMAC signature.",
    };
  }
  return { ok: true, status: 200 };
}

export function verifyIngestRequest(
  req: NextRequest,
  rawBody: string
): { ok: boolean; mode?: "service" | "browser"; status: number; code?: string; message?: string } {
  if (extractBearerOrApiKey(req)) {
    const svcCheck = verifyServiceWebhookRequest(req, rawBody);
    if (!svcCheck.ok) return svcCheck;
    return { ok: true, mode: "service", status: 200 };
  }

  const publicKey = req.headers.get("x-ci-ingest-key")?.trim();
  const origin = req.headers.get("origin");
  const allowedKeys = getPublicIngestKeys();

  if (allowedKeys.length > 0 && !matchesAnySecret(publicKey, allowedKeys)) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_INGEST_KEY",
      message: "Invalid or missing public ingest key.",
    };
  }

  if (origin && !isOriginAllowed(origin)) {
    return {
      ok: false,
      status: 403,
      code: "ORIGIN_NOT_ALLOWED",
      message: "Origin is not in CI_ALLOWED_ORIGINS.",
    };
  }

  if (!publicKey && allowedKeys.length === 0 && process.env.NODE_ENV === "production") {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Authentication credentials required.",
    };
  }

  return { ok: true, mode: "browser", status: 200 };
}

export function verifyCronSecret(req: NextRequest): boolean {
  const expected = (process.env.CI_CRON_SECRET || "").trim();
  if (!expected) return false;
  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return false;
  const token = authHeader.slice(7).trim();
  return sha256Equal(token, expected);
}
