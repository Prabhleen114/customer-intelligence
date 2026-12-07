import "dotenv/config";
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "npx tsx prisma/seed.ts",
  },
  datasource: {
    url:
      process.env["CI_DIRECT_URL"] ||
      process.env["CI_DATABASE_URL"] ||
      process.env["DATABASE_URL"],
  },
});
