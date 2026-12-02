import crypto from "node:crypto";
import { DataProvenance, SourcedResult } from "@/lib/types";
import { getIstNowString } from "@/lib/db";

interface ServiceAccountJson {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface Ga4PropertyQuota {
  tokensPerDay?: { consumed: number; remaining: number };
  tokensPerHour?: { consumed: number; remaining: number };
  concurrentRequests?: { consumed: number; remaining: number };
}

export interface Ga4TrafficSummary {
  totals: {
    sessions: number;
    activeUsers: number;
    newUsers: number;
    returningUsers: number;
    ecommercePurchases: number;
    purchaseRevenue: number;
  };
  channels: Array<{
    sourceMedium: string;
    campaign: string;
    sessions: number;
    activeUsers: number;
    purchases: number;
    revenue: number;
    conversionRatePct: number;
  }>;
  landingPages: Array<{
    landingPage: string;
    sessions: number;
    bounceRatePct: number;
    purchases: number;
    revenue: number;
  }>;
  dailySeries: Array<{
    date: string;
    sessions: number;
    newUsers: number;
    returningUsers: number;
    purchases: number;
    revenue: number;
  }>;
  propertyTimezone: string;
  quota: Ga4PropertyQuota | null;
}

export interface Ga4DailyPurchasePoint {
  day: string; // YYYY-MM-DD
  purchases: number;
  revenue: number;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

// 30-minute server-side report cache (plan specifies 15 to 60 minutes)
const REPORT_CACHE_TTL_MS = 30 * 60 * 1000;
const reportCache = new Map<string, CacheEntry<any>>();
let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let lastKnownQuota: Ga4PropertyQuota | null = null;
let lastGa4Error: { status?: number; message: string; at: string } | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function getGa4ConfigCheck(): {
  configured: boolean;
  propertyId: string | null;
  propertyIdFormatError?: string;
  missingEnv: string[];
  serviceAccountEmail?: string;
  timezone: string;
} {
  const rawPropId = (process.env.GA4_PROPERTY_ID || "").trim();
  const rawJson = (process.env.GA4_SERVICE_ACCOUNT_JSON || "").trim();
  const timezone = (process.env.GA4_TIMEZONE || "Asia/Kolkata").trim();
  const missingEnv: string[] = [];

  if (!rawPropId) missingEnv.push("GA4_PROPERTY_ID");
  if (!rawJson) missingEnv.push("GA4_SERVICE_ACCOUNT_JSON");

  if (rawPropId && rawPropId.toUpperCase().startsWith("G-")) {
    return {
      configured: false,
      propertyId: rawPropId,
      propertyIdFormatError:
        "GA4_PROPERTY_ID must be the numeric Property ID from GA4 Admin > Property Details (not the G- measurement ID).",
      missingEnv,
      timezone,
    };
  }

  if (rawPropId && !/^\d+$/.test(rawPropId)) {
    return {
      configured: false,
      propertyId: rawPropId,
      propertyIdFormatError: "GA4_PROPERTY_ID must contain digits only.",
      missingEnv,
      timezone,
    };
  }

  if (missingEnv.length > 0) {
    return { configured: false, propertyId: rawPropId || null, missingEnv, timezone };
  }

  try {
    const parsed = parseServiceAccount(rawJson);
    return {
      configured: true,
      propertyId: rawPropId,
      missingEnv: [],
      serviceAccountEmail: parsed.client_email,
      timezone,
    };
  } catch (err: any) {
    return {
      configured: false,
      propertyId: rawPropId,
      propertyIdFormatError: `Invalid GA4_SERVICE_ACCOUNT_JSON: ${err.message}`,
      missingEnv: [],
      timezone,
    };
  }
}

function parseServiceAccount(raw: string): ServiceAccountJson {
  let decoded = raw;
  if (!raw.startsWith("{")) {
    decoded = Buffer.from(raw, "base64").toString("utf8");
  }
  const parsed = JSON.parse(decoded) as ServiceAccountJson;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("Missing client_email or private_key in service account JSON");
  }
  return parsed;
}

async function getGoogleAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 60_000) {
    return cachedAccessToken.token;
  }

  const rawJson = (process.env.GA4_SERVICE_ACCOUNT_JSON || "").trim();
  const sa = parseServiceAccount(rawJson);
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/analytics.readonly",
      aud: tokenUri,
      iat,
      exp,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Google OAuth token exchange failed (HTTP ${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token: string; expires_in?: number };
  cachedAccessToken = {
    token: tokenData.access_token,
    expiresAt: now + (tokenData.expires_in || 3500) * 1000,
  };
  return tokenData.access_token;
}

