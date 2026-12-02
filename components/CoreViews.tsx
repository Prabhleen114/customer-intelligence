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
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Search,
  Sparkles,
  Trash2,
  Plus,
  X,
} from "lucide-react";
import { DataStateBanner, formatInr, ProvenanceLine } from "@/components/ProvenanceBar";
import { RawEvent, SessionDiagnosis } from "@/lib/types";

interface CoreViewProps {
  payload: any;
  onRefresh: () => void;
  onNavigate: (page: any, causeFilter?: string) => void;
  apiPost: (body: Record<string, any>) => Promise<any>;
  onInitializeSchema?: () => void;
  initializingSchema?: boolean;
}

// ===========================================================================
// 1. OVERVIEW VIEW
// ===========================================================================
export function OverviewView({
  payload,
  onRefresh,
  onNavigate,
  onInitializeSchema,
  initializingSchema,
}: CoreViewProps) {
  const data = payload?.data;
  const provenance = payload?.provenance;

  if (!data) return null;
  const { kpis, rankedCauses, dailyTrend, reconciliation, reconciliationWarnings } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Executive Overview & Revenue Reconciliation
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Overview"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {provenance?.status !== "error" && provenance?.status !== "not_connected" && (
        <>
          {reconciliationWarnings > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900">
              Reconciliation alert: {reconciliationWarnings} day(s) exceed the 5% variance threshold between verified backend orders, first-party purchase events, and GA4 purchases.
            </div>
          )}

          {/* Primary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Verified Net Revenue</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
            {formatInr(kpis.verifiedNetRevenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-num">
            Gross profit {formatInr(kpis.verifiedGrossProfit)} · {kpis.verifiedOrders} orders
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Cart Value Lost (24h / 7d)</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
            {formatInr(kpis.cartValueLost24h)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-num">
            Last 7d: {formatInr(kpis.cartValueLost7d)} (excl. WhatsApp & unknown)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Session Conversion Rate</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
            {kpis.conversionRatePct}%
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-num">
            {kpis.totalSessions.toLocaleString("en-IN")} total verified sessions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Errors (24h) & Queue</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono-num">
            {kpis.errorsSeen24h} errors
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-num">
            {kpis.actionsWaiting} follow-up actions awaiting review
          </p>
        </div>
      </div>

      {/* Daily Trend Chart */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Daily Sessions, Verified Purchases & Lost Cart Value (IST)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Computed from materialized PostgreSQL sessions excluding bots, internal staff, and test data.
          </p>
        </div>
        {dailyTrend.length === 0 ? (
          <p className="text-sm text-slate-500 py-8">No daily session trend data recorded yet for this window.</p>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="dayIst" tick={{ fontSize: 11, fill: "#475569" }} />
                <YAxis tick={{ fontSize: 11, fill: "#475569" }} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="sessions" name="Sessions" stroke="#0F172A" fill="#E2E8F0" />
                <Area type="monotone" dataKey="purchases" name="Purchases" stroke="#047857" fill="#D1FAE5" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Causes Ranked by Rupees Lost */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Non-Purchase Causes Ranked Strictly by Cart Value Lost (₹)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any cause row to inspect individual sessions and evidence in Customer Behaviour.
            </p>
          </div>
        </div>
        {rankedCauses.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">No diagnosed lost sessions in this period yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-6 py-3">Diagnosis Cause</th>
                  <th className="text-right font-medium px-6 py-3">Cart Value Lost</th>
                  <th className="text-right font-medium px-6 py-3">Sessions</th>
                  <th className="text-left font-medium px-6 py-3">Standard Playbook Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rankedCauses.map((c: any) => (
                  <tr
                    key={c.cause}
                    onClick={() => onNavigate("behaviour", c.cause)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="px-6 py-3 font-medium text-slate-900">{c.label}</td>
                    <td className="px-6 py-3 text-right font-mono-num font-semibold text-slate-900">
                      {formatInr(c.lostRupees)}
                    </td>
                    <td className="px-6 py-3 text-right font-mono-num text-slate-700">
                      {c.sessionCount}
                    </td>
                    <td className="px-6 py-3 text-slate-600">{c.defaultAction}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Daily Three-Way Reconciliation Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Daily Order Reconciliation: Backend DB vs. First-Party Events vs. GA4
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Deduplicated on order_id. Flags any day where tracking drift exceeds 5%.
          </p>
        </div>
        {reconciliation.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">No reconciliation rows recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-6 py-3">Day (IST)</th>
                  <th className="text-right font-medium px-4 py-3">DB Orders</th>
                  <th className="text-right font-medium px-4 py-3">DB Net Revenue</th>
                  <th className="text-right font-medium px-4 py-3">Purchase Events</th>
                  <th className="text-right font-medium px-4 py-3">GA4 Purchases</th>
                  <th className="text-right font-medium px-4 py-3">Event Coverage</th>
                  <th className="text-left font-medium px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reconciliation.map((r: any) => (
                  <tr key={r.dayIst} className="hover:bg-slate-50">
                    <td className="px-6 py-2.5 font-mono-num text-slate-900">{r.dayIst}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-900">{r.dbOrders}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-900">{formatInr(r.dbNetRevenue)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">{r.eventPurchases}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                      {r.ga4Purchases === null ? "Not connected" : r.ga4Purchases}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                      {r.coveragePct === null ? "—" : `${r.coveragePct}%`}
                    </td>
                    <td className="px-6 py-2.5 text-xs">
                      {r.warning ? (
                        <span className="text-amber-700 font-medium">Warning · {r.warningReason}</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Reconciled (≤ 5% gap)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

// ===========================================================================
// 2. CONVERSION FUNNEL VIEW
// ===========================================================================
export function FunnelView({
  payload,
  onRefresh,
  onNavigate,
  onInitializeSchema,
  initializingSchema,
}: CoreViewProps) {
  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Conversion Funnel & Segmented Drop-Offs
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Conversion Funnel"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Funnel Bar Chart */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">
            End-to-End Progression (Visit → Product View → Cart → Checkout → Verified Purchase)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Step-over-step conversion rates computed strictly from deduplicated PostgreSQL sessions.
          </p>
        </div>
        {data.stages.length === 0 ? (
          <p className="text-sm text-slate-500 py-8">No funnel sessions recorded yet.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.stages} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: "#475569" }} />
                  <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 11, fill: "#0F172A" }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Sessions" fill="#047857" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Stage</th>
                    <th className="text-right font-medium px-4 py-2.5">Sessions</th>
                    <th className="text-right font-medium px-4 py-2.5">Step Drop</th>
                    <th className="text-right font-medium px-4 py-2.5">% of Visits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.stages.map((st: any) => (
                    <tr
                      key={st.stage}
                      onClick={() => onNavigate("behaviour")}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-900">{st.label}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{st.count.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-red-700">
                        {st.dropPct > 0 ? `-${st.dropPct}% (${st.dropCount})` : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">{st.conversionFromVisitPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Device & Source Segmentation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Device Segmentation</h3>
          </div>
          {data.deviceSplit.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No device records yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Device</th>
                  <th className="text-right font-medium px-3 py-2.5">Visits</th>
                  <th className="text-right font-medium px-3 py-2.5">Carts</th>
                  <th className="text-right font-medium px-3 py-2.5">Purchases</th>
                  <th className="text-right font-medium px-5 py-2.5">Conv %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.deviceSplit.map((d: any) => (
                  <tr key={d.device}>
                    <td className="px-5 py-2.5 capitalize font-medium text-slate-900">{d.device}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{d.visits}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{d.carts}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{d.purchases}</td>
                    <td className="px-5 py-2.5 text-right font-mono-num font-medium text-emerald-700">{d.conversionPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Traffic Source Segmentation</h3>
          </div>
          {data.sourceSplit.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No traffic source records yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Source</th>
                  <th className="text-right font-medium px-3 py-2.5">Visits</th>
                  <th className="text-right font-medium px-3 py-2.5">Carts</th>
                  <th className="text-right font-medium px-3 py-2.5">Purchases</th>
                  <th className="text-right font-medium px-5 py-2.5">Conv %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.sourceSplit.map((s: any) => (
                  <tr key={s.source}>
                    <td className="px-5 py-2.5 font-medium text-slate-900">{s.source}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{s.visits}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{s.carts}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{s.purchases}</td>
                    <td className="px-5 py-2.5 text-right font-mono-num font-medium text-emerald-700">{s.conversionPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// 3. CUSTOMER BEHAVIOUR VIEW (Sessions Queue + Timeline & Gemini Explain Drawer)
// ===========================================================================
export function CustomerBehaviourView({
  payload,
  onRefresh,
  onNavigate,
  apiPost,
  causeFilter,
  onCauseFilterChange,
  searchQuery,
  onSearchQueryChange,
  onInitializeSchema,
  initializingSchema,
}: CoreViewProps & {
  causeFilter: string;
  onCauseFilterChange: (v: string) => void;
  searchQuery: string;
  onSearchQueryChange: (v: string) => void;
}) {
  const data = payload?.data;
  const provenance = payload?.provenance;

  const [revealContacts, setRevealContacts] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SessionDiagnosis | null>(null);
  const [timeline, setTimeline] = useState<RawEvent[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [aiExplain, setAiExplain] = useState<{ plainEnglishSummary: string; draftWhatsAppMessage: string; modelUsed: string } | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  if (!data) return null;

  const handleToggleReveal = async () => {
    const next = !revealContacts;
    setRevealContacts(next);
    if (next) {
      await apiPost({ action: "reveal_contact", target: "customer_behaviour_queue" }).catch(() => {});
    }
  };

  const openSessionDrawer = async (sess: SessionDiagnosis) => {
    setSelectedSession(sess);
    setAiExplain(null);
    setExplainError(null);
    setLoadingTimeline(true);
    try {
      const res = await apiPost({ action: "session_timeline", session_id: sess.session_id });
      setTimeline(res?.timeline?.data || []);
    } catch {
      setTimeline([]);
    } finally {
      setLoadingTimeline(false);
    }
  };

  const runGeminiExplain = async () => {
    if (!selectedSession) return;
    setExplaining(true);
    setExplainError(null);
    try {
      const res = await apiPost({
        action: "explain_session",
        session_id: selectedSession.session_id,
        diagnosis: selectedSession,
      });
      if (res.error) throw new Error(res.error);
      setAiExplain(res);
    } catch (err: any) {
      setExplainError(err?.message || "Could not generate explanation.");
    } finally {
      setExplaining(false);
    }
  };

  const markHandled = async (sessionId: string) => {
    await apiPost({ action: "handle_session", session_id: sessionId });
    onRefresh();
    if (selectedSession?.session_id === sessionId) {
      setSelectedSession({ ...selectedSession, handled: true });
    }
  };

  const maskVisitor = (key: string) => {
    if (revealContacts || key.length <= 6) return key;
    return `${key.slice(0, 4)}••••${key.slice(-3)}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
            Customer Behaviour & Diagnosed Lost Sessions
          </h2>
          <ProvenanceLine provenance={provenance} />
        </div>
        <button
          type="button"
          onClick={handleToggleReveal}
          className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-md text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          {revealContacts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {revealContacts ? "Mask Visitor IDs" : "Reveal IDs (Audit Logged)"}
        </button>
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Customer Behaviour"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Filter by session ID, visitor key, or stored evidence..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#047857]"
          />
        </div>
        <select
          value={causeFilter}
          onChange={(e) => onCauseFilterChange(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-800"
        >
          <option value="all">All 9 Diagnosis Causes</option>
          <option value="technical_failure">1. Technical Failure</option>
          <option value="supply_problem">2. Supply / Stock Problem</option>
          <option value="whatsapp_diverted">3. WhatsApp Diverted</option>
          <option value="gst_block">4. GST Billing Friction</option>
          <option value="shipping_shock">5. Shipping Threshold Shock</option>
          <option value="tier_confusion">6. Tier Pricing Confusion</option>
          <option value="trust_hesitation">7. Trust / COA Hesitation</option>
          <option value="price_concern">8. Price Concern</option>
          <option value="unknown">9. Unknown Cause</option>
        </select>
      </div>

      {/* Diagnosed Sessions Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {data.lostSessions.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">No diagnosed sessions match the current filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Visitor / Segment</th>
                  <th className="text-right font-medium px-4 py-3">Cart Value</th>
                  <th className="text-left font-medium px-4 py-3">Primary Cause · Confidence</th>
                  <th className="text-left font-medium px-4 py-3">Stored Evidence</th>
                  <th className="text-right font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.lostSessions.map((s: SessionDiagnosis) => (
                  <tr key={s.session_id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <div className="font-mono-num text-xs font-medium text-slate-900">
                        {maskVisitor(s.visitor_key)}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {(s.customer_type || "unknown").toUpperCase()} · {s.session_id.slice(0, 12)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900">
                      {formatInr(s.cart_value)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{s.cause_label}</div>
                      <div className="text-xs text-slate-500 mt-0.5 capitalize">
                        Confidence: {s.confidence} · Rule {s.rule_version}
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-md">
                      <ul className="text-xs text-slate-600 space-y-0.5 list-disc pl-4">
                        {s.evidence.slice(0, 2).map((ev, i) => (
                          <li key={i}>{ev}</li>
                        ))}
                      </ul>
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openSessionDrawer(s)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded"
                      >
                        Inspect & Explain
                      </button>
                      {s.handled ? (
                        <span className="text-xs font-medium text-emerald-700 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Handled
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => markHandled(s.session_id)}
                          className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded"
                        >
                          Mark Handled
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* PostHog Masked Session Replays */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-slate-900">PostHog Masked Session Replays</h3>
          <ProvenanceLine provenance={data.posthogProvenance} />
        </div>
        {data.posthogRecordings.length === 0 ? (
          <p className="text-xs text-slate-500">
            {data.posthogProvenance?.error || "No PostHog masked session replays available yet."}
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.posthogRecordings.map((rec: any) => (
              <div key={rec.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono-num font-medium text-slate-900">{rec.distinct_id}</span>
                  <span className="text-slate-500 ml-2 font-mono-num">
                    · Duration {Math.round(rec.recording_duration)}s
                  </span>
                </div>
                {rec.replay_url && (
                  <a
                    href={rec.replay_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#047857] font-medium hover:underline inline-flex items-center gap-1"
                  >
                    Open Masked Replay <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Slide-Over Session Evidence & Gemini Explain Drawer */}
      {selectedSession && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 border-l border-slate-200 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs text-slate-500 font-mono-num">Session {selectedSession.session_id}</p>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">{selectedSession.cause_label}</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Cart {formatInr(selectedSession.cart_value)} · Confidence: {selectedSession.confidence} ·{" "}
                  {(selectedSession.customer_type || "unknown").toUpperCase()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSession(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800">Stored Deterministic Evidence</h4>
              <ul className="text-sm text-slate-700 space-y-1.5 list-disc pl-5">
                {selectedSession.evidence.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              <p className="text-xs text-slate-600 pt-1">
                Playbook action: <span className="font-medium text-slate-900">{selectedSession.suggested_action}</span>
              </p>
            </div>

            {/* On-Demand Gemini Explanation & Draft WhatsApp */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  On-Demand Gemini Explanation (Stored Evidence Only)
                </h4>
                <button
                  type="button"
                  disabled={explaining}
                  onClick={runGeminiExplain}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 rounded inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {explaining ? "Summarizing..." : "Explain & Draft WhatsApp"}
                </button>
              </div>
              {explainError && <p className="text-xs text-red-700">{explainError}</p>}
              {aiExplain && (
                <div className="space-y-3 text-sm">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Plain-English Summary ({aiExplain.modelUsed})</p>
                    <p className="mt-1 text-slate-800 leading-relaxed">{aiExplain.plainEnglishSummary}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">Draft WhatsApp Follow-Up</p>
                    <div className="mt-1 p-3 bg-white border border-slate-200 rounded text-slate-800 whitespace-pre-wrap text-xs">
                      {aiExplain.draftWhatsAppMessage}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Raw Event Timeline */}
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-800">Raw Event Trace ({timeline.length})</h4>
              {loadingTimeline ? (
                <p className="text-xs text-slate-500">Loading event timeline...</p>
              ) : timeline.length === 0 ? (
                <p className="text-xs text-slate-500">No raw events returned for this session.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                  {timeline.map((evt) => (
                    <div key={evt.event_id} className="p-2.5 text-xs flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono-num font-semibold text-slate-900">{evt.event_name}</span>
                        {evt.page_path && <span className="text-slate-500 ml-2">{evt.page_path}</span>}
                      </div>
                      <span className="font-mono-num text-slate-500 shrink-0">
                        {new Date(evt.ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// 4. PRODUCT INTELLIGENCE VIEW (9 Demand Reports + Synonyms + Supplier Health)
// ===========================================================================
export function ProductIntelligenceView({
  payload,
  onRefresh,
  onNavigate,
  apiPost,
  onInitializeSchema,
  initializingSchema,
}: CoreViewProps) {
  const data = payload?.data;
  const provenance = payload?.provenance;
  const [subTab, setSubTab] = useState<string>("best_sellers");
  const [rawTerm, setRawTerm] = useState("");
  const [canonicalTerm, setCanonicalTerm] = useState("");
  const [savingSyn, setSavingSyn] = useState(false);

  if (!data) return null;

  const handleAddSynonym = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawTerm.trim() || !canonicalTerm.trim()) return;
    setSavingSyn(true);
    try {
      await apiPost({ action: "add_synonym", raw_term: rawTerm, canonical_term: canonicalTerm });
      setRawTerm("");
      setCanonicalTerm("");
      onRefresh();
    } finally {
      setSavingSyn(false);
    }
  };

  const handleDeleteSynonym = async (id: string) => {
    await apiPost({ action: "delete_synonym", id });
    onRefresh();
  };

  const tabs = [
    { key: "best_sellers", label: "Best Sellers & Profit" },
    { key: "most_viewed", label: "Most Viewed" },
    { key: "most_carted", label: "Most Carted" },
    { key: "leaky", label: "Leaky Products" },
    { key: "rising", label: "Rising vs 28d" },
    { key: "searches", label: "Top Searches" },
    { key: "unmet", label: "Unmet Demand" },
    { key: "oos", label: "OOS Losses (₹)" },
    { key: "whatsapp", label: "Ask on WhatsApp" },
    { key: "suppliers", label: "Supplier Health" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Product Intelligence, Demand Lists & Supplier Reliability
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Product Intelligence"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Interactive Report Selector */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSubTab(t.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === t.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Sub-tab Table Content */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {(subTab === "best_sellers" || subTab === "most_viewed" || subTab === "most_carted" || subTab === "leaky") && (() => {
          const rows =
            subTab === "best_sellers"
              ? data.bestSellers
              : subTab === "most_viewed"
              ? data.mostViewed
              : subTab === "most_carted"
              ? data.mostCarted
              : data.leakyProducts;
          if (!rows.length) return <p className="p-6 text-sm text-slate-500">No product rollup rows available yet.</p>;
          return (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Product</th>
                    <th className="text-right font-medium px-4 py-3">Views</th>
                    <th className="text-right font-medium px-4 py-3">Carts</th>
                    <th className="text-right font-medium px-4 py-3">Purchases</th>
                    <th className="text-right font-medium px-4 py-3">Net Revenue</th>
                    <th className="text-right font-medium px-5 py-3">Gross Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((p: any) => (
                    <tr key={p.product_id} className="hover:bg-slate-50">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900">{p.product_name}</div>
                        <div className="text-xs text-slate-500">{p.category} · Stock: {p.stock_count}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">{p.views}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{p.carts}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{p.purchases}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatInr(p.net_revenue)}</td>
                      <td className="px-5 py-3 text-right font-mono-num font-medium text-emerald-700">
                        {formatInr(p.gross_profit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}

        {subTab === "rising" && (
          data.rising.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No products currently exceed their 28-day baseline by 15% with sufficient history.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Product</th>
                  <th className="text-right font-medium px-4 py-3">7d Avg Views</th>
                  <th className="text-right font-medium px-4 py-3">Prior 28d Avg</th>
                  <th className="text-right font-medium px-5 py-3">Surge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rising.map((r: any) => (
                  <tr key={r.product_id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{r.product_name}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.currentViews}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{r.baselineViews}</td>
                    <td className="px-5 py-3 text-right font-mono-num font-medium text-emerald-700">+{r.surgePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {subTab === "searches" && (
          data.topSearches.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No on-site search queries recorded yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Normalized Query</th>
                  <th className="text-right font-medium px-5 py-3">Unique Searching Visitors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.topSearches.map((s: any) => (
                  <tr key={s.query}>
                    <td className="px-5 py-3 font-medium text-slate-900">{s.query}</td>
                    <td className="px-5 py-3 text-right font-mono-num">{s.uniqueVisitors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {subTab === "unmet" && (
          data.unmetDemand.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No zero-result searches or item requests recorded yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Requested Phrase</th>
                  <th className="text-left font-medium px-4 py-3">Signal Source</th>
                  <th className="text-right font-medium px-5 py-3">Unique Visitors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.unmetDemand.map((u: any, i: number) => (
                  <tr key={i}>
                    <td className="px-5 py-3 font-medium text-slate-900">{u.requestedPhrase}</td>
                    <td className="px-4 py-3 text-slate-600">{u.type}</td>
                    <td className="px-5 py-3 text-right font-mono-num">{u.uniqueVisitors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {subTab === "oos" && (
          data.outOfStockLosses.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No out-of-stock product views recorded yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Product</th>
                  <th className="text-right font-medium px-4 py-3">OOS Views</th>
                  <th className="text-right font-medium px-4 py-3">Notify Requests</th>
                  <th className="text-right font-medium px-5 py-3">Estimated Rupee Loss</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.outOfStockLosses.map((o: any) => (
                  <tr key={o.product_id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{o.product_name}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{o.oos_views}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{o.requestsCount}</td>
                    <td className="px-5 py-3 text-right font-mono-num font-semibold text-red-700">
                      {formatInr(o.estimatedLossRupees)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {subTab === "whatsapp" && (
          data.askOnWhatsApp.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No WhatsApp product inquiry clicks recorded yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Product</th>
                  <th className="text-left font-medium px-4 py-3">Category</th>
                  <th className="text-right font-medium px-5 py-3">WhatsApp Clicks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.askOnWhatsApp.map((w: any) => (
                  <tr key={w.product_id}>
                    <td className="px-5 py-3 font-medium text-slate-900">{w.product_name}</td>
                    <td className="px-4 py-3 text-slate-600">{w.category}</td>
                    <td className="px-5 py-3 text-right font-mono-num">{w.whatsapp_clicks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {subTab === "suppliers" && (
          data.suppliers.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No supplier health records populated yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">Supplier · Product</th>
                    <th className="text-right font-medium px-4 py-3">Avg Dispatch (d)</th>
                    <th className="text-right font-medium px-4 py-3">Cancel Rate</th>
                    <th className="text-right font-medium px-4 py-3">30d Stockout Days</th>
                    <th className="text-left font-medium px-5 py-3">SLA Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.suppliers.map((sup: any) => (
                    <tr key={`${sup.seller_id}_${sup.product_id}`}>
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900">{sup.seller_name || sup.seller_id}</div>
                        <div className="text-xs text-slate-500">{sup.product_name || sup.product_id}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">
                        {sup.avg_dispatch_days === null ? "N/A" : `${sup.avg_dispatch_days}d`}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">
                        {sup.cancel_rate === null ? "N/A" : `${(sup.cancel_rate * 100).toFixed(1)}%`}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">{sup.stockout_days_30d}d</td>
                      <td className="px-5 py-3 text-xs">
                        {sup.is_flagged ? (
                          <span className="text-red-700 font-medium">
                            Flagged · {(sup.flag_reasons || []).join(", ")}
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Nominal</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Editable Search Synonyms Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Search Synonym Normalization Table</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Group spelling variants (e.g., soya wax → soy wax) so Top Searches and Unmet Demand count accurately.
          </p>
        </div>
        <form onSubmit={handleAddSynonym} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={rawTerm}
            onChange={(e) => setRawTerm(e.target.value)}
            placeholder="Raw search term (e.g. soya wax)"
            className="px-3 py-1.5 text-sm border border-slate-300 rounded-md flex-1 min-w-[180px]"
          />
          <input
            type="text"
            value={canonicalTerm}
            onChange={(e) => setCanonicalTerm(e.target.value)}
            placeholder="Canonical term (e.g. soy wax)"
            className="px-3 py-1.5 text-sm border border-slate-300 rounded-md flex-1 min-w-[180px]"
          />
          <button
            type="submit"
            disabled={savingSyn}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-md inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" /> Add Synonym
          </button>
        </form>
        {data.synonyms.length > 0 && (
          <div className="divide-y divide-slate-100 border-t border-slate-200 pt-2">
            {data.synonyms.map((syn: any) => (
              <div key={syn.id} className="py-2 flex items-center justify-between text-xs">
                <span>
                  <span className="font-mono-num text-slate-700">{syn.raw_term}</span> →{" "}
                  <span className="font-semibold text-slate-900">{syn.canonical_term}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteSynonym(syn.id)}
                  className="text-slate-400 hover:text-red-700 p-1"
                  aria-label="Delete synonym"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// 5. CHECKOUT DIAGNOSTICS VIEW
// ===========================================================================
export function CheckoutDiagnosticsView({
  payload,
  onRefresh,
  onNavigate,
  onInitializeSchema,
  initializingSchema,
}: CoreViewProps) {
  const data = payload?.data;
  const provenance = payload?.provenance;
  if (!data) return null;

  const fc = data.frictionCounters;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-slate-900 tracking-tight">
          Checkout Diagnostics, Payment Reliability & API Errors
        </h2>
        <ProvenanceLine provenance={provenance} />
      </div>

      <DataStateBanner
        provenance={provenance}
        title="Checkout Diagnostics"
        onRetry={onRefresh}
        onOpenSystem={() => onNavigate("system")}
        onInitializeSchema={onInitializeSchema}
        initializingSchema={initializingSchema}
      />

      {/* Friction Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        {[
          { label: "Checkout Started", val: fc.checkoutStarted },
          { label: "Payment Failures", val: fc.paymentFailures },
          { label: "GST Field Focus", val: fc.gstFocused },
          { label: "GST Field Abandon", val: fc.gstAbandoned },
          { label: "Shipping Cutoff Views", val: fc.shippingThresholdViews },
          { label: "Coupon Failures", val: fc.couponFailures },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">{item.label}</p>
            <p className="mt-1.5 text-xl font-semibold font-mono-num text-slate-900">{item.val}</p>
          </div>
        ))}
      </div>

      {/* Payment Method Success vs Failure Chart */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">
          Payment Success vs. Failure by Method (UPI, Card, Netbanking, COD)
        </h3>
        {data.paymentMethods.length === 0 ? (
          <p className="text-sm text-slate-500 py-6">No payment attempt telemetry recorded yet.</p>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.paymentMethods}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="method" tick={{ fontSize: 11, fill: "#475569" }} />
                <YAxis tick={{ fontSize: 11, fill: "#475569" }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="successes" name="Succeeded" fill="#047857" />
                <Bar dataKey="failures" name="Failed" fill="#DC2626" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Gateway Errors + API Errors by Route */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Payment Gateway Error Codes</h3>
          </div>
          {data.gatewayErrors.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No payment_fail error codes logged.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Error Code</th>
                  <th className="text-right font-medium px-4 py-2.5">Count</th>
                  <th className="text-right font-medium px-5 py-2.5">Affected Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.gatewayErrors.map((g: any) => (
                  <tr key={g.errorCode}>
                    <td className="px-5 py-2.5 font-mono-num text-xs font-medium text-red-700">{g.errorCode}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{g.occurrences}</td>
                    <td className="px-5 py-2.5 text-right font-mono-num">{formatInr(g.affectedValueInr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">API 4xx / 5xx Errors & Latency by Route</h3>
          </div>
          {data.apiErrorsByRoute.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No api_error or server_error events logged.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left font-medium px-5 py-2.5">Route</th>
                  <th className="text-right font-medium px-3 py-2.5">5xx</th>
                  <th className="text-right font-medium px-3 py-2.5">4xx</th>
                  <th className="text-right font-medium px-5 py-2.5">Avg Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.apiErrorsByRoute.map((r: any) => (
                  <tr key={r.route}>
                    <td className="px-5 py-2.5 font-mono-num text-xs text-slate-900">{r.route}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num text-red-700">{r.errors5xx}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num text-amber-700">{r.errors4xx}</td>
                    <td className="px-5 py-2.5 text-right font-mono-num">{r.avgLatencyMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
