import { AnomalyAlert, MlModelEvaluation, SurvivalPoint } from "@/lib/types";

export interface SessionFeatureRow {
  session_id: string;
  pages: number;
  event_count: number;
  cart_value: number;
  had_error: boolean;
  is_mobile: boolean;
  is_b2b: boolean;
  coa_clicks: number;
  tier_views: number;
  whatsapp_clicks: number;
  converted: boolean; // label: 1 = purchase, 0 = no purchase
}

const FEATURE_NAMES = [
  "pages",
  "event_count",
  "cart_value_k",
  "had_error",
  "is_mobile",
  "is_b2b",
  "coa_clicks",
  "tier_views",
  "whatsapp_clicks",
];

function sigmoid(z: number): number {
  if (z > 35) return 1;
  if (z < -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

function logLoss(labels: number[], probs: number[]): number {
  if (labels.length === 0) return 0;
  const eps = 1e-12;
  let total = 0;
  for (let i = 0; i < labels.length; i++) {
    const p = Math.min(1 - eps, Math.max(eps, probs[i]));
    total += -(labels[i] * Math.log(p) + (1 - labels[i]) * Math.log(1 - p));
  }
  return total / labels.length;
}

function computeAuc(labels: number[], probs: number[]): number {
  const pos: number[] = [];
  const neg: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) pos.push(probs[i]);
    else neg.push(probs[i]);
  }
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  let ties = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p > n) wins += 1;
      else if (p === n) ties += 1;
    }
  }
  return (wins + 0.5 * ties) / (pos.length * neg.length);
}

/**
 * Trains L2-regularized Logistic Regression on real historical session features,
 * evaluates strictly on a 20% deterministic held-out split, and compares against
 * a simple majority-class / prior-rate baseline.
 * Enforces minimum sample threshold (200 labelled sessions & >= 20 positives)
 * so weak models never report false certainty.
 */
export function evaluateConversionLogisticRegression(
  rows: SessionFeatureRow[]
): MlModelEvaluation {
  const MIN_REQUIRED = 200;
  if (rows.length === 0) {
    return {
      model_name: "Logistic Regression (L2, Holdout vs. Baseline)",
      status: "no_data",
      sample_size: 0,
      required_min_samples: MIN_REQUIRED,
      train_size: 0,
      holdout_size: 0,
      note: "No historical sessions available yet. Connect PostgreSQL and collect live sessions to train.",
    };
  }

  const positives = rows.filter((r) => r.converted).length;
  const negatives = rows.length - positives;

  if (rows.length < MIN_REQUIRED || positives < 20 || negatives < 20) {
    return {
      model_name: "Logistic Regression (L2, Holdout vs. Baseline)",
      status: "too_early",
      sample_size: rows.length,
      required_min_samples: MIN_REQUIRED,
      train_size: Math.floor(rows.length * 0.8),
      holdout_size: rows.length - Math.floor(rows.length * 0.8),
      note: `Too early to score conversion probability (${rows.length} sessions, ${positives} purchases). Requires at least ${MIN_REQUIRED} labelled sessions and 20+ purchases before model evaluation is reliable.`,
    };
  }

  // Deterministic 80/20 split by session_id hash
  const trainRows: SessionFeatureRow[] = [];
  const holdoutRows: SessionFeatureRow[] = [];
  for (const r of rows) {
    let h = 0;
    for (let i = 0; i < r.session_id.length; i++) {
      h = (h * 31 + r.session_id.charCodeAt(i)) | 0;
    }
    if (Math.abs(h) % 5 === 0) holdoutRows.push(r);
    else trainRows.push(r);
  }

  const toVec = (r: SessionFeatureRow): number[] => [
    r.pages,
    r.event_count,
    r.cart_value / 1000,
    r.had_error ? 1 : 0,
    r.is_mobile ? 1 : 0,
    r.is_b2b ? 1 : 0,
    r.coa_clicks,
    r.tier_views,
    r.whatsapp_clicks,
  ];

  // Standardize features using training set statistics only (no data leakage)
  const dim = FEATURE_NAMES.length;
  const trainX = trainRows.map(toVec);
  const trainY = trainRows.map((r) => (r.converted ? 1 : 0));
  const means = new Array(dim).fill(0);
  const stds = new Array(dim).fill(1);

  for (let j = 0; j < dim; j++) {
    const m = trainX.reduce((s, v) => s + v[j], 0) / trainX.length;
    means[j] = m;
    const variance = trainX.reduce((s, v) => s + (v[j] - m) ** 2, 0) / trainX.length;
    stds[j] = Math.sqrt(variance) || 1;
  }

  const normTrainX = trainX.map((v) => v.map((val, j) => (val - means[j]) / stds[j]));

  // Gradient descent with L2 regularization
  const weights = new Array(dim).fill(0);
  let bias = 0;
  const lr = 0.08;
  const lambda = 0.01;
  const epochs = 180;

  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array(dim).fill(0);
    let gradB = 0;
    for (let i = 0; i < normTrainX.length; i++) {
      let z = bias;
      for (let j = 0; j < dim; j++) z += weights[j] * normTrainX[i][j];
      const err = sigmoid(z) - trainY[i];
      gradB += err;
      for (let j = 0; j < dim; j++) gradW[j] += err * normTrainX[i][j];
    }
    bias -= (lr * gradB) / normTrainX.length;
    for (let j = 0; j < dim; j++) {
      weights[j] -= lr * (gradW[j] / normTrainX.length + lambda * weights[j]);
    }
  }

  // Evaluate on held-out split vs simple prior-rate / majority baseline
  const holdoutY = holdoutRows.map((r) => (r.converted ? 1 : 0));
  const trainPrior = trainY.reduce((s, y) => s + y, 0) / trainY.length;
  const majorityClass = trainPrior >= 0.5 ? 1 : 0;

  const holdoutProbs = holdoutRows.map((r) => {
    const vec = toVec(r).map((val, j) => (val - means[j]) / stds[j]);
    let z = bias;
    for (let j = 0; j < dim; j++) z += weights[j] * vec[j];
    return sigmoid(z);
  });

  const baselineProbs = holdoutY.map(() => trainPrior);
  const modelCorrect = holdoutProbs.filter((p, i) => (p >= 0.5 ? 1 : 0) === holdoutY[i]).length;
  const baselineCorrect = holdoutY.filter((y) => y === majorityClass).length;

  const topFeatures = FEATURE_NAMES.map((name, j) => ({
    feature: name,
    weight: Number(weights[j].toFixed(3)),
    direction: (weights[j] >= 0 ? "increases_conversion" : "decreases_conversion") as
      | "increases_conversion"
      | "decreases_conversion",
  })).sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));

  return {
    model_name: "Logistic Regression (L2, Holdout vs. Baseline)",
    status: "ready",
    sample_size: rows.length,
    required_min_samples: MIN_REQUIRED,
    train_size: trainRows.length,
    holdout_size: holdoutRows.length,
    model_accuracy: Number(((modelCorrect / holdoutY.length) * 100).toFixed(1)),
    baseline_accuracy: Number(((baselineCorrect / holdoutY.length) * 100).toFixed(1)),
    model_auc_approx: Number(computeAuc(holdoutY, holdoutProbs).toFixed(3)),
    model_log_loss: Number(logLoss(holdoutY, holdoutProbs).toFixed(4)),
    baseline_log_loss: Number(logLoss(holdoutY, baselineProbs).toFixed(4)),
    top_features: topFeatures.slice(0, 6),
    note: "Trained on 80% split with feature standardization and evaluated strictly on 20% deterministic holdout.",
  };
}

