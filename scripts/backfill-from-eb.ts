/**
 * One-time non-destructive backfill script:
 * Reads historical customer, order, flag, and CI* records from EB_DATABASE_URL (read-only)
 * and idempotently upserts them into CI_DATABASE_URL.
 *
 * Usage:
 *   EB_DATABASE_URL="postgresql://..." CI_DATABASE_URL="postgresql://..." npx tsx scripts/backfill-from-eb.ts
 */
import "dotenv/config";
import pg from "pg";
import prisma from "../src/lib/db";

async function run() {
  const ebUrl = (process.env.EB_DATABASE_URL || "").trim();
  if (!ebUrl) {
    throw new Error("EB_DATABASE_URL must be provided (read-only connection string to Ekora Bazaar DB).");
  }
  const ciUrl = (process.env.CI_DATABASE_URL || "").trim();
  if (!ciUrl || ciUrl === ebUrl) {
    throw new Error("CI_DATABASE_URL must be configured and MUST differ from EB_DATABASE_URL.");
  }

  const ebPool = new pg.Pool({
    connectionString: ebUrl,
    max: 2,
    ssl: ebUrl.includes("localhost") ? undefined : { rejectUnauthorized: false },
  });

  try {
    const users = await ebPool.query(`
      SELECT u.id, u.email, u.name, u.phone, u."businessName", u.role, u."createdAt", u."updatedAt",
             a.city, a.state, COALESCE(u.phone, a.phone) AS resolved_phone
      FROM "User" u
      LEFT JOIN LATERAL (
        SELECT city, state, phone FROM "Address" WHERE "userId" = u.id ORDER BY "isDefault" DESC, "createdAt" DESC LIMIT 1
      ) a ON true
    `);

    for (const u of users.rows) {
      await prisma.cICustomer.upsert({
        where: { externalCustomerId: u.id },
        create: {
          externalCustomerId: u.id,
          email: u.email,
          phone: u.resolved_phone,
          name: u.name,
          businessName: u.businessName,
          city: u.city,
          state: u.state,
          role: String(u.role || "CUSTOMER"),
          lastOccurredAt: u.updatedAt || u.createdAt || new Date(),
          createdAt: u.createdAt || new Date(),
        },
        update: {
          email: u.email,
          phone: u.resolved_phone,
          name: u.name,
          businessName: u.businessName,
          city: u.city,
          state: u.state,
        },
      });
    }
    console.log(`[Backfill] Customers upserted: ${users.rows.length}`);

    const orders = await ebPool.query(`
      SELECT id, "customerId", status, total, "cancellationReason", source, "dispatchedAt", "isSynthetic", "createdAt", "updatedAt"
      FROM "Order"
    `);

    for (const o of orders.rows) {
      const occurredAt = o.updatedAt || o.createdAt || new Date();
      await prisma.cIOrder.upsert({
        where: { externalOrderId: o.id },
        create: {
          externalOrderId: o.id,
          externalCustomerId: o.customerId,
          status: String(o.status),
          totalInr: Math.round(Number(o.total || 0)) / 100,
          orderSource: o.source || "website",
          dispatchedAt: o.dispatchedAt,
          cancelReason: o.cancellationReason,
          isSynthetic: Boolean(o.isSynthetic),
          lastOccurredAt: occurredAt,
          createdAt: o.createdAt || new Date(),
        },
        update: {
          status: String(o.status),
          totalInr: Math.round(Number(o.total || 0)) / 100,
          dispatchedAt: o.dispatchedAt,
          cancelReason: o.cancellationReason,
          lastOccurredAt: occurredAt,
        },
      });
    }
    console.log(`[Backfill] Orders upserted: ${orders.rows.length}`);

    const flags = await ebPool.query(`
      SELECT "userId", flag, evidence, "firstDetectedAt", "lastUpdatedAt", resolved FROM "CustomerFlag"
    `).catch(() => ({ rows: [] as any[] }));

    for (const f of flags.rows) {
      await prisma.cICustomerFlag.upsert({
        where: { customerId_flag: { customerId: f.userId, flag: f.flag } },
        create: {
          customerId: f.userId,
          flag: f.flag,
          evidence: f.evidence,
          firstDetectedAt: f.firstDetectedAt || new Date(),
          lastUpdatedAt: f.lastUpdatedAt || new Date(),
          resolved: Boolean(f.resolved),
        },
        update: {
          evidence: f.evidence,
          lastUpdatedAt: f.lastUpdatedAt || new Date(),
          resolved: Boolean(f.resolved),
        },
      });
    }
    console.log(`[Backfill] Flags upserted: ${flags.rows.length}`);
  } finally {
    await ebPool.end();
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
