import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { dbQuery, isDatabaseConfigured } from "@/lib/db";

const ADMIN_EMAIL_DEFAULT = (process.env.ADMIN_EMAIL || "techekora@gmail.com").trim().toLowerCase();

// Ephemeral fallback signing key in memory if SESSION_SECRET env var is unset (never written to disk)
declare global {
  // eslint-disable-next-line no-var
  var __ekoraaSessionSecret: string | undefined;
  // eslint-disable-next-line no-var
  var __ekoraaClaimedAdmin:
    | { email: string; passwordHash: string; totpSecret: string; mfaEnabled: boolean }
    | undefined;
  // eslint-disable-next-line no-var
  var __ekoraaPendingSetupSecret: string | undefined;
  // eslint-disable-next-line no-var
  var __ekoraaAuditRing:
    | Array<{
        log_id: number;
        admin_email: string;
        action: string;
        target: string | null;
        details: Record<string, any>;
        ip_truncated: string | null;
        created_at: string;
      }>
    | undefined;
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  if (!global.__ekoraaSessionSecret) {
    global.__ekoraaSessionSecret = crypto.randomBytes(32).toString("hex");
  }
  return global.__ekoraaSessionSecret;
}

// ---------------------------------------------------------------------------
// Password Hashing (Node crypto.scryptSync)
// ---------------------------------------------------------------------------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ---------------------------------------------------------------------------
// RFC 6238 TOTP MFA (Base32 + HMAC-SHA1, compatible with Google Authenticator)
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(secret: string): Buffer {
  const cleaned = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timeStepOffset = 0): string {
  const key = base32Decode(secret);
  const step = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);

  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 1_000_000).padStart(6, "0");
}

export function verifyTotpCode(secret: string, inputCode: string): boolean {
  const normalized = (inputCode || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (
      expected.length === normalized.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))
    ) {
      return true;
    }
  }
  return false;
}

