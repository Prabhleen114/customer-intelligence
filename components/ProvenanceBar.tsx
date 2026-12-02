"use client";

import React from "react";
import { AlertTriangle, Database, RefreshCw } from "lucide-react";
import { DataProvenance } from "@/lib/types";

export function formatInr(amount: number): string {
  return `₹${Math.round(amount || 0).toLocaleString("en-IN")}`;
}

export function ProvenanceLine({ provenance }: { provenance?: DataProvenance | null }) {
  if (!provenance) return null;
  const statusLabel =
    provenance.status === "ok"
      ? "Verified"
      : provenance.status === "empty"
      ? "No data yet"
      : provenance.status === "not_connected"
      ? "Not connected"
      : "Source error";

  const statusColor =
    provenance.status === "ok"
      ? "text-emerald-700"
      : provenance.status === "empty"
      ? "text-slate-600"
      : provenance.status === "not_connected"
      ? "text-amber-700"
      : "text-red-700";

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 font-mono-num">
      <span className={`font-medium ${statusColor}`}>{statusLabel}</span>
      <span aria-hidden="true">·</span>
      <span>Source: {provenance.source}</span>
      <span aria-hidden="true">·</span>
      <span>As of {provenance.asOfIst}</span>
      <span aria-hidden="true">·</span>
      <span>{provenance.rowCount.toLocaleString("en-IN")} rows</span>
      {provenance.lastEventAtIst && (
        <>
          <span aria-hidden="true">·</span>
          <span>Last event: {provenance.lastEventAtIst}</span>
        </>
      )}
      {provenance.note && (
        <>
          <span aria-hidden="true">·</span>
          <span>{provenance.note}</span>
        </>
      )}
    </div>
  );
}

export function DataStateBanner({
  provenance,
  title,
  onRetry,
  onOpenSystem,
  onInitializeSchema,
  initializingSchema,
}: {
  provenance?: DataProvenance | null;
  title: string;
  onRetry?: () => void;
  onOpenSystem?: () => void;
  onInitializeSchema?: () => void;
  initializingSchema?: boolean;
}) {
  if (!provenance || provenance.status === "ok") return null;

  if (provenance.status === "not_connected") {
    return (
      <div className="bg-white border border-amber-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-amber-800 font-medium text-sm">
              <Database className="w-4 h-4 shrink-0" />
              <span>{title}: Source Not Connected</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              {provenance.error || `Connect ${provenance.source} to populate this view. Zero placeholder or simulated figures are shown.`}
            </p>
            {provenance.missingEnv && provenance.missingEnv.length > 0 && (
              <p className="text-xs text-slate-500 font-mono-num pt-1">
                Missing environment variables: {provenance.missingEnv.join(", ")}
              </p>
            )}
          </div>
          {onOpenSystem && (
            <button
              type="button"
              onClick={onOpenSystem}
              className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Open System Health
            </button>
          )}
        </div>
      </div>
    );
  }

  if (provenance.status === "error") {
    const showMigrateBtn =
      Boolean(onInitializeSchema) &&
      (Boolean(provenance.needsMigration) ||
        String(provenance.error || "").includes("does not exist") ||
        String(provenance.error || "").includes("not migrated"));

    return (
      <div className="bg-white border border-red-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-red-700 font-medium text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{title}: Data Source Error ({provenance.source})</span>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{provenance.error}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {showMigrateBtn && (
              <button
                type="button"
                disabled={initializingSchema}
                onClick={onInitializeSchema}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                {initializingSchema ? "Initializing Tables..." : "Initialize Analytics Tables"}
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Query
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // status === "empty"
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <h3 className="text-sm font-semibold text-slate-900">{title}: No data yet</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Connected to {provenance.source}, and the query succeeded with zero matching rows for this period and segment.
            {provenance.lastEventAtIst
              ? ` Last verified event received at ${provenance.lastEventAtIst}.`
              : " No live storefront events have been ingested yet."}
          </p>
        </div>
        {onOpenSystem && (
          <button
            type="button"
            onClick={onOpenSystem}
            className="px-3.5 py-2 text-xs font-medium text-[#047857] border border-[#047857]/30 hover:bg-emerald-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            View Tracker & Setup
          </button>
        )}
      </div>
    </div>
  );
}

export function LoadingGrid() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="h-3.5 w-28 bg-slate-200 rounded animate-pulse" />
            <div className="h-7 w-36 bg-slate-200 rounded animate-pulse" />
            <div className="h-3 w-44 bg-slate-100 rounded animate-pulse" />
          </div>
        ))}
      </div>
      <div className="bg-white border border-slate-200 rounded-lg p-6 h-72 animate-pulse" />
    </div>
  );
}
