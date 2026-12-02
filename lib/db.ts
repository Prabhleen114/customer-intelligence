import fs from "node:fs";
import path from "node:path";
import { Pool, QueryResult, QueryResultRow } from "pg";

// Enforce Rule 4: Production refuses to start if any demo/mock flag is enabled
const DEMO_FLAGS = ["DEMO_MODE", "NEXT_PUBLIC_DEMO_MODE", "USE_MOCK_DATA", "ENABLE_SEED_DATA"];
if (process.env.NODE_ENV === "production") {
  for (const flag of DEMO_FLAGS) {
    const val = process.env[flag];
    if (val && val !== "false" && val !== "0") {
      throw new Error(
        `[EkoRaa Growth Intelligence] Refusing to start in production with ${flag}=${val}. Fake/demo data is prohibited.`
      );
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __ekoraaPgPool: Pool | undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPool(): Pool | null {
  if (!isDatabaseConfigured()) {
    return null;
  }
  if (!global.__ekoraaPgPool) {
    const url = process.env.DATABASE_URL || "";
    const sslExplicitOff =
      process.env.DATABASE_SSL === "false" || url.includes("sslmode=disable");
    const useSsl =
      !sslExplicitOff &&
      (process.env.DATABASE_SSL === "true" ||
        url.includes("sslmode=") ||
        url.includes("supabase.co") ||
        url.includes("supabase.com") ||
        url.includes("neon.tech") ||
        url.includes("render.com") ||
        url.includes("rds.amazonaws.com") ||
        url.includes("aivencloud.com"));

    global.__ekoraaPgPool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return global.__ekoraaPgPool;
}

/**
 * Strictly parameterized PostgreSQL query wrapper.
 * Never falls back to sample/mock data on error or missing config.
 */
export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const pool = getPool();
  if (!pool) {
    throw new Error("DATABASE_URL is not configured");
  }
  return pool.query<T>(sql, params);
}

const REQUIRED_ANALYTICS_TABLES = [
  "events",
  "identity_links",
  "sessions",
  "customer_features",
  "product_daily",
  "session_diagnosis",
  "customer_flags",
  "actions",
  "outcomes",
  "supplier_health",
  "search_synonyms",
  "experiments",
  "ai_diagnostics",
  "admin_credentials",
  "admin_audit_logs",
];

export function explainDbError(err: any): { message: string; isMissingTable: boolean } {
  const msg = String(err?.message || "Database query failed");
  const isMissingTable = msg.includes("does not exist") || err?.code === "42P01";
  if (isMissingTable) {
    return {
      isMissingTable: true,
      message: `Required analytics tables are not migrated yet (${msg}). Click "Initialize Analytics Tables" or run db/migrations/001_growth_intelligence.sql against DATABASE_URL.`,
    };
  }
  if (
    msg.includes("ECONNREFUSED") &&
    (msg.includes("127.0.0.1") || msg.includes("localhost") || msg.includes("::1"))
  ) {
    const portHint =
      msg.includes(":543 ") || msg.endsWith(":543")
        ? " (note: port 543 appears truncated from 5432)"
        : "";
    return {
      isMissingTable: false,
      message: `Cannot connect to PostgreSQL at 127.0.0.1/localhost${portHint} (${msg}). No local PostgreSQL database runs inside this cloud container. Update DATABASE_URL in Settings > Secrets to a reachable hosted PostgreSQL connection string (e.g., Supabase, Neon, RDS, or Cloud SQL) on port 5432.`,
    };
  }
  if (msg.includes("ECONNREFUSED")) {
    return {
      isMissingTable: false,
      message: `PostgreSQL connection refused (${msg}). Verify host, port 5432, and database network allowlist in DATABASE_URL.`,
    };
  }
  if (msg.includes("ENOTFOUND") || msg.includes("getaddrinfo")) {
    return {
      isMissingTable: false,
      message: `PostgreSQL host not found (${msg}). Check the hostname in DATABASE_URL.`,
    };
  }
  if (msg.includes("password authentication failed") || err?.code === "28P01") {
    return {
      isMissingTable: false,
      message: `PostgreSQL authentication failed. Verify the username and password in DATABASE_URL.`,
    };
  }
  return { isMissingTable: false, message: msg };
}

export async function runAnalyticsSchemaMigration(): Promise<{
  ok: boolean;
  error?: string;
  detectedTables?: string[];
}> {
  const pool = getPool();
  if (!pool) {
    return { ok: false, error: "DATABASE_URL is not configured." };
  }
  try {
    const sqlPath = path.join(process.cwd(), "db", "migrations", "001_growth_intelligence.sql");
    const migrationSql = fs.readFileSync(sqlPath, "utf8");
    await pool.query(migrationSql);
    const status = await testDatabaseConnection();
    return { ok: status.reachable, detectedTables: status.detectedTables, error: status.error };
  } catch (err: any) {
    return { ok: false, error: explainDbError(err).message };
  }
}

export async function testDatabaseConnection(): Promise<{
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
  serverVersion?: string;
  detectedTables?: string[];
  missingAnalyticsTables?: string[];
  ordersHasDispatchedAt?: boolean | null;
  ordersHasCancelReason?: boolean | null;
  ordersTableName?: string | null;
}> {
  if (!isDatabaseConfigured()) {
    return {
      reachable: false,
      latencyMs: null,
      error: "DATABASE_URL environment variable is missing.",
    };
  }
  const start = Date.now();
  try {
    const verRes = await dbQuery<{ version: string }>("SELECT version()");
    const latencyMs = Date.now() - start;

    const tablesRes = await dbQuery<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`
    );
    const detectedTables = tablesRes.rows.map((r) => r.table_name);
    const tableSet = new Set(detectedTables);
    const missingAnalyticsTables = REQUIRED_ANALYTICS_TABLES.filter((t) => !tableSet.has(t));

    // Inspect whether existing ecommerce orders table exists and has dispatched_at / cancel_reason
    const ordersTableName =
      detectedTables.find((t) => t === "orders" || t === "Order") || null;

    let ordersHasDispatchedAt: boolean | null = null;
    let ordersHasCancelReason: boolean | null = null;

    if (ordersTableName) {
      const colsRes = await dbQuery<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [ordersTableName]
      );
      const colSet = new Set(colsRes.rows.map((c) => c.column_name.toLowerCase()));
      ordersHasDispatchedAt = colSet.has("dispatched_at") || colSet.has("dispatchedat");
      ordersHasCancelReason =
        colSet.has("cancel_reason") || colSet.has("cancellation_reason") || colSet.has("cancelreason");
    }

    return {
      reachable: true,
      latencyMs,
      serverVersion: verRes.rows[0]?.version?.split(" ").slice(0, 2).join(" "),
      detectedTables,
      missingAnalyticsTables,
      ordersTableName,
      ordersHasDispatchedAt,
      ordersHasCancelReason,
    };
  } catch (err: any) {
    return {
      reachable: false,
      latencyMs: Date.now() - start,
      error: explainDbError(err).message,
    };
  }
}

export function formatIst(dateInput?: Date | string | null): string {
  if (!dateInput) return "Never";
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return "Invalid date";
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " IST"
  );
}

export function getIstNowString(): string {
  return formatIst(new Date());
}

export function getPeriodDays(period: string): number {
  switch (period) {
    case "7d":
      return 7;
    case "30d":
      return 30;
    case "90d":
      return 90;
    case "12m":
      return 365;
    default:
      return 30;
  }
}
