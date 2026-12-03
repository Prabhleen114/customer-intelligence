import crypto from "node:crypto";
import { NextRequest } from "next/server";

const MAX_REPLAY_WINDOW_SEC = 300;

export function getAllowedServiceKeys(): string[] {
  const keys = [
    ...(process.env.CI_SERVICE_API_KEYS || "").split(","),
    process.env.CI_SERVICE_API_KEY || "",
  ]
    .map((k) => k.trim())
    .filter((k) => k.length >= 16);

  return Array.from(new Set(keys));
}

export function getWebhookSecrets(): string[] {
  const secrets = [
    ...(process.env.CI_WEBHOOK_SECRETS || "").split(","),
    process.env.CI_WEBHOOK_SECRET || "",
  ]
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);

  return Array.from(new Set(secrets));
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function computeHmacSignature(secret: string, timestamp: string, rawBody: string): string {
  const payload = `${timestamp}.${rawBody}`;
  return "sha256=" + crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function verifyHmacSignature(params: {
  secrets: string[];
  timestamp: string | null;
  rawBody: string;
  signatureHeader: string | null;
  nowEpochSec?: number;
}): { ok: boolean; reason?: string } {
  const { secrets, timestamp, rawBody, signatureHeader, nowEpochSec } = params;
  if (secrets.length === 0) return { ok: true };
  if (!timestamp || !signatureHeader) {
    return { ok: false, reason: "Missing X-Signature or X-Signature-Timestamp header" };
  }

  const tsNum = Number(timestamp);
  const nowSec = nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_REPLAY_WINDOW_SEC) {
    return { ok: false, reason: "Signature timestamp outside allowed replay window" };
  }

  for (const secret of secrets) {
    const expected = computeHmacSignature(secret, timestamp, rawBody);
    if (timingSafeMatch(signatureHeader.trim(), expected)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: "Invalid HMAC signature" };
}

export function verifyServiceRequest(
  req: NextRequest | Request,
  rawBody = ""
): { ok: boolean; status: number; error?: string } {
  const keys = getAllowedServiceKeys();
  const secrets = getWebhookSecrets();

  if (keys.length === 0) {
    return {
      ok: false,
      status: 503,
      error: "CI_SERVICE_API_KEY is not configured on Customer Intelligence service.",
    };
  }

  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerKey = (req.headers.get("x-ci-api-key") || "").trim();
  const providedKey = bearer || headerKey;

  if (!providedKey || !keys.some((k) => timingSafeMatch(providedKey, k))) {
    return { ok: false, status: 401, error: "Invalid or missing service API key" };
  }

  if (secrets.length > 0) {
    const sigCheck = verifyHmacSignature({
      secrets,
      timestamp: req.headers.get("x-signature-timestamp"),
      rawBody,
      signatureHeader: req.headers.get("x-signature"),
    });
    if (!sigCheck.ok) {
      return { ok: false, status: 401, error: sigCheck.reason || "Signature verification failed" };
    }
  }

  return { ok: true, status: 200 };
}

export function getAllowedOrigins(): string[] {
  const defaults = ["https://ekorabazaar.in", "https://www.ekorabazaar.in", "http://localhost:3000"];
  const extra = (process.env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return Array.from(new Set([...defaults, ...extra]));
}

export function buildCorsHeaders(req: NextRequest | Request): Record<string, string> {
  const origin = (req.headers.get("origin") || "").replace(/\/+$/, "");
  const allowed = getAllowedOrigins();
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0];

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-CI-Api-Key, X-CI-Ingest-Key, X-Signature, X-Signature-Timestamp",
    Vary: "Origin",
  };
}

export function verifyBrowserOrServiceIngest(
  req: NextRequest | Request,
  rawBody: string
): { ok: boolean; status: number; mode: "service" | "browser"; error?: string } {
  const hasServiceCreds =
    req.headers.has("authorization") || req.headers.has("x-ci-api-key") || req.headers.has("x-signature");

  if (hasServiceCreds) {
    const svc = verifyServiceRequest(req, rawBody);
    return { ...svc, mode: "service" };
  }

  const origin = (req.headers.get("origin") || "").replace(/\/+$/, "");
  const allowed = getAllowedOrigins();
  if (origin && !allowed.includes(origin)) {
    return { ok: false, status: 403, mode: "browser", error: "Origin not allowed" };
  }

  const expectedPublicKey = (process.env.CI_INGEST_PUBLIC_KEY || "").trim();
  if (expectedPublicKey) {
    const provided = (req.headers.get("x-ci-ingest-key") || "").trim();
    if (!provided || !timingSafeMatch(provided, expectedPublicKey)) {
      return { ok: false, status: 401, mode: "browser", error: "Invalid public ingest key" };
    }
  }

  return { ok: true, status: 200, mode: "browser" };
}
