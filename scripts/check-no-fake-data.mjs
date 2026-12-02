#!/usr/bin/env node
/**
 * Build-time guard: fails the build if any application code outside tests/scripts
 * imports faker, mock, sample, or seed modules, or if a demo flag is set in production.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SCAN_DIRS = ["app", "lib", "components"];
const IGNORED_SEGMENTS = new Set(["node_modules", ".next", "dist", "scripts", "tests", "__tests__"]);

// Enforce Rule 4 from End-to-End Plan: production refuses to start/build with a demo flag set
const demoFlags = ["DEMO_MODE", "NEXT_PUBLIC_DEMO_MODE", "USE_MOCK_DATA", "ENABLE_SEED_DATA"];
for (const flag of demoFlags) {
  if (process.env.NODE_ENV === "production" && process.env[flag] && process.env[flag] !== "false" && process.env[flag] !== "0") {
    console.error(`[NO-FAKE-DATA GUARD] Refusing to run in production with ${flag}=${process.env[flag]}`);
    process.exit(1);
  }
}

const FORBIDDEN_IMPORT_RE = /(?:import\s+[\s\S]*?from\s+['"]|require\(\s*['"])([^'"]*(?:faker|mock|sample|seed)[^'"]*)['"]/gi;
const FORBIDDEN_FILE_RE = /(?:e2e-store|mock-data|seed-data|fake-data)/i;

const violations = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_SEGMENTS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      if (FORBIDDEN_FILE_RE.test(entry.name)) {
        violations.push(`${path.relative(ROOT, full)}: forbidden mock/seed file present`);
      }
      const content = fs.readFileSync(full, "utf8");
      let match;
      while ((match = FORBIDDEN_IMPORT_RE.exec(content)) !== null) {
        violations.push(`${path.relative(ROOT, full)}: forbidden import "${match[1]}"`);
      }
    }
  }
}

for (const dir of SCAN_DIRS) {
  walk(path.join(ROOT, dir));
}

if (violations.length > 0) {
  console.error("[NO-FAKE-DATA GUARD] Build failed due to prohibited mock/faker/sample/seed references:");
  for (const v of violations) {
    console.error("  - " + v);
  }
  process.exit(1);
}

console.log("[NO-FAKE-DATA GUARD] Passed: zero mock/faker/sample/seed imports in app, lib, or components.");
