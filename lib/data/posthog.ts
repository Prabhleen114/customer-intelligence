import { DataProvenance, SourcedResult } from "@/lib/types";
import { getIstNowString } from "@/lib/db";

export interface PostHogStatus {
  connected: boolean;
  status: DataProvenance["status"];
  host: string;
  projectId: string | null;
  missingEnv: string[];
  error?: string | null;
  recentEventCount?: number;
}

export function getPostHogConfig() {
  const apiKey = (process.env.POSTHOG_API_KEY || "").trim();
  const projectId = (process.env.POSTHOG_PROJECT_ID || "").trim();
  const host = (process.env.POSTHOG_HOST || "https://app.posthog.com").trim().replace(/\/+$/, "");
  const missingEnv: string[] = [];
  if (!apiKey) missingEnv.push("POSTHOG_API_KEY");
  if (!projectId) missingEnv.push("POSTHOG_PROJECT_ID");

  return {
    configured: missingEnv.length === 0,
    apiKey,
    projectId: projectId || null,
    host,
    missingEnv,
  };
}

export function buildPostHogReplayUrl(posthogSessionId?: string | null): string | null {
  if (!posthogSessionId) return null;
  const cfg = getPostHogConfig();
  if (!cfg.projectId) return null;
  return `${cfg.host}/project/${encodeURIComponent(cfg.projectId)}/replay/${encodeURIComponent(posthogSessionId)}`;
}

export async function getPostHogSystemStatus(): Promise<PostHogStatus> {
  const cfg = getPostHogConfig();
  if (!cfg.configured || !cfg.projectId) {
    return {
      connected: false,
      status: "not_connected",
      host: cfg.host,
      projectId: cfg.projectId,
      missingEnv: cfg.missingEnv,
      error: "PostHog not connected. Configure POSTHOG_API_KEY and POSTHOG_PROJECT_ID.",
    };
  }

  try {
    const res = await fetch(
      `${cfg.host}/api/projects/${encodeURIComponent(cfg.projectId)}/events/?limit=5`,
      {
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
      }
    );

    if (res.status === 401 || res.status === 403) {
      return {
        connected: false,
        status: "error",
        host: cfg.host,
        projectId: cfg.projectId,
        missingEnv: [],
        error: `PostHog API returned HTTP ${res.status}. Verify Personal API Key scopes (events:read, session_recording:read).`,
      };
    }

    if (!res.ok) {
      return {
        connected: false,
        status: "error",
        host: cfg.host,
        projectId: cfg.projectId,
        missingEnv: [],
        error: `PostHog API error (HTTP ${res.status}).`,
      };
    }

    const json = await res.json();
    const count = Array.isArray(json.results) ? json.results.length : 0;
    return {
      connected: true,
      status: count > 0 ? "ok" : "empty",
      host: cfg.host,
      projectId: cfg.projectId,
      missingEnv: [],
      error: null,
      recentEventCount: count,
    };
  } catch (err: any) {
    return {
      connected: false,
      status: "error",
      host: cfg.host,
      projectId: cfg.projectId,
      missingEnv: [],
      error: err?.message || "PostHog unreachable",
    };
  }
}

export async function fetchPostHogSessionRecordings(
  limit = 20
): Promise<
  SourcedResult<
    Array<{
      id: string;
      distinct_id: string;
      start_time: string;
      recording_duration: number;
      active_seconds: number;
      replay_url: string | null;
    }>
  >
> {
  const cfg = getPostHogConfig();
  const asOfIst = getIstNowString();

  if (!cfg.configured || !cfg.projectId) {
    return {
      data: [],
      provenance: {
        source: "PostHog API",
        asOfIst,
        rowCount: 0,
        status: "not_connected",
        missingEnv: cfg.missingEnv,
        error: "PostHog not connected.",
      },
    };
  }

  try {
    const res = await fetch(
      `${cfg.host}/api/projects/${encodeURIComponent(cfg.projectId)}/session_recordings/?limit=${limit}`,
      {
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      return {
        data: [],
        provenance: {
          source: "PostHog API",
          asOfIst,
          rowCount: 0,
          status: "error",
          error: `PostHog session recordings request failed (HTTP ${res.status})`,
        },
      };
    }

    const json = await res.json();
    const items = (json.results || []).map((rec: any) => ({
      id: String(rec.id),
      distinct_id: String(rec.distinct_id || "anonymous"),
      start_time: rec.start_time,
      recording_duration: Number(rec.recording_duration || 0),
      active_seconds: Number(rec.active_seconds || 0),
      replay_url: buildPostHogReplayUrl(rec.id),
    }));

    return {
      data: items,
      provenance: {
        source: `PostHog Project ${cfg.projectId}`,
        asOfIst,
        rowCount: items.length,
        status: items.length > 0 ? "ok" : "empty",
      },
    };
  } catch (err: any) {
    return {
      data: [],
      provenance: {
        source: "PostHog API",
        asOfIst,
        rowCount: 0,
        status: "error",
        error: err?.message || "PostHog API request failed",
      },
    };
  }
}