async function runGa4Report(body: Record<string, any>): Promise<any> {
  const cfg = getGa4ConfigCheck();
  if (!cfg.configured || !cfg.propertyId) {
    throw new Error(cfg.propertyIdFormatError || `GA4 not connected (missing ${cfg.missingEnv.join(", ")})`);
  }

  const accessToken = await getGoogleAccessToken();
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${cfg.propertyId}:runReport`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...body,
      returnPropertyQuota: true,
    }),
  });

  if (res.status === 403) {
    const msg =
      "GA4 Data API returned HTTP 403 Forbidden. Add the service account email as a Viewer in GA4 Admin > Property Access Management.";
    lastGa4Error = { status: 403, message: msg, at: getIstNowString() };
    throw new Error(msg);
  }

  if (res.status === 429) {
    const msg =
      "GA4 Data API returned HTTP 429 Too Many Requests. Property token quota exhausted; wait for hourly/daily token replenishment.";
    lastGa4Error = { status: 429, message: msg, at: getIstNowString() };
    throw new Error(msg);
  }

  if (!res.ok) {
    const errText = await res.text();
    const msg = `GA4 Data API failed (HTTP ${res.status}): ${errText.slice(0, 220)}`;
    lastGa4Error = { status: res.status, message: msg, at: getIstNowString() };
    throw new Error(msg);
  }

  const json = await res.json();
  if (json.propertyQuota) {
    lastKnownQuota = {
      tokensPerDay: json.propertyQuota.tokensPerDay,
      tokensPerHour: json.propertyQuota.tokensPerHour,
      concurrentRequests: json.propertyQuota.concurrentRequests,
    };
  }
  lastGa4Error = null;
  return json;
}

function formatGa4Date(yyyymmdd: string): string {
  if (yyyymmdd.length === 8) {
    return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  }
  return yyyymmdd;
}

export async function fetchGa4TrafficSummary(days: number): Promise<SourcedResult<Ga4TrafficSummary | null>> {
  const cfg = getGa4ConfigCheck();
  const asOfIst = getIstNowString();

  if (!cfg.configured) {
    return {
      data: null,
      provenance: {
        source: "GA4 Data API",
        asOfIst,
        rowCount: 0,
        status: cfg.propertyIdFormatError ? "error" : "not_connected",
        error: cfg.propertyIdFormatError || "GA4 not connected. Configure GA4_PROPERTY_ID and GA4_SERVICE_ACCOUNT_JSON.",
        missingEnv: cfg.missingEnv,
      },
    };
  }

  const cacheKey = `ga4_traffic_${days}`;
  const cached = reportCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const dateRange = [{ startDate: `${days}daysAgo`, endDate: "today" }];

    const [dailyRaw, channelsRaw, landingRaw] = await Promise.all([
      runGa4Report({
        dateRanges: dateRange,
        dimensions: [{ name: "date" }],
        metrics: [
          { name: "sessions" },
          { name: "activeUsers" },
          { name: "newUsers" },
          { name: "ecommercePurchases" },
          { name: "purchaseRevenue" },
        ],
        orderBys: [{ dimension: { dimensionName: "date" } }],
      }),
      runGa4Report({
        dateRanges: dateRange,
        dimensions: [{ name: "sessionSourceMedium" }, { name: "sessionCampaignName" }],
        metrics: [
          { name: "sessions" },
          { name: "activeUsers" },
          { name: "ecommercePurchases" },
          { name: "purchaseRevenue" },
        ],
        limit: 25,
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      }),
      runGa4Report({
        dateRanges: dateRange,
        dimensions: [{ name: "landingPagePlusQueryString" }],
        metrics: [
          { name: "sessions" },
          { name: "bounceRate" },
          { name: "ecommercePurchases" },
          { name: "purchaseRevenue" },
        ],
        limit: 20,
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      }),
    ]);

    const dailySeries = (dailyRaw.rows || []).map((r: any) => {
      const sessions = Number(r.metricValues?.[0]?.value || 0);
      const activeUsers = Number(r.metricValues?.[1]?.value || 0);
      const newUsers = Number(r.metricValues?.[2]?.value || 0);
      const purchases = Number(r.metricValues?.[3]?.value || 0);
      const revenue = Number(r.metricValues?.[4]?.value || 0);
      return {
        date: formatGa4Date(r.dimensionValues?.[0]?.value || ""),
        sessions,
        newUsers,
        returningUsers: Math.max(0, activeUsers - newUsers),
        purchases,
        revenue,
      };
    });

    const totals = dailySeries.reduce(
      (acc: any, d: any) => ({
        sessions: acc.sessions + d.sessions,
        activeUsers: acc.activeUsers + d.newUsers + d.returningUsers,
        newUsers: acc.newUsers + d.newUsers,
        returningUsers: acc.returningUsers + d.returningUsers,
        ecommercePurchases: acc.ecommercePurchases + d.purchases,
        purchaseRevenue: acc.purchaseRevenue + d.revenue,
      }),
      { sessions: 0, activeUsers: 0, newUsers: 0, returningUsers: 0, ecommercePurchases: 0, purchaseRevenue: 0 }
    );

    const channels = (channelsRaw.rows || []).map((r: any) => {
      const sessions = Number(r.metricValues?.[0]?.value || 0);
      const activeUsers = Number(r.metricValues?.[1]?.value || 0);
      const purchases = Number(r.metricValues?.[2]?.value || 0);
      const revenue = Number(r.metricValues?.[3]?.value || 0);
      return {
        sourceMedium: r.dimensionValues?.[0]?.value || "(direct) / (none)",
        campaign: r.dimensionValues?.[1]?.value || "(not set)",
        sessions,
        activeUsers,
        purchases,
        revenue,
        conversionRatePct: sessions > 0 ? Number(((purchases / sessions) * 100).toFixed(2)) : 0,
      };
    });

    const landingPages = (landingRaw.rows || []).map((r: any) => {
      const sessions = Number(r.metricValues?.[0]?.value || 0);
      const bounceRate = Number(r.metricValues?.[1]?.value || 0);
      const purchases = Number(r.metricValues?.[2]?.value || 0);
      const revenue = Number(r.metricValues?.[3]?.value || 0);
      return {
        landingPage: r.dimensionValues?.[0]?.value || "/",
        sessions,
        bounceRatePct: Number((bounceRate * 100).toFixed(1)),
        purchases,
        revenue,
      };
    });

    const totalRows = dailySeries.length + channels.length;
    const result: SourcedResult<Ga4TrafficSummary> = {
      data: {
        totals,
        channels,
        landingPages,
        dailySeries,
        propertyTimezone: cfg.timezone,
        quota: lastKnownQuota,
      },
      provenance: {
        source: `GA4 Data API (Property ${cfg.propertyId})`,
        asOfIst,
        rowCount: totalRows,
        status: totalRows > 0 ? "ok" : "empty",
        note: `Cached 30m · GA4 property timezone: ${cfg.timezone}`,
      },
    };

    reportCache.set(cacheKey, { expiresAt: Date.now() + REPORT_CACHE_TTL_MS, value: result });
    return result;
  } catch (err: any) {
    return {
      data: null,
      provenance: {
        source: `GA4 Data API (Property ${cfg.propertyId})`,
        asOfIst,
        rowCount: 0,
        status: "error",
        error: err?.message || "GA4 Data API request failed",
      },
    };
  }
}

export async function fetchGa4DailyPurchases(days: number): Promise<SourcedResult<Ga4DailyPurchasePoint[]>> {
  const traffic = await fetchGa4TrafficSummary(days);
  if (!traffic.data) {
    return { data: [], provenance: traffic.provenance };
  }
  const points: Ga4DailyPurchasePoint[] = traffic.data.dailySeries.map((d) => ({
    day: d.date,
    purchases: d.purchases,
    revenue: d.revenue,
  }));
  return {
    data: points,
    provenance: {
      ...traffic.provenance,
      rowCount: points.length,
    },
  };
}

export async function getGa4SystemStatus(): Promise<{
  connected: boolean;
  status: DataProvenance["status"];
  propertyId: string | null;
  timezone: string;
  quota: Ga4PropertyQuota | null;
  error?: string | null;
  missingEnv: string[];
}> {
  const cfg = getGa4ConfigCheck();
  if (!cfg.configured) {
    return {
      connected: false,
      status: cfg.propertyIdFormatError ? "error" : "not_connected",
      propertyId: cfg.propertyId,
      timezone: cfg.timezone,
      quota: null,
      error: cfg.propertyIdFormatError || "GA4 not connected",
      missingEnv: cfg.missingEnv,
    };
  }

  try {
    await runGa4Report({
      dateRanges: [{ startDate: "1daysAgo", endDate: "today" }],
      metrics: [{ name: "sessions" }],
      limit: 1,
    });
    return {
      connected: true,
      status: "ok",
      propertyId: cfg.propertyId,
      timezone: cfg.timezone,
      quota: lastKnownQuota,
      error: null,
      missingEnv: [],
    };
  } catch (err: any) {
    return {
      connected: false,
      status: "error",
      propertyId: cfg.propertyId,
      timezone: cfg.timezone,
      quota: lastKnownQuota,
      error: err?.message || lastGa4Error?.message || "GA4 unreachable",
      missingEnv: [],
    };
  }
}
