export type CauseCode =
  | "technical_failure"
  | "supply_problem"
  | "whatsapp_diverted"
  | "gst_block"
  | "shipping_shock"
  | "tier_confusion"
  | "trust_hesitation"
  | "price_concern"
  | "unknown";

export type ConfidenceLevel = "high" | "medium" | "low" | "unknown";
export type FunnelStage = "visit" | "view" | "cart" | "checkout" | "purchase";
export type CustomerSegment = "all" | "b2b" | "b2c";
export type DatePeriod = "7d" | "30d" | "90d" | "12m";

export type DashboardPageKey =
  | "overview"
  | "funnel"
  | "behaviour"
  | "products"
  | "checkout"
  | "traffic"
  | "b2b_b2c"
  | "retention"
  | "ai_recommendations"
  | "experiments"
  | "system";

export type SourceStatus = "ok" | "empty" | "not_connected" | "error";

export interface DataProvenance {
  source: string;
  asOfIst: string;
  rowCount: number;
  status: SourceStatus;
  error?: string | null;
  missingEnv?: string[];
  needsMigration?: boolean;
  lastEventAtIst?: string | null;
  note?: string | null;
}

export interface SourcedResult<T> {
  data: T;
  provenance: DataProvenance;
}

export interface RawEvent {
  event_id: string;
  ts: string;
  anonymous_id: string;
  session_id: string;
  customer_id?: string | null;
  account_id?: string | null;
  customer_type?: "b2b" | "b2c" | "unknown";
  event_name: string;
  product_id?: string | null;
  order_id?: string | null;
  page_path?: string;
  device?: string;
  utm?: {
    source?: string;
    medium?: string;
    campaign?: string;
  };
  props?: Record<string, any>;
  is_bot?: boolean;
  is_internal?: boolean;
  is_synthetic?: boolean;
  consent_granted?: boolean;
  event_version?: string;
}

export interface IdentityLink {
  anonymous_id: string;
  customer_id: string;
  account_id?: string | null;
  linked_at: string;
}

export interface SessionRecord {
  session_id: string;
  visitor_key: string;
  customer_id?: string | null;
  account_id?: string | null;
  customer_type?: "b2b" | "b2c" | "unknown";
  started_at: string;
  ended_at: string;
  source: string;
  medium?: string;
  campaign?: string;
  device: string;
  pages: number;
  event_count?: number;
  max_stage: FunnelStage;
  cart_value: number;
  had_error: boolean;
  is_lost: boolean;
  is_recovered?: boolean;
  is_synthetic?: boolean;
  posthog_session_id?: string | null;
}

export interface SessionDiagnosis {
  session_id: string;
  visitor_key: string;
  customer_type?: "b2b" | "b2c" | "unknown";
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  whatsapp_opt_in?: boolean;
  posthog_replay_url?: string | null;
  cart_value: number;
  cause: CauseCode;
  cause_label: string;
  confidence: ConfidenceLevel;
  evidence: string[];
  secondary_causes?: string[];
  suggested_action: string;
  rule_version: string;
  diagnosed_at: string;
  handled?: boolean;
  handled_at?: string | null;
  handled_by?: string | null;
  is_synthetic?: boolean;
}

export interface StandingFlag {
  visitor_key: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  flag: "reorder_due" | "dormant_buyer" | "high_value_at_risk";
  flag_label: string;
  evidence: string[];
  confidence: ConfidenceLevel;
  action: string;
  first_detected_at: string;
  last_updated_at: string;
  resolved: boolean;
}

export interface ActionRecord {
  action_id: number;
  visitor_key: string;
  session_id?: string | null;
  customer_name?: string;
  customer_phone?: string;
  cause: CauseCode;
  action_type: string;
  in_holdout: boolean;
  status: "suggested" | "sent" | "skipped" | "done";
  created_at: string;
  handled_by?: string | null;
  handled_at?: string | null;
  outcome_purchased?: boolean;
  outcome_value?: number;
  outcome_margin?: number;
}

export interface SupplierHealthRecord {
  seller_id: string;
  seller_name: string;
  product_id: string;
  product_name: string;
  avg_dispatch_days: number | null;
  cancel_rate: number | null;
  stockout_days_30d: number;
  listing_completeness: number;
  has_coa_upload: boolean;
  has_photos: boolean;
  is_flagged: boolean;
  flag_reasons: string[];
  updated_at: string;
}

export interface ProductDemandDaily {
  day: string;
  product_id: string;
  product_name: string;
  category: string;
  price_inr: number;
  margin_pct: number;
  stock_count: number;
  views: number;
  unique_viewers: number;
  carts: number;
  unique_carters: number;
  purchases: number;
  units_sold: number;
  net_revenue: number;
  gross_profit: number;
  searches: number;
  no_result_searches: number;
  oos_views: number;
  requests: number;
  whatsapp_clicks: number;
  is_new_launch?: boolean;
  top_diagnosis_cause?: string;
}

export interface SearchSynonym {
  id: string;
  raw_term: string;
  canonical_term: string;
  notes?: string;
}

export interface DailyReconciliationRow {
  dayIst: string;
  dbOrders: number;
  dbNetRevenue: number;
  eventPurchases: number;
  ga4Purchases: number | null;
  dbVsEventGapPct: number | null;
  dbVsGa4GapPct: number | null;
  coveragePct: number | null;
  warning: boolean;
  warningReason?: string | null;
}

export interface AiDiagnosticBrief {
  diagnostic_id: string;
  scope: string;
  created_at_ist: string;
  model_used: string;
  problem_detected: string;
  supporting_evidence: string[];
  affected_segment: string;
  contributing_factors: string[];
  estimated_financial_impact: string;
  recommended_investigation: string;
  proposed_experiment: {
    name: string;
    hypothesis: string;
    control: string;
    variant: string;
    primary_metric: string;
    min_sample_per_group: number;
  };
  confidence_assessment: string;
}

export interface ExperimentRecord {
  experiment_id: string;
  name: string;
  hypothesis: string;
  feature_flag_key: string;
  target_segment: string;
  primary_metric: string;
  status: "draft" | "running" | "paused" | "concluded";
  holdout_pct: number;
  auto_deploy: false;
  control_visitors: number;
  control_conversions: number;
  control_revenue: number;
  control_margin: number;
  variant_visitors: number;
  variant_conversions: number;
  variant_revenue: number;
  variant_margin: number;
  control_rate_pct: number;
  variant_rate_pct: number;
  incremental_lift_pct: number;
  incremental_margin_inr: number;
  is_too_early: boolean;
  created_at: string;
  updated_at: string;
}

export interface MlModelEvaluation {
  model_name: string;
  status: "ready" | "too_early" | "no_data";
  sample_size: number;
  required_min_samples: number;
  train_size: number;
  holdout_size: number;
  model_accuracy?: number;
  baseline_accuracy?: number;
  model_auc_approx?: number;
  model_log_loss?: number;
  baseline_log_loss?: number;
  top_features?: Array<{ feature: string; weight: number; direction: "increases_conversion" | "decreases_conversion" }>;
  note: string;
}

export interface AnomalyAlert {
  metric: string;
  dayIst: string;
  observed: number;
  rollingMean: number;
  rollingStd: number;
  zScore: number;
  severity: "warning" | "critical";
  direction: "drop" | "spike";
  summary: string;
}

export interface SurvivalPoint {
  day: number;
  atRisk: number;
  events: number;
  survivalProbability: number;
}

export interface EnvVarCheck {
  name: string;
  category: "database" | "ga4" | "posthog" | "ai" | "security" | "cron";
  present: boolean;
  requiredFor: string;
}
