"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Filter,
  Users,
  Package,
  CreditCard,
  Globe,
  Building2,
  Repeat,
  Sparkles,
  FlaskConical,
  ShieldCheck,
  RefreshCw,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { LoadingGrid } from "@/components/ProvenanceBar";
import {
  OverviewView,
  FunnelView,
  CustomerBehaviourView,
  ProductIntelligenceView,
  CheckoutDiagnosticsView,
} from "@/components/CoreViews";
import {
  TrafficIntelligenceView,
  B2bB2cAnalyticsView,
  RetentionView,
  AiRecommendationsView,
  ExperimentsView,
  SystemHealthView,
} from "@/components/AdvancedViews";
import { CustomerSegment, DashboardPageKey, DatePeriod } from "@/lib/types";

interface NavItem {
  key: DashboardPageKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section: "analytics" | "intelligence" | "operations";
}

const NAV_ITEMS: NavItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard, section: "analytics" },
  { key: "funnel", label: "Conversion Funnel", icon: Filter, section: "analytics" },
  { key: "behaviour", label: "Customer Behaviour", icon: Users, section: "analytics" },
  { key: "products", label: "Product Intelligence", icon: Package, section: "analytics" },
  { key: "checkout", label: "Checkout Diagnostics", icon: CreditCard, section: "analytics" },
  { key: "traffic", label: "Traffic Intelligence", icon: Globe, section: "intelligence" },
  { key: "b2b_b2c", label: "B2B / B2C Analytics", icon: Building2, section: "intelligence" },
  { key: "retention", label: "Retention", icon: Repeat, section: "intelligence" },
  { key: "ai_recommendations", label: "AI Recommendations", icon: Sparkles, section: "intelligence" },
  { key: "experiments", label: "Experiments", icon: FlaskConical, section: "operations" },
  { key: "system", label: "System Health & Audit", icon: ShieldCheck, section: "operations" },
];

const PERIOD_OPTIONS: Array<{ value: DatePeriod; label: string }> = [
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "90d", label: "90D" },
  { value: "12m", label: "12M" },
];

const SEGMENT_OPTIONS: Array<{ value: CustomerSegment; label: string }> = [
  { value: "all", label: "All" },
  { value: "b2b", label: "B2B" },
  { value: "b2c", label: "B2C" },
];

