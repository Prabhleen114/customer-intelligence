"use client";

import React, { useState } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import {
  Sparkles,
  FlaskConical,
  Play,
  Copy,
  Check,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Database,
  Trash2,
} from "lucide-react";
import { DataStateBanner, formatInr, ProvenanceLine } from "@/components/ProvenanceBar";
import { getBrowserTrackerSnippet } from "@/lib/tracker-snippet";
import {
  AiDiagnosticBrief,
  CustomerSegment,
  DashboardPageKey,
  DatePeriod,
  EnvVarCheck,
  ExperimentRecord,
  StandingFlag,
} from "@/lib/types";

interface AdvancedViewProps {
  payload: any;
  period: DatePeriod;
  segment: CustomerSegment;
  includeSynthetic: boolean;
  onRefresh: () => void;
  onNavigate: (page: DashboardPageKey, causeFilter?: string) => void;
  apiPost: (body: Record<string, any>) => Promise<any>;
  onResolveFlag?: (visitorKey: string, flag: string) => Promise<void>;
  onInitializeSchema?: () => void;
  initializingSchema?: boolean;
}

// ===========================================================================
// 6. TRAFFIC INTELLIGENCE (GA4 Data API + First-Party UTM + Reconciliation)
// ===========================================================================
export function TrafficIntelligenceView({
  payload,
  onRefresh,
  onNavigate,
}: AdvancedViewProps) {
  const ga4 = payload?.ga4;
  const ga4Data = ga4?.data;
  const ga4Prov = ga4?.provenance;
  const firstPartyChannels = payload?.firstPartyChannels || [];
  const reconciliation = payload?.reconciliation;
  const reconRows = reconciliation?.data || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Traffic & Acquisition Intelligence (GA4 + First-Party)
        </h2>
        <ProvenanceLine provenance={ga4Prov} />
      </div>

      <DataStateBanner
        provenance={ga4Prov}
        title="Google Analytics 4 Data API"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
      />

      {ga4Data && (
        <>
          {/* GA4 Totals Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">GA4 Sessions</p>
              <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
                {ga4Data.totals.sessions.toLocaleString("en-IN")}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono-num">
                Timezone: {ga4Data.propertyTimezone}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Active Users</p>
              <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
                {ga4Data.totals.activeUsers.toLocaleString("en-IN")}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono-num">
                New: {ga4Data.totals.newUsers.toLocaleString("en-IN")} · Returning:{" "}
                {ga4Data.totals.returningUsers.toLocaleString("en-IN")}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">GA4 Ecommerce Purchases</p>
              <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
                {ga4Data.totals.ecommercePurchases.toLocaleString("en-IN")}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono-num">
                GA4 Purchase Revenue: {formatInr(ga4Data.totals.purchaseRevenue)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">GA4 API Quota Remaining</p>
              <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
                {ga4Data.quota?.tokensPerHour?.remaining != null
                  ? ga4Data.quota.tokensPerHour.remaining.toLocaleString("en-IN")
                  : "—"}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono-num">
                Tokens/hr · Day remaining:{" "}
                {ga4Data.quota?.tokensPerDay?.remaining != null
                  ? ga4Data.quota.tokensPerDay.remaining.toLocaleString("en-IN")
                  : "—"}
              </p>
            </div>
          </div>

          {/* Daily Traffic Trend */}
          {ga4Data.dailySeries.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-6">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Daily Sessions, New Users & Returning Users (GA4)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  30-minute server-side cached GA4 Data API v1beta report
                </p>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={ga4Data.dailySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748B" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#64748B" }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area
                      type="monotone"
                      dataKey="sessions"
                      name="Sessions"
                      stroke="#0F172A"
                      fill="#E2E8F0"
                    />
                    <Area
                      type="monotone"
                      dataKey="newUsers"
                      name="New Users"
                      stroke="#047857"
                      fill="#D1FAE5"
                    />
                    <Area
                      type="monotone"
                      dataKey="returningUsers"
                      name="Returning Users"
                      stroke="#0284C7"
                      fill="#E0F2FE"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* GA4 Channels & Landing Pages */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Acquisition by Source / Medium / Campaign (GA4)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Source / Medium</th>
                      <th className="px-4 py-2.5 font-medium">Campaign</th>
                      <th className="px-4 py-2.5 font-medium text-right">Sessions</th>
                      <th className="px-4 py-2.5 font-medium text-right">Purchases</th>
                      <th className="px-4 py-2.5 font-medium text-right">Conv %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ga4Data.channels.map((ch: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-slate-800 font-medium">{ch.sourceMedium}</td>
                        <td className="px-4 py-2.5 text-slate-600 text-xs">{ch.campaign}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                          {ch.sessions.toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                          {ch.purchases.toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-900 font-medium">
                          {ch.conversionRatePct}%
                        </td>
                      </tr>
                    ))}
                    {ga4Data.channels.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                          No GA4 channel rows returned for this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Landing Page Performance (GA4)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Landing Page</th>
                      <th className="px-4 py-2.5 font-medium text-right">Sessions</th>
                      <th className="px-4 py-2.5 font-medium text-right">Bounce %</th>
                      <th className="px-4 py-2.5 font-medium text-right">Purchases</th>
                      <th className="px-4 py-2.5 font-medium text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ga4Data.landingPages.map((lp: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-slate-800 font-mono-num text-xs truncate max-w-[200px]">
                          {lp.landingPage}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                          {lp.sessions.toLocaleString("en-IN")}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-600">
                          {lp.bounceRatePct}%
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                          {lp.purchases}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-slate-900 font-medium">
                          {formatInr(lp.revenue)}
                        </td>
                      </tr>
                    ))}
                    {ga4Data.landingPages.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                          No GA4 landing page rows returned for this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* First-Party UTM Quality */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            First-Party UTM Session Quality & Lost Cart Value (PostgreSQL)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            First-touch UTM attribution captured on ekorabazaar.in sessions
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Source</th>
                <th className="px-4 py-2.5 font-medium">Medium</th>
                <th className="px-4 py-2.5 font-medium text-right">Sessions</th>
                <th className="px-4 py-2.5 font-medium text-right">Purchases</th>
                <th className="px-4 py-2.5 font-medium text-right">Conv %</th>
                <th className="px-4 py-2.5 font-medium text-right">Lost Cart Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {firstPartyChannels.map((ch: any, idx: number) => (
                <tr key={idx} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-medium text-slate-900">{ch.source}</td>
                  <td className="px-4 py-2.5 text-slate-600">{ch.medium}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{ch.sessions}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{ch.purchases}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{ch.conversionPct}%</td>
                  <td className="px-4 py-2.5 text-right font-mono-num text-amber-800 font-medium">
                    {formatInr(ch.lostCartValue)}
                  </td>
                </tr>
              ))}
              {firstPartyChannels.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                    No first-party UTM sessions recorded yet for this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Reconciliation */}
      {reconRows.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Daily Purchase Reconciliation (Backend DB vs First-Party Events vs GA4)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Source of truth is verified backend orders; gaps above 5% trigger a tracking audit alert
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Day (IST)</th>
                  <th className="px-4 py-2.5 font-medium text-right">DB Orders</th>
                  <th className="px-4 py-2.5 font-medium text-right">Event Purchases</th>
                  <th className="px-4 py-2.5 font-medium text-right">GA4 Purchases</th>
                  <th className="px-4 py-2.5 font-medium text-right">DB vs Event Gap</th>
                  <th className="px-4 py-2.5 font-medium">Audit Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reconRows.map((row: any) => (
                  <tr key={row.dayIst} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono-num text-slate-800">{row.dayIst}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{row.dbOrders}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{row.eventPurchases}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {row.ga4Purchases != null ? row.ga4Purchases : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {row.dbVsEventGapPct != null ? `${row.dbVsEventGapPct}%` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {row.warning ? (
                        <span className="text-red-700 font-medium">{row.warningReason || "Gap > 5%"}</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Reconciled</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// 7. B2B / B2C ANALYTICS
// ===========================================================================
export function B2bB2cAnalyticsView({
  payload,
  onRefresh,
  onNavigate,
  onInitializeSchema,
  initializingSchema,
}: AdvancedViewProps) {
  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  const { comparison, topAccounts, top10ConcentrationPct } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          B2B Wholesale vs B2C Retail Analytics
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="B2B / B2C Segmentation"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Side-by-side comparison table */}
      {comparison.length > 0 && (
        <>
          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Average vs Median Cart Value by Segment (₹)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Median cart value protects wholesale benchmarking from single outlier bulk orders
              </p>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={comparison}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="segment" tick={{ fontSize: 12, fill: "#475569" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748B" }} />
                  <Tooltip formatter={(v: any) => formatInr(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="avgCartValue" name="Average Cart (₹)" fill="#0F172A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="medianCartValue" name="Median Cart (₹)" fill="#047857" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Segment Funnel & Friction Breakdown
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Segment</th>
                    <th className="px-4 py-2.5 font-medium text-right">Sessions</th>
                    <th className="px-4 py-2.5 font-medium text-right">Purchases</th>
                    <th className="px-4 py-2.5 font-medium text-right">Conv %</th>
                    <th className="px-4 py-2.5 font-medium text-right">Avg Cart</th>
                    <th className="px-4 py-2.5 font-medium text-right">Median Cart</th>
                    <th className="px-4 py-2.5 font-medium text-right">Tier Confusion</th>
                    <th className="px-4 py-2.5 font-medium text-right">GST Blocks</th>
                    <th className="px-4 py-2.5 font-medium text-right">WhatsApp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comparison.map((row: any) => (
                    <tr key={row.segment} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.segment}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{row.sessions.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{row.purchases.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3 text-right font-mono-num font-medium text-[#047857]">
                        {row.conversionPct}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatInr(row.avgCartValue)}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatInr(row.medianCartValue)}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{row.tierConfusionSessions}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{row.gstBlockSessions}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{row.whatsappDivertedSessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Top 10 B2B Account Revenue Concentration */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Top-10 B2B Account Revenue Concentration
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Measures dependency risk on key wholesale accounts
            </p>
          </div>
          <div className="text-right font-mono-num">
            <span className="text-xs text-slate-500">Top-10 Share: </span>
            <span className="text-base font-semibold text-slate-900">{top10ConcentrationPct}%</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Account / Visitor Key</th>
                <th className="px-4 py-2.5 font-medium text-right">Completed Orders</th>
                <th className="px-4 py-2.5 font-medium text-right">Lifetime Net Revenue</th>
                <th className="px-4 py-2.5 font-medium text-right">Revenue Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {topAccounts.map((acc: any) => (
                <tr key={acc.account_id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono-num text-xs text-slate-800">{acc.account_id}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{acc.orders_total}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num font-medium text-slate-900">
                    {formatInr(acc.lifetime_net_revenue)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                    {acc.shareOfRevenuePct}%
                  </td>
                </tr>
              ))}
              {topAccounts.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                    No B2B lifetime revenue records present in customer_features yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// 8. RETENTION (RFM, Cohorts, Standing Flags & Kaplan-Meier Survival)
// ===========================================================================
export function RetentionView({
  payload,
  onRefresh,
  onNavigate,
  onResolveFlag,
  onInitializeSchema,
  initializingSchema,
}: AdvancedViewProps) {
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  const { standingFlags, rfmSummary, cohorts, survival } = data;

  const handleResolve = async (flag: StandingFlag) => {
    if (!onResolveFlag) return;
    setResolvingKey(`${flag.visitor_key}:${flag.flag}`);
    try {
      await onResolveFlag(flag.visitor_key, flag.flag);
      onRefresh();
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Retention Cohorts, Repeat Flags & Survival Analysis
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Retention & Customer Lifecycle"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* RFM Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        {[
          { label: "Champions", val: rfmSummary.champions, hint: "3+ orders, ≤45d, ≥₹15k" },
          { label: "Active Repeat", val: rfmSummary.activeRepeat, hint: "2+ orders, ≤60d" },
          { label: "One-Time Buyers", val: rfmSummary.oneTime, hint: "1 order, ≤60d" },
          { label: "At Risk", val: rfmSummary.atRisk, hint: "61–90 days inactive" },
          { label: "Dormant", val: rfmSummary.dormant, hint: "90+ days inactive" },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono-num">
              {item.val.toLocaleString("en-IN")}
            </p>
            <p className="mt-1 text-xs text-slate-500">{item.hint}</p>
          </div>
        ))}
      </div>

      {/* Cohorts & Survival */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <h3 className="text-sm font-semibold text-slate-900">Monthly Buyer Cohort Repeat Rate</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Share of buyers in each monthly cohort placing 2+ verified orders
          </p>
          {cohorts.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...cohorts].reverse()}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="cohortMonth" tick={{ fontSize: 11, fill: "#64748B" }} />
                  <YAxis unit="%" tick={{ fontSize: 11, fill: "#64748B" }} />
                  <Tooltip />
                  <Bar dataKey="repeatRatePct" name="Repeat Rate %" fill="#047857" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-8 text-center">
              No monthly buyer cohorts recorded yet.
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Kaplan-Meier Buyer Retention Survival Curve
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {survival.note}
              </p>
            </div>
            <span className="text-xs font-mono-num text-slate-600 shrink-0">
              n = {survival.sampleSize} / {survival.minRequired}
            </span>
          </div>

          {survival.status === "ready" && survival.curve.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={survival.curve}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="day" name="Days" tick={{ fontSize: 11, fill: "#64748B" }} />
                  <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: "#64748B" }} />
                  <Tooltip />
                  <Area
                    type="stepAfter"
                    dataKey="survivalProbability"
                    name="Active Probability"
                    stroke="#0F172A"
                    fill="#E2E8F0"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="py-10 text-center border border-dashed border-slate-200 rounded-md">
              <p className="text-sm font-medium text-slate-700">Too early for survival estimation</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Survival analysis unlocks automatically once at least {survival.minRequired} verified buyers have completed orders.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Standing Repeat-Buyer Flags */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Standing Repeat-Buyer Flags (Reorder Due & High-Value at Risk)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Requires 3+ completed orders for high-confidence reorder cadence; 2-order buyers are marked Low Confidence and held from automated nudges
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {standingFlags.map((f: StandingFlag) => {
            const key = `${f.visitor_key}:${f.flag}`;
            return (
              <div key={key} className="p-5 flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="font-semibold text-slate-900">{f.flag_label}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono-num text-xs text-slate-700">{f.visitor_key}</span>
                    <span className="text-slate-400">·</span>
                    <span
                      className={`text-xs font-medium ${
                        f.confidence === "high" ? "text-[#047857]" : "text-amber-700"
                      }`}
                    >
                      Confidence: {f.confidence}
                    </span>
                  </div>
                  <ul className="text-xs text-slate-600 list-disc pl-4 space-y-0.5">
                    {f.evidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                  {f.action && (
                    <p className="text-xs text-slate-800 pt-1">
                      <span className="font-medium">Recommended action:</span> {f.action}
                    </p>
                  )}
                </div>
                {onResolveFlag && (
                  <button
                    type="button"
                    disabled={resolvingKey === key}
                    onClick={() => handleResolve(f)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                  >
                    {resolvingKey === key ? "Resolving..." : "Mark Resolved"}
                  </button>
                )}
              </div>
            );
          })}
          {standingFlags.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">
              No active standing repeat-buyer flags right now.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// 9. AI RECOMMENDATIONS & ML WORKBENCH
// ===========================================================================
export function AiRecommendationsView({
  payload,
  period,
  segment,
  includeSynthetic,
  onRefresh,
  onNavigate,
  apiPost,
  onInitializeSchema,
  initializingSchema,
}: AdvancedViewProps) {
  const [scope, setScope] = useState("Full Funnel & Checkout");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [draftMessage, setDraftMessage] = useState<string | null>(null);

  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  const { savedBriefs, logisticModel, anomalies, xgboostGate } = data;

  const handleGenerateBrief = async () => {
    setGenerating(true);
    setGenError(null);
    try {
      await apiPost({
        action: "generate_ai_diagnostic",
        scope,
        period,
        segment,
        includeSynthetic,
      });
      onRefresh();
    } catch (err: any) {
      setGenError(err?.message || "Failed to generate AI diagnostic brief.");
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateDraftExperiment = async (brief: AiDiagnosticBrief) => {
    setDraftingId(brief.diagnostic_id);
    setDraftMessage(null);
    try {
      const exp = brief.proposed_experiment;
      const slug = (exp?.name || "ai_proposed_test")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 48);

      await apiPost({
        action: "create_experiment",
        experiment: {
          name: (exp?.name || brief.problem_detected).slice(0, 120),
          hypothesis: (exp?.hypothesis || brief.recommended_investigation).slice(0, 500),
          feature_flag_key: slug || "ai_draft_flag",
          target_segment: segment,
          primary_metric: (exp?.primary_metric || "incremental_gross_margin").slice(0, 80),
          holdout_pct: 10,
        },
      });
      setDraftMessage(`Draft experiment "${exp?.name || brief.problem_detected}" saved to Experiments (Auto-deploy disabled).`);
    } catch (err: any) {
      setGenError(err?.message || "Could not create draft experiment.");
    } finally {
      setDraftingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          AI Diagnostics & Statistical ML Workbench
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="ML & Diagnostics Data"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* ML Models Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Logistic Regression */}
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{logisticModel.model_name}</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                80/20 held-out evaluation compared strictly against majority-class baseline
              </p>
            </div>
            <span
              className={`text-xs font-medium font-mono-num ${
                logisticModel.status === "ready" ? "text-[#047857]" : "text-amber-700"
              }`}
            >
              {logisticModel.status === "ready" ? "Evaluated" : "Too early"}
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">{logisticModel.note}</p>

          {logisticModel.status === "ready" ? (
            <>
              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Holdout Accuracy</p>
                  <p className="text-base font-semibold text-slate-900 font-mono-num mt-0.5">
                    {((logisticModel.model_accuracy || 0) * 100).toFixed(1)}%
                  </p>
                  <p className="text-xs text-slate-500 font-mono-num">
                    Base: {((logisticModel.baseline_accuracy || 0) * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">ROC AUC (Holdout)</p>
                  <p className="text-base font-semibold text-slate-900 font-mono-num mt-0.5">
                    {logisticModel.model_auc_approx?.toFixed(3) ?? "—"}
                  </p>
                  <p className="text-xs text-slate-500 font-mono-num">
                    n = {logisticModel.holdout_size}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Log Loss</p>
                  <p className="text-base font-semibold text-slate-900 font-mono-num mt-0.5">
                    {logisticModel.model_log_loss?.toFixed(3) ?? "—"}
                  </p>
                  <p className="text-xs text-slate-500 font-mono-num">
                    Base: {logisticModel.baseline_log_loss?.toFixed(3) ?? "—"}
                  </p>
                </div>
              </div>

              {logisticModel.top_features && logisticModel.top_features.length > 0 && (
                <div className="pt-2">
                  <p className="text-xs font-semibold text-slate-700 mb-2">
                    Top Standardized Feature Weights
                  </p>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {logisticModel.top_features.map((feat: any) => (
                      <div
                        key={feat.feature}
                        className="px-3 py-2 flex items-center justify-between text-xs"
                      >
                        <span className="font-mono-num text-slate-800">{feat.feature}</span>
                        <span
                          className={`font-mono-num font-medium ${
                            feat.direction === "increases_conversion"
                              ? "text-[#047857]"
                              : "text-red-700"
                          }`}
                        >
                          {feat.weight >= 0 ? "+" : ""}
                          {feat.weight.toFixed(3)} (
                          {feat.direction === "increases_conversion" ? "lifts" : "drags"})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 font-mono-num">
              Labelled sessions available: {logisticModel.sample_size} / {logisticModel.required_min_samples} minimum required
            </div>
          )}
        </div>

        {/* XGBoost + SHAP Gate & Rolling Z-Score Anomalies */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                XGBoost + SHAP Explainability Gate (Python FastAPI)
              </h3>
              <span
                className={`text-xs font-medium font-mono-num ${
                  xgboostGate.status === "ready" ? "text-[#047857]" : "text-amber-700"
                }`}
              >
                {xgboostGate.status === "ready" ? "Ready" : "Gated"}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{xgboostGate.note}</p>
            <p className="text-xs text-slate-500 font-mono-num">
              Progress: {xgboostGate.labelledSessions.toLocaleString("en-IN")} /{" "}
              {xgboostGate.requiredForXgboostShap.toLocaleString("en-IN")} real sessions
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Rolling Z-Score Anomaly Detection (Last 30 Days)
            </h3>
            {anomalies.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {anomalies.map((a: any, i: number) => (
                  <div key={i} className="py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-900">
                        {a.metric} · {a.dayIst}
                      </span>
                      <span
                        className={`font-mono-num font-semibold ${
                          a.severity === "critical" ? "text-red-700" : "text-amber-700"
                        }`}
                      >
                        z = {a.zScore} ({a.direction})
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{a.summary}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No statistically significant conversion anomalies (|z| ≥ 2.0) detected across available days.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Gemini Verified Diagnostic Generator */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Verified AI Diagnostic Assistant (Grounded Strictly in Stored Metrics)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Synthesizes structured 7-part diagnostic briefs strictly from PostgreSQL, GA4, and ML findings without fabricating metrics or claiming unverified causation
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-800"
            >
              <option value="Full Funnel & Checkout">Full Funnel & Checkout</option>
              <option value="B2B Wholesale Friction">B2B Wholesale Friction</option>
              <option value="Mobile Checkout & Payments">Mobile Checkout & Payments</option>
              <option value="Product Demand & Stockouts">Product Demand & Stockouts</option>
              <option value="Traffic & Acquisition Quality">Traffic & Acquisition Quality</option>
            </select>
            <button
              type="button"
              disabled={generating}
              onClick={handleGenerateBrief}
              className="px-4 py-2 text-xs font-medium bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {generating ? "Analyzing Verified Data..." : "Run Verified Diagnostic"}
            </button>
          </div>
        </div>

        {genError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {genError}
          </div>
        )}
        {draftMessage && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center justify-between gap-2">
            <span>{draftMessage}</span>
            <button
              type="button"
              onClick={() => onNavigate("experiments")}
              className="font-medium underline whitespace-nowrap"
            >
              Open Experiments
            </button>
          </div>
        )}

        {/* Saved Briefs */}
        <div className="space-y-4 pt-2">
          {savedBriefs.map((brief: AiDiagnosticBrief) => (
            <div
              key={brief.diagnostic_id}
              className="border border-slate-200 rounded-lg p-5 space-y-4 bg-slate-50/40"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500 font-mono-num">
                    {brief.scope} · {brief.created_at_ist} · Model: {brief.model_used}
                  </p>
                  <h4 className="mt-1 text-base font-semibold text-slate-900">
                    {brief.problem_detected}
                  </h4>
                </div>
                <button
                  type="button"
                  disabled={draftingId === brief.diagnostic_id}
                  onClick={() => handleCreateDraftExperiment(brief)}
                  className="px-3 py-1.5 text-xs font-medium text-[#047857] bg-white border border-[#047857]/30 hover:bg-emerald-50 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  {draftingId === brief.diagnostic_id ? "Saving..." : "Draft Experiment"}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-700">Supporting Evidence</p>
                  <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                    {brief.supporting_evidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-700">Potential Contributing Factors</p>
                  <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                    {brief.contributing_factors.map((cf, i) => (
                      <li key={i}>{cf}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2 border-t border-slate-200">
                <div>
                  <p className="font-semibold text-slate-700">Affected Segment</p>
                  <p className="text-slate-600 mt-0.5">{brief.affected_segment}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700">Estimated Financial Impact</p>
                  <p className="text-slate-800 font-medium mt-0.5">{brief.estimated_financial_impact}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700">Recommended Investigation</p>
                  <p className="text-slate-600 mt-0.5">{brief.recommended_investigation}</p>
                </div>
              </div>

              {brief.proposed_experiment?.name && (
                <div className="p-3.5 bg-white border border-slate-200 rounded-md text-xs space-y-1">
                  <p className="font-semibold text-slate-900">
                    Proposed Manual A/B Experiment: {brief.proposed_experiment.name}
                  </p>
                  <p className="text-slate-600">{brief.proposed_experiment.hypothesis}</p>
                  <p className="text-slate-500 font-mono-num">
                    Control: {brief.proposed_experiment.control} · Variant: {brief.proposed_experiment.variant} · Primary metric: {brief.proposed_experiment.primary_metric} · Min sample/group: {brief.proposed_experiment.min_sample_per_group}
                  </p>
                </div>
              )}

              <p className="text-xs text-slate-500">
                <span className="font-medium text-slate-700">Confidence & Caveats:</span>{" "}
                {brief.confidence_assessment}
              </p>
            </div>
          ))}

          {savedBriefs.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-6">
              No AI diagnostic briefs saved yet. Select a scope and click &quot;Run Verified Diagnostic&quot; once data is available.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// 10. EXPERIMENTS & HOLDOUT ATTRIBUTION
// ===========================================================================
export function ExperimentsView({
  payload,
  onRefresh,
  onNavigate,
  apiPost,
  onInitializeSchema,
  initializingSchema,
}: AdvancedViewProps) {
  const [name, setName] = useState("");
  const [flagKey, setFlagKey] = useState("");
  const [targetSegment, setTargetSegment] = useState<"all" | "b2b" | "b2c">("all");
  const [primaryMetric, setPrimaryMetric] = useState("incremental_gross_margin");
  const [holdoutPct, setHoldoutPct] = useState(10);
  const [hypothesis, setHypothesis] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  const { experiments, holdoutSummary, recentActions } = data;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPost({
        action: "create_experiment",
        experiment: {
          name: name.trim(),
          hypothesis: hypothesis.trim(),
          feature_flag_key: flagKey.trim().toLowerCase(),
          target_segment: targetSegment,
          primary_metric: primaryMetric.trim(),
          holdout_pct: Number(holdoutPct),
        },
      });
      setName("");
      setFlagKey("");
      setHypothesis("");
      onRefresh();
    } catch (err: any) {
      setError(err?.message || "Failed to create draft experiment.");
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (experimentId: string, status: string) => {
    try {
      await apiPost({
        action: "update_experiment_status",
        experiment_id: experimentId,
        status,
      });
      onRefresh();
    } catch (err: any) {
      setError(err?.message || "Failed to update experiment status.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Experiments & 10% Holdout Attribution
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Experiments & Attribution"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Holdout Monitor */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              10% Deterministic Holdout Attribution Monitor
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Measures true incremental gross margin of recovery actions against uncontacted holdout visitors
            </p>
          </div>
          <span
            className={`text-xs font-medium font-mono-num ${
              holdoutSummary.isTooEarly ? "text-amber-700" : "text-[#047857]"
            }`}
          >
            {holdoutSummary.isTooEarly ? "Too early" : "Statistically evaluable"}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Treated Group (90%)</p>
            <p className="mt-1 text-xl font-semibold text-slate-900 font-mono-num">
              {holdoutSummary.treatedConversionPct}%
            </p>
            <p className="text-xs text-slate-500 font-mono-num">
              {holdoutSummary.treatedPurchases} / {holdoutSummary.treatedCount} visitors
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Holdout Control (10%)</p>
            <p className="mt-1 text-xl font-semibold text-slate-900 font-mono-num">
              {holdoutSummary.holdoutConversionPct}%
            </p>
            <p className="text-xs text-slate-500 font-mono-num">
              {holdoutSummary.holdoutPurchases} / {holdoutSummary.holdoutCount} visitors
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Incremental Lift</p>
            <p className="mt-1 text-xl font-semibold text-slate-900 font-mono-num">
              {holdoutSummary.incrementalConversionPct >= 0 ? "+" : ""}
              {holdoutSummary.incrementalConversionPct} pp
            </p>
            <p className="text-xs text-slate-500">Treated minus Holdout</p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Verified Gross Margin</p>
            <p className="mt-1 text-xl font-semibold text-slate-900 font-mono-num">
              {formatInr(holdoutSummary.treatedMarginInr)}
            </p>
            <p className="text-xs text-slate-500 font-mono-num">
              Holdout: {formatInr(holdoutSummary.holdoutMarginInr)}
            </p>
          </div>
        </div>

        {holdoutSummary.isTooEarly && holdoutSummary.tooEarlyReason && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5">
            {holdoutSummary.tooEarlyReason}
          </p>
        )}
      </div>

      {/* Manual Experiment Registry */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3.5 h-fit"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Create Draft Experiment</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-deploy is permanently disabled. Feature flags roll out only via manual engineering approval.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Experiment Name</label>
            <input
              type="text"
              required
              minLength={3}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Inline free-shipping progress bar"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Feature Flag Key (lowercase & underscores)
            </label>
            <input
              type="text"
              required
              pattern="[a-z0-9_]+"
              value={flagKey}
              onChange={(e) => setFlagKey(e.target.value)}
              placeholder="cart_free_shipping_bar_v1"
              className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Segment</label>
              <select
                value={targetSegment}
                onChange={(e) => setTargetSegment(e.target.value as any)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All Traffic</option>
                <option value="b2b">B2B Wholesale</option>
                <option value="b2c">B2C Retail</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Holdout %</label>
              <input
                type="number"
                min={5}
                max={50}
                value={holdoutPct}
                onChange={(e) => setHoldoutPct(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Primary Metric</label>
            <input
              type="text"
              required
              value={primaryMetric}
              onChange={(e) => setPrimaryMetric(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Hypothesis</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              placeholder="Showing exact rupees remaining for free shipping in the cart drawer reduces shipping-shock exits..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          {error && <p className="text-xs text-red-700">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2 px-3 bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white text-xs font-medium rounded-md transition-colors"
          >
            {saving ? "Saving Draft..." : "Save Draft Experiment"}
          </button>
        </form>

        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Registered A/B Experiments (Manual Rollout Only)
              </h3>
            </div>
            <div className="divide-y divide-slate-100">
              {experiments.map((exp: ExperimentRecord) => (
                <div key={exp.experiment_id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2 text-sm">
                        <span className="font-semibold text-slate-900">{exp.name}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono-num text-xs text-slate-600">{exp.feature_flag_key}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-xs font-medium text-slate-700 uppercase">{exp.status}</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">{exp.hypothesis}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(["draft", "running", "paused", "concluded"] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleStatusChange(exp.experiment_id, st)}
                          className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                            exp.status === st
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono-num text-slate-600">
                    <span>
                      Control: {exp.control_rate_pct}% ({exp.control_conversions}/{exp.control_visitors})
                    </span>
                    <span>
                      Variant: {exp.variant_rate_pct}% ({exp.variant_conversions}/{exp.variant_visitors})
                    </span>
                    <span>
                      Lift: {exp.incremental_lift_pct >= 0 ? "+" : ""}
                      {exp.incremental_lift_pct} pp
                    </span>
                    <span>Auto-deploy: Disabled</span>
                    {exp.is_too_early && (
                      <span className="text-amber-700">Too early (&lt;100 visitors/group)</span>
                    )}
                  </div>
                </div>
              ))}
              {experiments.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No experiments registered yet. Create a draft or promote an AI recommendation.
                </div>
              )}
            </div>
          </div>

          {recentActions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Recent Actions & Holdout Log</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2 font-medium">Visitor</th>
                      <th className="px-4 py-2 font-medium">Cause</th>
                      <th className="px-4 py-2 font-medium">Group</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium text-right">Outcome Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentActions.slice(0, 15).map((act: any) => (
                      <tr key={act.action_id}>
                        <td className="px-4 py-2 font-mono-num text-slate-700">{act.visitor_key}</td>
                        <td className="px-4 py-2 text-slate-700">{act.cause}</td>
                        <td className="px-4 py-2 font-mono-num">
                          {act.in_holdout ? "Holdout (10%)" : "Treated (90%)"}
                        </td>
                        <td className="px-4 py-2 text-slate-600">{act.status}</td>
                        <td className="px-4 py-2 text-right font-mono-num">
                          {act.outcome_purchased ? formatInr(act.outcome_margin) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// 11. SYSTEM HEALTH, VERIFICATION SUITE, TRACKER SNIPPET & AUDIT LOG
// ===========================================================================
export function SystemHealthView({
  payload,
  onRefresh,
  apiPost,
  onInitializeSchema,
  initializingSchema,
}: AdvancedViewProps) {
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const [pipelineResult, setPipelineResult] = useState<any>(null);

  const [synthRunning, setSynthRunning] = useState(false);
  const [persistSynth, setPersistSynth] = useState(false);
  const [synthResult, setSynthResult] = useState<any>(null);

  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const [eraseId, setEraseId] = useState("");
  const [confirmErase, setConfirmErase] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [eraseResult, setEraseResult] = useState<any>(null);

  if (!payload) return null;

  const {
    asOfIst,
    envVars = [],
    database,
    ga4,
    posthog,
    geminiConfigured,
    trackerMetrics,
    auditLogs = [],
  } = payload;

  const snippet = getBrowserTrackerSnippet("https://ekorabazaar.in");

  const handleRunPipeline = async () => {
    setPipelineRunning(true);
    setPipelineResult(null);
    try {
      const res = await apiPost({ action: "run_pipeline", includeSynthetic: false });
      setPipelineResult(res);
      onRefresh();
    } catch (err: any) {
      setPipelineResult({ ok: false, error: err?.message || "Pipeline run failed" });
    } finally {
      setPipelineRunning(false);
    }
  };

  const handleRunSyntheticTests = async () => {
    setSynthRunning(true);
    setSynthResult(null);
    try {
      const res = await apiPost({ action: "run_synthetic_tests", persistToDb: persistSynth });
      setSynthResult(res);
      if (persistSynth) onRefresh();
    } catch (err: any) {
      setSynthResult({ error: err?.message || "Verification suite failed" });
    } finally {
      setSynthRunning(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      // Clipboard blocked in iframe; snippet remains selectable
    }
  };

  const handleEraseCustomer = async () => {
    if (!eraseId.trim()) return;
    setErasing(true);
    setEraseResult(null);
    try {
      const res = await apiPost({ action: "erase_customer", customer_id: eraseId.trim() });
      setEraseResult(res);
      setConfirmErase(false);
      setEraseId("");
      onRefresh();
    } catch (err: any) {
      setEraseResult({ ok: false, error: err?.message || "Erasure failed" });
    } finally {
      setErasing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          System Health, Connections & Verification Audit
        </h2>
        <p className="text-xs text-slate-500 font-mono-num">
          Live server-side check · As of {asOfIst} · Secret values are never exposed to the browser
        </p>
      </div>

      {/* 4 Integration Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-slate-500" />
              PostgreSQL
            </span>
            <span
              className={`text-xs font-medium ${
                database?.reachable ? "text-[#047857]" : "text-amber-700"
              }`}
            >
              {database?.reachable ? "Connected" : "Not connected"}
            </span>
          </div>
          <p className="text-xs text-slate-600 font-mono-num">
            {database?.reachable
              ? `${database.serverVersion || "PostgreSQL"} · ${database.latencyMs}ms · ${
                  database.detectedTables?.length || 0
                } tables`
              : database?.error || "Configure DATABASE_URL"}
          </p>
          {database?.ordersTableName && (
            <p className="text-xs text-slate-500">
              {database.ordersTableName}.dispatched_at:{" "}
              {database.ordersHasDispatchedAt ? "Present" : "Missing (dispatch SLA paused)"}
            </p>
          )}
          {database?.reachable && database?.missingAnalyticsTables?.length > 0 && (
            <div className="pt-1 space-y-1.5">
              <p className="text-xs text-amber-700">
                Missing {database.missingAnalyticsTables.length} analytics table(s):{" "}
                {database.missingAnalyticsTables.slice(0, 4).join(", ")}
                {database.missingAnalyticsTables.length > 4 ? "…" : ""}
              </p>
              {onInitializeSchema && (
                <button
                  type="button"
                  disabled={initializingSchema}
                  onClick={onInitializeSchema}
                  className="px-2.5 py-1 text-xs font-medium bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white rounded"
                >
                  {initializingSchema ? "Initializing..." : "Initialize Analytics Tables"}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Google Analytics 4</span>
            <span
              className={`text-xs font-medium ${
                ga4?.connected ? "text-[#047857]" : ga4?.status === "error" ? "text-red-700" : "text-amber-700"
              }`}
            >
              {ga4?.connected ? "Connected" : ga4?.status === "error" ? "API Error" : "Not connected"}
            </span>
          </div>
          <p className="text-xs text-slate-600 font-mono-num">
            {ga4?.connected
              ? `Property ${ga4.propertyId} · ${ga4.timezone}`
              : ga4?.error || "Configure GA4_PROPERTY_ID & service account"}
          </p>
          {ga4?.quota?.tokensPerHour && (
            <p className="text-xs text-slate-500 font-mono-num">
              Quota remaining: {ga4.quota.tokensPerHour.remaining}/hr · {ga4.quota.tokensPerDay?.remaining ?? "—"}/day
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">PostHog Behavioural</span>
            <span
              className={`text-xs font-medium ${
                posthog?.connected ? "text-[#047857]" : posthog?.status === "error" ? "text-red-700" : "text-amber-700"
              }`}
            >
              {posthog?.connected ? "Connected" : posthog?.status === "error" ? "API Error" : "Not connected"}
            </span>
          </div>
          <p className="text-xs text-slate-600 font-mono-num">
            {posthog?.connected
              ? `Project ${posthog.projectId} · ${posthog.recentEventCount ?? 0} recent events`
              : posthog?.error || "Configure POSTHOG_API_KEY & POSTHOG_PROJECT_ID"}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Gemini Diagnostics</span>
            <span
              className={`text-xs font-medium ${
                geminiConfigured ? "text-[#047857]" : "text-amber-700"
              }`}
            >
              {geminiConfigured ? "Configured" : "Not configured"}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            {geminiConfigured
              ? "Server-side key detected. Strictly grounded in verified database snapshots."
              : "Set GEMINI_API_KEY in server environment variables."}
          </p>
        </div>
      </div>

      {/* Tracker Health + Scheduled Pipeline */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              First-Party Tracker Health & Scheduled Pipeline
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{trackerMetrics?.botEventsDroppedNote}</p>
          </div>
          <button
            type="button"
            disabled={pipelineRunning}
            onClick={handleRunPipeline}
            className="px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {pipelineRunning ? "Running Pipeline..." : "Run Scheduled Pipeline Now"}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-slate-500">Live Events (24h)</p>
            <p className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">
              {(trackerMetrics?.totalEvents24h || 0).toLocaleString("en-IN")}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-slate-500">Identified Share</p>
            <p className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">
              {trackerMetrics?.identifiedSharePct || 0}%
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-slate-500">Events / Session</p>
            <p className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">
              {trackerMetrics?.eventsPerSession || 0}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-slate-500">Last Live Event</p>
            <p className="mt-1 text-xs font-semibold text-slate-900 font-mono-num">
              {trackerMetrics?.lastEventAtIst || "Never"}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-slate-500">Isolated QA Events</p>
            <p className="mt-1 text-lg font-semibold text-slate-900 font-mono-num">
              {(trackerMetrics?.syntheticEventsCount || 0).toLocaleString("en-IN")}
            </p>
          </div>
        </div>

        {pipelineResult && (
          <div
            className={`p-3.5 rounded-md border text-xs ${
              pipelineResult.ok
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            {pipelineResult.ok ? (
              <span>
                Pipeline completed: {pipelineResult.sessionsProcessed} sessions built ·{" "}
                {pipelineResult.diagnosesUpserted} diagnoses updated · {pipelineResult.actionsCreated} actions queued.{" "}
                {pipelineResult.supplierHealthNote}
              </span>
            ) : (
              <span>{pipelineResult.error || "Pipeline execution failed."}</span>
            )}
          </div>
        )}
      </div>

      {/* Task 8 Synthetic Verification Suite */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Task 8: 9-Rule Diagnosis Verification Suite (Isolated QA)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Deterministic test harness verifying all 9 ordered cause rules. Synthetic test rows are tagged is_synthetic = TRUE and strictly excluded from live metrics.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={persistSynth}
                onChange={(e) => setPersistSynth(e.target.checked)}
                className="rounded border-slate-300"
              />
              Persist test events to DB (is_synthetic=TRUE)
            </label>
            <button
              type="button"
              disabled={synthRunning}
              onClick={handleRunSyntheticTests}
              className="px-3.5 py-2 text-xs font-medium bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white rounded-md whitespace-nowrap shrink-0"
            >
              {synthRunning ? "Running 9 Tests..." : "Run Verification Suite"}
            </button>
          </div>
        </div>

        {synthResult?.results && (
          <div className="space-y-3">
            <p className="text-xs font-mono-num text-slate-700">
              Rule Version {synthResult.ruleVersion} · Passed {synthResult.passedCount} / {synthResult.totalTests}
              {synthResult.persistedSyntheticEvents > 0
                ? ` · Persisted ${synthResult.persistedSyntheticEvents} isolated synthetic events`
                : ""}
            </p>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-medium">Test ID</th>
                    <th className="px-3 py-2 font-medium">Scenario</th>
                    <th className="px-3 py-2 font-medium">Expected</th>
                    <th className="px-3 py-2 font-medium">Actual</th>
                    <th className="px-3 py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {synthResult.results.map((r: any) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono-num text-slate-800">{r.id}</td>
                      <td className="px-3 py-2 text-slate-700">{r.name}</td>
                      <td className="px-3 py-2 font-mono-num text-slate-600">
                        {r.expectedCause} ({r.expectedConfidence})
                      </td>
                      <td className="px-3 py-2 font-mono-num text-slate-800">
                        {r.actualCause} ({r.actualConfidence})
                      </td>
                      <td className="px-3 py-2 font-medium">
                        {r.passed ? (
                          <span className="text-[#047857] inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Pass
                          </span>
                        ) : (
                          <span className="text-red-700 inline-flex items-center gap-1">
                            <XCircle className="w-3.5 h-3.5" /> Fail
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Environment Variable Checklist (Presence Only) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Server Environment Checklist (Presence Only — Values Never Exposed)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Variable</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Required For</th>
                <th className="px-4 py-2.5 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {envVars.map((v: EnvVarCheck) => (
                <tr key={v.name}>
                  <td className="px-4 py-2.5 font-mono-num font-medium text-slate-900">{v.name}</td>
                  <td className="px-4 py-2.5 text-slate-600 uppercase">{v.category}</td>
                  <td className="px-4 py-2.5 text-slate-600">{v.requiredFor}</td>
                  <td className="px-4 py-2.5 text-right font-medium">
                    {v.present ? (
                      <span className="text-[#047857]">Present</span>
                    ) : (
                      <span className="text-amber-700">Missing</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Storefront Tracking Snippet */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Storefront Collector Snippet for https://ekorabazaar.in
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Consent-gated first-party sendBeacon collector + masked PostHog session replay (never captures GSTIN, phone, or input PII)
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopySnippet}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copiedSnippet ? <Check className="w-3.5 h-3.5 text-[#047857]" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedSnippet ? "Copied Snippet" : "Copy Snippet"}
          </button>
        </div>
        <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono-num overflow-x-auto max-h-64">
          {snippet}
        </pre>
      </div>

      {/* DPDP Customer Erasure + Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 h-fit">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <ShieldAlert className="w-4 h-4 text-amber-700" />
            <span>DPDP Customer Data Erasure</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Permanently deletes behavioural events, identity links, sessions, features, flags, and actions for a customer upon erasure request.
          </p>
          <input
            type="text"
            value={eraseId}
            onChange={(e) => {
              setEraseId(e.target.value);
              setConfirmErase(false);
            }}
            placeholder="Enter customer_id or visitor_key"
            className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-md"
          />
          {!confirmErase ? (
            <button
              type="button"
              disabled={!eraseId.trim()}
              onClick={() => setConfirmErase(true)}
              className="w-full py-2 px-3 text-xs font-medium text-red-700 border border-red-300 hover:bg-red-50 disabled:opacity-50 rounded-md flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Request Erasure
            </button>
          ) : (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md space-y-2">
              <p className="text-xs text-red-800 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Confirm irreversible deletion for {eraseId}?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={erasing}
                  onClick={handleEraseCustomer}
                  className="flex-1 py-1.5 text-xs font-medium bg-red-700 text-white rounded hover:bg-red-800"
                >
                  {erasing ? "Erasing..." : "Confirm Erase"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmErase(false)}
                  className="px-3 py-1.5 text-xs text-slate-700 bg-white border border-slate-300 rounded"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {eraseResult && (
            <p
              className={`text-xs ${
                eraseResult.ok ? "text-emerald-700" : "text-red-700"
              }`}
            >
              {eraseResult.ok
                ? `Erased rows: ${JSON.stringify(eraseResult.deletedCounts)}`
                : eraseResult.error}
            </p>
          )}
        </div>

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Immutable Administrator Audit Log
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2 font-medium">Timestamp (IST)</th>
                  <th className="px-4 py-2 font-medium">Action</th>
                  <th className="px-4 py-2 font-medium">Target</th>
                  <th className="px-4 py-2 font-medium">IP (Truncated)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log: any) => (
                  <tr key={log.log_id}>
                    <td className="px-4 py-2 font-mono-num text-slate-600 whitespace-nowrap">
                      {log.created_at_ist || log.created_at}
                    </td>
                    <td className="px-4 py-2 font-medium text-slate-900">{log.action}</td>
                    <td className="px-4 py-2 font-mono-num text-slate-600">{log.target || "—"}</td>
                    <td className="px-4 py-2 font-mono-num text-slate-500">{log.ip_truncated || "—"}</td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      No audit events recorded yet (or database not connected).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
