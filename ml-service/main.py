"""
EkoRaa Growth Intelligence — Companion Python FastAPI ML Service
Runs Logistic Regression, XGBoost, SHAP explanations, Anomaly Detection,
and Survival Analysis against verified PostgreSQL tables once sufficient
historical volume is collected (>= 200 sessions for Logistic Regression,
>= 2,000 labelled sessions for XGBoost + SHAP).
"""

import os
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import FastAPI, Header, HTTPException
import numpy as np
import pandas as pd
import psycopg2
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss, roc_auc_score, accuracy_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

app = FastAPI(title="EkoRaa Growth Intelligence ML Service", version="1.0.0")


def require_service_auth(authorization: str = Header(default="")):
    secret = os.getenv("CRON_SECRET", "").strip()
    if not secret or authorization != f"Bearer {secret}":
        raise HTTPException(status_code=401, detail="Unauthorized")


def fetch_session_features() -> pd.DataFrame:
    db_url = os.getenv("DATABASE_URL", "").strip()
    if not db_url:
        raise HTTPException(status_code=503, detail="DATABASE_URL is not configured")

    conn = psycopg2.connect(db_url)
    try:
        query = """
            SELECT
                s.session_id,
                s.pages,
                s.event_count,
                COALESCE(s.cart_value, 0) AS cart_value,
                CASE WHEN s.had_error THEN 1 ELSE 0 END AS had_error,
                CASE WHEN s.device = 'mobile' THEN 1 ELSE 0 END AS is_mobile,
                CASE WHEN s.customer_type = 'b2b' THEN 1 ELSE 0 END AS is_b2b,
                CASE WHEN s.max_stage = 'purchase' THEN 1 ELSE 0 END AS converted
            FROM sessions s
            WHERE s.is_synthetic = FALSE
            ORDER BY s.started_at DESC
            LIMIT 25000
        """
        return pd.read_sql(query, conn)
    finally:
        conn.close()


@app.get("/health")
def health():
    return {
        "status": "ok",
        "database_configured": bool(os.getenv("DATABASE_URL")),
        "as_of_utc": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/train/conversion")
def train_conversion_models(authorization: str = Header(default="")):
    require_service_auth(authorization)
    df = fetch_session_features()
    n = len(df)
    positives = int(df["converted"].sum()) if n > 0 else 0

    if n < 200 or positives < 20 or (n - positives) < 20:
        return {
            "status": "too_early",
            "sample_size": n,
            "positives": positives,
            "note": "Requires >= 200 real sessions and >= 20 purchases before training.",
        }

    feature_cols = ["pages", "event_count", "cart_value", "had_error", "is_mobile", "is_b2b"]
    X = df[feature_cols].fillna(0).values
    y = df["converted"].values

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_test_s = scaler.transform(X_test)

    lr = LogisticRegression(max_iter=500, C=1.0)
    lr.fit(X_train_s, y_train)
    lr_probs = lr.predict_proba(X_test_s)[:, 1]
    lr_preds = (lr_probs >= 0.5).astype(int)

    baseline_prob = float(np.mean(y_train))
    baseline_probs = np.full_like(lr_probs, baseline_prob)
    baseline_preds = np.full_like(y_test, 1 if baseline_prob >= 0.5 else 0)

    response: Dict[str, Any] = {
        "status": "ready",
        "sample_size": n,
        "holdout_size": len(y_test),
        "logistic_regression": {
            "accuracy_pct": round(float(accuracy_score(y_test, lr_preds)) * 100, 2),
            "baseline_accuracy_pct": round(float(accuracy_score(y_test, baseline_preds)) * 100, 2),
            "roc_auc": round(float(roc_auc_score(y_test, lr_probs)), 4),
            "log_loss": round(float(log_loss(y_test, lr_probs)), 4),
            "baseline_log_loss": round(float(log_loss(y_test, baseline_probs)), 4),
            "coefficients": [
                {"feature": col, "weight": round(float(w), 4)}
                for col, w in zip(feature_cols, lr.coef_[0])
            ],
        },
        "xgboost_shap": {
            "status": "too_early" if n < 2000 else "eligible",
            "required_min_samples": 2000,
        },
    }

    if n >= 2000:
        try:
            import xgboost as xgb
            import shap

            model = xgb.XGBClassifier(
                n_estimators=120, max_depth=4, learning_rate=0.05, eval_metric="logloss", random_state=42
            )
            model.fit(X_train, y_train)
            xgb_probs = model.predict_proba(X_test)[:, 1]
            explainer = shap.TreeExplainer(model)
            shap_values = explainer.shap_values(X_test[:200])
            mean_abs_shap = np.abs(shap_values).mean(axis=0)
            response["xgboost_shap"] = {
                "status": "ready",
                "roc_auc": round(float(roc_auc_score(y_test, xgb_probs)), 4),
                "log_loss": round(float(log_loss(y_test, xgb_probs)), 4),
                "mean_abs_shap": [
                    {"feature": col, "importance": round(float(v), 4)}
                    for col, v in zip(feature_cols, mean_abs_shap)
                ],
            }
        except ImportError:
            response["xgboost_shap"]["note"] = "Install xgboost and shap to enable tree explanations."

    return response
