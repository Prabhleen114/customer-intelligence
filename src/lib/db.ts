import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import dotenv from "dotenv";
import path from "node:path";
import fs from "node:fs";

const globalForPrisma = global as unknown as {
  ciPrisma: PrismaClient | undefined;
  ciPgPool: pg.Pool | undefined;
};

function resolveConnectionString(): string {
  if (!process.env.CI_DATABASE_URL && !process.env.DATABASE_URL) {
    for (const candidate of [
      path.resolve(process.cwd(), ".env.local"),
      path.resolve(process.cwd(), ".env"),
    ]) {
      if (fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
        dotenv.config({ path: candidate });
        if (process.env.CI_DATABASE_URL || process.env.DATABASE_URL) break;
      }
    }
  }

  const conn =
    process.env.CI_DATABASE_URL ||
    process.env.CI_DIRECT_URL ||
    process.env.DATABASE_URL;

  if (!conn) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "CRITICAL CONFIG ERROR: CI_DATABASE_URL is missing in production."
      );
    }
    return "postgresql://ci_user:ci_password@localhost:5433/customer_intelligence";
  }
  return conn;
}

function getPrismaClient(): PrismaClient {
  if (!globalForPrisma.ciPrisma) {
    const connectionString = resolveConnectionString();
    const isLocalhost =
      connectionString.includes("localhost") ||
      connectionString.includes("127.0.0.1");
    const envPoolMax = Number.parseInt(process.env.CI_DB_POOL_MAX || "", 10);
    const max =
      Number.isFinite(envPoolMax) && envPoolMax >= 1
        ? Math.min(20, envPoolMax)
        : 5;

    const pool = new pg.Pool({
      connectionString,
      max,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocalhost
        ? undefined
        : { rejectUnauthorized: process.env.CI_DB_SSL_ALLOW_SELF_SIGNED !== "true" },
    });
    globalForPrisma.ciPgPool = pool;
    const adapter = new PrismaPg(pool);
    globalForPrisma.ciPrisma = new PrismaClient({ adapter });
  }

  return globalForPrisma.ciPrisma;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrismaClient();
    const value = (client as any)[prop];
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export default prisma;
