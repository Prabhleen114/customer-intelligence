import "dotenv/config";
import bcrypt from "bcrypt";
import prisma from "../src/lib/db";

async function main() {
  const email = (process.env.CI_ADMIN_SEED_EMAIL || "ci-admin@ekorabazaar.in").trim().toLowerCase();
  const password = process.env.CI_ADMIN_SEED_PASSWORD || "ci-local-dev-change-me";
  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.cIAdminUser.upsert({
    where: { email },
    create: {
      email,
      passwordHash,
      name: "CI Admin",
      role: "ADMIN",
      active: true,
    },
    update: {
      passwordHash,
      active: true,
    },
  });

  // Seed sample non-production reference data only when database has zero customers
  const existingCount = await prisma.cICustomer.count();
  if (existingCount === 0 && process.env.NODE_ENV !== "production") {
    const now = new Date();
    const past = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    await prisma.cICustomer.create({
      data: {
        externalCustomerId: "seed_cust_1",
        email: "artisan.demo@example.com",
        phone: "+919800000001",
        name: "Aarav Soapworks",
        businessName: "Aarav Soapworks",
        city: "Jaipur",
        state: "Rajasthan",
        role: "CUSTOMER",
        lastOccurredAt: now,
      },
    });
    await prisma.cIOrder.create({
      data: {
        externalOrderId: "seed_ord_1",
        externalCustomerId: "seed_cust_1",
        status: "DELIVERED",
        customerType: "b2b",
        totalInr: 4250,
        orderSource: "website",
        lastOccurredAt: now,
        createdAt: past,
      },
    });
    await prisma.cICustomerFlag.create({
      data: {
        customerId: "seed_cust_1",
        flag: "high_intent_abandoner",
        evidence: ["Viewed bulk soy wax 3x in 48h", "Started checkout ₹4,250"],
        firstDetectedAt: past,
        lastUpdatedAt: now,
        resolved: false,
      },
    });
  }

  console.log(`Seeded CI admin user: ${email}`);
}

main()
  .catch((err) => {
    console.error("CI seed error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