/**
 * Rolling Z-score anomaly detection on daily time series (requires >= 10 days of real history).
 */
export function detectDailyAnomalies(
  metricName: string,
  series: Array<{ dayIst: string; value: number }>
): AnomalyAlert[] {
  if (series.length < 10) return [];
  const alerts: AnomalyAlert[] = [];
  const windowSize = 7;

  for (let i = windowSize; i < series.length; i++) {
    const windowVals = series.slice(i - windowSize, i).map((p) => p.value);
    const mean = windowVals.reduce((s, v) => s + v, 0) / windowVals.length;
    const variance = windowVals.reduce((s, v) => s + (v - mean) ** 2, 0) / windowVals.length;
    const std = Math.sqrt(variance);

    if (std < 1e-6) continue;
    const observed = series[i].value;
    const z = (observed - mean) / std;

    if (Math.abs(z) >= 2.2) {
      const direction = z < 0 ? "drop" : "spike";
      const severity = Math.abs(z) >= 3.0 ? "critical" : "warning";
      alerts.push({
        metric: metricName,
        dayIst: series[i].dayIst,
        observed: Number(observed.toFixed(2)),
        rollingMean: Number(mean.toFixed(2)),
        rollingStd: Number(std.toFixed(2)),
        zScore: Number(z.toFixed(2)),
        severity,
        direction,
        summary: `${metricName} showed a ${severity} ${direction} on ${series[i].dayIst} (observed ${observed.toFixed(1)} vs 7d mean ${mean.toFixed(1)}, z=${z.toFixed(2)}).`,
      });
    }
  }

  return alerts.slice(-6).reverse();
}

/**
 * Kaplan-Meier survival curve estimation for customer repeat-order retention
 * (days between first order and second order / censoring).
 */
export function computeKaplanMeierSurvival(
  observations: Array<{ durationDays: number; churnedOrReordered: boolean }>
): { status: "ready" | "too_early" | "no_data"; points: SurvivalPoint[]; sampleSize: number } {
  if (observations.length === 0) {
    return { status: "no_data", points: [], sampleSize: 0 };
  }
  if (observations.length < 30) {
    return { status: "too_early", points: [], sampleSize: observations.length };
  }

  const checkpoints = [7, 14, 21, 30, 45, 60, 90, 120];
  let survivalProb = 1.0;
  const points: SurvivalPoint[] = [];

  let prevDay = 0;
  for (const day of checkpoints) {
    const atRisk = observations.filter((o) => o.durationDays >= prevDay).length;
    const eventsInInterval = observations.filter(
      (o) => o.churnedOrReordered && o.durationDays > prevDay && o.durationDays <= day
    ).length;

    if (atRisk > 0) {
      survivalProb *= 1 - eventsInInterval / atRisk;
    }
    points.push({
      day,
      atRisk,
      events: eventsInInterval,
      survivalProbability: Number((survivalProb * 100).toFixed(1)),
    });
    prevDay = day;
  }

  return { status: "ready", points, sampleSize: observations.length };
}