export function buildTotpUri(email: string, secret: string): string {
  const issuer = "EkoRaa Growth Intelligence";
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// ---------------------------------------------------------------------------
// Single-Admin Credential Storage (Env Override -> PostgreSQL -> Memory Fallback)
// ---------------------------------------------------------------------------
export function getConfiguredAdminEmail(): string {
  return ADMIN_EMAIL_DEFAULT;
}

async function getStoredAdminCredential(): Promise<{
  email: string;
  passwordHash: string;
  totpSecret: string;
  mfaEnabled: boolean;
} | null> {
  if (isDatabaseConfigured()) {
    try {
      const res = await dbQuery<{
        email: string;
        password_hash: string;
        totp_secret: string;
        mfa_enabled: boolean;
      }>(
        `SELECT email, password_hash, totp_secret, mfa_enabled
         FROM admin_credentials
         WHERE LOWER(email) = LOWER($1)
         LIMIT 1`,
        [ADMIN_EMAIL_DEFAULT]
      );
      if (res.rows[0]) {
        return {
          email: res.rows[0].email,
          passwordHash: res.rows[0].password_hash,
          totpSecret: res.rows[0].totp_secret,
          mfaEnabled: res.rows[0].mfa_enabled,
        };
      }
    } catch {
      // Table may not be migrated yet; fall through to in-memory claim state
    }
  }
  return global.__ekoraaClaimedAdmin || null;
}

export async function getAuthBootstrapStatus(): Promise<{
  adminEmail: string;
  envPasscodeConfigured: boolean;
  needsSetup: boolean;
}> {
  const envPasscode = (process.env.ADMIN_PASSCODE || "").trim();

  if (envPasscode.length > 0) {
    return {
      adminEmail: ADMIN_EMAIL_DEFAULT,
      envPasscodeConfigured: true,
      needsSetup: false,
    };
  }

  const stored = await getStoredAdminCredential();
  if (stored) {
    return {
      adminEmail: stored.email,
      envPasscodeConfigured: false,
      needsSetup: false,
    };
  }

  return {
    adminEmail: ADMIN_EMAIL_DEFAULT,
    envPasscodeConfigured: false,
    needsSetup: true,
  };
}

export async function claimFirstRunAdmin(params: {
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; token?: string }> {
  const status = await getAuthBootstrapStatus();
  if (!status.needsSetup) {
    return { ok: false, error: "Admin credentials are already configured. Please sign in." };
  }
  if (params.email.trim().toLowerCase() !== ADMIN_EMAIL_DEFAULT) {
    return { ok: false, error: `Only the designated single administrator (${ADMIN_EMAIL_DEFAULT}) may claim access.` };
  }
  if (!params.password || params.password.length < 8) {
    return { ok: false, error: "Password must be at least 8 characters long." };
  }

  const passwordHash = hashPassword(params.password);
  const record = {
    email: ADMIN_EMAIL_DEFAULT,
    passwordHash,
    totpSecret: "",
    mfaEnabled: false,
  };

  // Persist to PostgreSQL if available & migrated, and always cache in server memory
  if (isDatabaseConfigured()) {
    try {
      await dbQuery(
        `INSERT INTO admin_credentials (email, password_hash, totp_secret, mfa_enabled)
         VALUES ($1, $2, '', FALSE)
         ON CONFLICT (email) DO NOTHING`,
        [record.email, record.passwordHash]
      );
    } catch {
      // Table not migrated yet; memory state holds credentials for this server instance
    }
  }
  global.__ekoraaClaimedAdmin = record;

  const token = issueAdminToken(record.email, false);
  return { ok: true, token };
}

export async function authenticateAdminLogin(params: {
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; token?: string }> {
  const normalizedEmail = (params.email || "").trim().toLowerCase();
  if (normalizedEmail !== ADMIN_EMAIL_DEFAULT) {
    return { ok: false, error: "Unauthorized administrator account." };
  }

  const envPasscode = (process.env.ADMIN_PASSCODE || "").trim();

  if (envPasscode.length > 0) {
    const a = Buffer.from(params.password || "");
    const b = Buffer.from(envPasscode);
    const match = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!match) {
      return { ok: false, error: "Invalid administrator password." };
    }
    return { ok: true, token: issueAdminToken(normalizedEmail, false) };
  }

  const stored = await getStoredAdminCredential();
  if (!stored) {
    return { ok: false, error: "Administrator setup required before signing in." };
  }

  if (!verifyPassword(params.password || "", stored.passwordHash)) {
    return { ok: false, error: "Invalid administrator password." };
  }

  return { ok: true, token: issueAdminToken(stored.email, false) };
}

// ---------------------------------------------------------------------------
// Signed Bearer Session Tokens (Server-Verified HMAC-SHA256)
// ---------------------------------------------------------------------------
export interface AdminSession {
  email: string;
  role: "ADMIN";
  mfaVerified: boolean;
  exp: number;
}

export function issueAdminToken(email: string, mfaVerified: boolean): string {
  const payload: AdminSession = {
    email,
    role: "ADMIN",
    mfaVerified,
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12-hour session
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyAdminToken(token: string | null | undefined): AdminSession | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as AdminSession;
    if (!payload.exp || payload.exp < Date.now()) return null;
    if (payload.email.toLowerCase() !== ADMIN_EMAIL_DEFAULT || payload.role !== "ADMIN") return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req?: NextRequest | Request): string | null {
  if (!req) return null;
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function requireAdmin(req?: NextRequest | Request): Promise<AdminSession> {
  const token = extractBearerToken(req);
  const session = verifyAdminToken(token);
  if (!session) {
    throw new Error("UNAUTHORIZED");
  }
  return session;
}

// ---------------------------------------------------------------------------
// IP Truncation & Immutable Admin Audit Logging
// ---------------------------------------------------------------------------
export function truncateIp(rawIp: string | null | undefined): string | null {
  if (!rawIp) return null;
  const first = rawIp.split(",")[0].trim();
  if (first.includes(".")) {
    const octets = first.split(".");
    if (octets.length === 4) return `${octets[0]}.${octets[1]}.${octets[2]}.0`;
  }
  if (first.includes(":")) {
    return first.split(":").slice(0, 3).join(":") + "::";
  }
  return null;
}

export async function recordAuditLog(params: {
  adminEmail: string;
  action: string;
  target?: string | null;
  details?: Record<string, any>;
  ip?: string | null;
}): Promise<void> {
  const ipTruncated = truncateIp(params.ip);
  const entry = {
    log_id: Date.now(),
    admin_email: params.adminEmail,
    action: params.action,
    target: params.target || null,
    details: params.details || {},
    ip_truncated: ipTruncated,
    created_at: new Date().toISOString(),
  };

  if (!global.__ekoraaAuditRing) global.__ekoraaAuditRing = [];
  global.__ekoraaAuditRing.unshift(entry);
  if (global.__ekoraaAuditRing.length > 200) {
    global.__ekoraaAuditRing.length = 200;
  }

  if (isDatabaseConfigured()) {
    try {
      await dbQuery(
        `INSERT INTO admin_audit_logs (admin_email, action, target, details, ip_truncated)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [entry.admin_email, entry.action, entry.target, JSON.stringify(entry.details), entry.ip_truncated]
      );
    } catch {
      // Audit table not yet migrated; in-memory ring preserved
    }
  }
}

export async function getRecentAuditLogs(limit = 40) {
  if (isDatabaseConfigured()) {
    try {
      const res = await dbQuery<{
        log_id: number;
        admin_email: string;
        action: string;
        target: string | null;
        details: Record<string, any>;
        ip_truncated: string | null;
        created_at: string;
      }>(
        `SELECT log_id, admin_email, action, target, details, ip_truncated, created_at
         FROM admin_audit_logs
         ORDER BY created_at DESC
         LIMIT $1`,
        [limit]
      );
      if (res.rows.length > 0) return res.rows;
    } catch {
      // Fall back to current-session audit ring if table isn't created yet
    }
  }
  return (global.__ekoraaAuditRing || []).slice(0, limit);
}