export default function GrowthIntelligenceDashboard() {
  // Session token is held strictly in React state memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string>("");

  const [activePage, setActivePage] = useState<DashboardPageKey>("overview");
  const [period, setPeriod] = useState<DatePeriod>("30d");
  const [segment, setSegment] = useState<CustomerSegment>("all");
  const [causeFilter, setCauseFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [includeSynthetic, setIncludeSynthetic] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  const [payload, setPayload] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [initializingSchema, setInitializingSchema] = useState<boolean>(false);

  const handleSignOut = useCallback(() => {
    setAuthToken(null);
    setAdminEmail("");
    setPayload(null);
    setFetchError(null);
  }, []);

  const fetchPageData = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    setFetchError(null);
    try {
      const params = new URLSearchParams({
        page: activePage,
        period,
        segment,
        includeSynthetic: String(includeSynthetic),
      });
      if (activePage === "behaviour" && causeFilter !== "all") {
        params.set("cause", causeFilter);
      }
      if (activePage === "behaviour" && searchQuery.trim()) {
        params.set("q", searchQuery.trim());
      }

      const res = await fetch(`/api/admin/intelligence-e2e?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
        cache: "no-store",
      });

      if (res.status === 401) {
        handleSignOut();
        return;
      }

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `Request failed with HTTP ${res.status}`);
      }
      setPayload(json.payload);
    } catch (err: any) {
      setFetchError(err?.message || "Failed to load verified intelligence data.");
    } finally {
      setLoading(false);
    }
  }, [authToken, activePage, period, segment, causeFilter, searchQuery, includeSynthetic, handleSignOut]);

  useEffect(() => {
    if (authToken) {
      fetchPageData();
    }
  }, [authToken, fetchPageData]);

  const apiPost = useCallback(
    async (body: Record<string, any>) => {
      if (!authToken) throw new Error("Administrator session required.");
      const res = await fetch("/api/admin/intelligence-e2e", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        handleSignOut();
        throw new Error("Session expired. Please sign in again.");
      }
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `Action failed (HTTP ${res.status})`);
      }
      return json;
    },
    [authToken, handleSignOut]
  );

  const handleResolveFlag = useCallback(
    async (visitorKey: string, flag: string) => {
      if (!authToken) return;
      const res = await fetch("/api/admin/resolve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ visitor_key: visitorKey, flag }),
      });
      if (res.status === 401) {
        handleSignOut();
      }
    },
    [authToken, handleSignOut]
  );

  const handleInitializeSchema = useCallback(async () => {
    setInitializingSchema(true);
    setFetchError(null);
    try {
      const res = await apiPost({ action: "run_schema_migration" });
      if (!res.ok) {
        throw new Error(res.error || "Schema initialization failed.");
      }
      await fetchPageData();
    } catch (err: any) {
      setFetchError(err?.message || "Failed to initialize analytics tables.");
    } finally {
      setInitializingSchema(false);
    }
  }, [apiPost, fetchPageData]);

  const handleNavigate = (page: DashboardPageKey, nextCause?: string) => {
    setActivePage(page);
    if (nextCause) {
      setCauseFilter(nextCause);
    } else if (page !== "behaviour") {
      setCauseFilter("all");
    }
    setMobileNavOpen(false);
  };

  if (!authToken) {
    return (
      <AuthGate
        onAuthenticated={(token, email) => {
          setAuthToken(token);
          setAdminEmail(email);
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.key === activePage) || NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0F172A] text-slate-200">
      <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-white tracking-tight">EkoRaa Bazaar</p>
          <p className="text-xs text-slate-400 mt-0.5">Growth Intelligence</p>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {(
          [
            { id: "analytics", heading: "Core Analytics" },
            { id: "intelligence", heading: "Growth & AI" },
            { id: "operations", heading: "Operations & Audit" },
          ] as const
        ).map((group) => (
          <div key={group.id}>
            <p className="px-3 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              {group.heading}
            </p>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.section === group.id).map((item) => {
                const Icon = item.icon;
                const active = activePage === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleNavigate(item.key)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors text-left ${
                      active
                        ? "bg-slate-800 text-white font-medium"
                        : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? "text-emerald-400" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
        <p className="text-slate-200 font-medium truncate">{adminEmail}</p>
        <p className="text-slate-500">ekorabazaar.in · Single Admin</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Fixed 256px Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-800 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Header */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 hidden sm:inline">EkoRaa Growth Intelligence</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={fetchPageData}
              disabled={loading}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Data
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        {/* Global Workspace Filter Toolbar */}
        {activePage !== "system" && (
          <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Period Segmented Control */}
              <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                {PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPeriod(opt.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      period === opt.value
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Segment Segmented Control */}
              <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                {SEGMENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSegment(opt.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      segment === opt.value
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {activePage === "behaviour" && causeFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setCauseFilter("all")}
                  className="text-xs text-slate-600 hover:text-slate-900 underline"
                >
                  Clear cause filter ({causeFilter})
                </button>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSynthetic}
                onChange={(e) => setIncludeSynthetic(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Include QA synthetic test records</span>
            </label>
          </div>
        )}

        {/* Active Page Canvas */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {fetchError && (
            <div className="mb-6 p-4 bg-white border border-red-200 rounded-lg text-sm text-red-700 flex items-center justify-between gap-4">
              <span>{fetchError}</span>
              <button
                type="button"
                onClick={fetchPageData}
                className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {loading && !payload ? (
            <LoadingGrid />
          ) : (
            <>
              {activePage === "overview" && (
                <OverviewView
                  payload={payload}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "funnel" && (
                <FunnelView
                  payload={payload}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "behaviour" && (
                <CustomerBehaviourView
                  payload={payload}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  causeFilter={causeFilter}
                  onCauseFilterChange={setCauseFilter}
                  searchQuery={searchQuery}
                  onSearchQueryChange={setSearchQuery}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "products" && (
                <ProductIntelligenceView
                  payload={payload}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "checkout" && (
                <CheckoutDiagnosticsView
                  payload={payload}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "traffic" && (
                <TrafficIntelligenceView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "b2b_b2c" && (
                <B2bB2cAnalyticsView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "retention" && (
                <RetentionView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onResolveFlag={handleResolveFlag}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "ai_recommendations" && (
                <AiRecommendationsView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "experiments" && (
                <ExperimentsView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
              {activePage === "system" && (
                <SystemHealthView
                  payload={payload}
                  period={period}
                  segment={segment}
                  includeSynthetic={includeSynthetic}
                  onRefresh={fetchPageData}
                  onNavigate={handleNavigate}
                  apiPost={apiPost}
                  onInitializeSchema={handleInitializeSchema}
                  initializingSchema={initializingSchema}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
