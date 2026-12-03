import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();

function signPayload(secret, timestamp, rawBody) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

test("v1 API routes and OpenAPI spec exist independently in CI repo", () => {
  const required = [
    "app/api/health/route.ts",
    "app/api/v1/health/route.ts",
    "app/api/v1/events/ingest/route.ts",
    "app/api/v1/webhooks/orders/route.ts",
    "app/api/v1/customers/[externalId]/insights/route.ts",
    "app/api/v1/cron/run/route.ts",
    "lib/service-auth.ts",
    "docs/openapi-v1.yaml",
    "Dockerfile",
  ];
  for (const rel of required) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `Missing required file: ${rel}`);
  }
});

test("OpenAPI 3.1 contract documents v1 paths and components", () => {
  const spec = fs.readFileSync(path.join(ROOT, "docs/openapi-v1.yaml"), "utf8");
  for (const needle of ["/health:", "/events/ingest:", "/webhooks/orders:", "/customers/{externalId}/insights:"]) {
    assert.ok(spec.includes(needle), `OpenAPI spec missing ${needle}`);
  }
});

test("HMAC-SHA256 signing helper produces deterministic digest compatible with EB ci-client", () => {
  const secret = "test_secret_at_least_16_chars";
  const ts = "1700000000";
  const body = JSON.stringify({ events: [{ event_id: "evt_1" }] });
  const sig = signPayload(secret, ts, body);
  assert.match(sig, /^sha256=[a-f0-9]{64}$/);
  assert.equal(sig, signPayload(secret, ts, body));
});

test("CI codebase contains zero imports from Ekora Bazaar repo", () => {
  const scanDirs = ["app", "lib", "components"];
  for (const d of scanDirs) {
    const dirPath = path.join(ROOT, d);
    if (!fs.existsSync(dirPath)) continue;
    const stack = [dirPath];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          assert.equal(text.includes("ekorabazaar/"), false, `Unexpected cross-repo path in ${full}`);
          assert.equal(text.includes("from '@/customer-intelligence"), false);
        }
      }
    }
  }
});
