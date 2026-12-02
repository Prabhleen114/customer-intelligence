import crypto from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
import { AiDiagnosticBrief, RawEvent, SessionDiagnosis } from "@/lib/types";
import { dbQuery, getIstNowString, isDatabaseConfigured } from "@/lib/db";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error(
      "GEMINI_API_KEY is not configured in server environment variables. Configure it in Settings > Secrets to run AI diagnostics."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const MODEL_NAME = "gemini-4-hydrogen";

/**
 * Phase 5 AI Diagnostics:
 * Receives ONLY verified structured analytical snapshots from PostgreSQL / GA4 / PostHog
 * and generates a 7-part diagnostic brief. Strictly forbidden from fabricating metrics
 * or claiming causation without experimental evidence.
 */
export async function generateVerifiedAiDiagnostic(params: {
  scope: string;
  verifiedMetricsSnapshot: Record<string, unknown>;
}): Promise<AiDiagnosticBrief> {
  const ai = getGeminiClient();

  const snapshotJson = JSON.stringify(params.verifiedMetricsSnapshot, null, 2);
  const snapshotHash = crypto.createHash("sha256").update(snapshotJson).digest("hex").slice(0, 16);

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: [
      `Analyze the following VERIFIED EkoRaa Bazaar (${params.scope}) analytical snapshot and produce a structured conversion diagnostic brief.`,
      `VERIFIED DATA SNAPSHOT (JSON):\n${snapshotJson}`,
    ].join("\n\n"),
    config: {
      systemInstruction: [
        "You are a senior conversion analyst for EkoRaa Bazaar (ekorabazaar.in, Indian B2B & B2C craft-supply ecommerce marketplace).",
        "STRICT RULES:",
        "1. Use ONLY the exact numbers, counts, percentages, and error codes provided in the JSON snapshot. NEVER invent, estimate, or hallucinate any metric not present in the snapshot.",
        "2. NEVER claim causation unless experimental holdout data with >= 100 visitors per group is present in the snapshot. Use cautious correlational language ('associated with', 'observed alongside').",
        "3. If the snapshot contains very small sample sizes or zeros, explicitly state 'Insufficient verified data' in confidence_assessment and explain what telemetry is needed.",
        "4. Always quote the exact supporting numbers in supporting_evidence.",
        "5. Propose a manual, controlled A/B experiment (never auto-deployed) with incremental gross margin as primary metric.",
      ].join(" "),
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          problem_detected: { type: Type.STRING },
          supporting_evidence: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          affected_segment: { type: Type.STRING },
          contributing_factors: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          estimated_financial_impact: { type: Type.STRING },
          recommended_investigation: { type: Type.STRING },
          confidence_assessment: { type: Type.STRING },
          proposed_experiment: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              hypothesis: { type: Type.STRING },
              control: { type: Type.STRING },
              variant: { type: Type.STRING },
              primary_metric: { type: Type.STRING },
              min_sample_per_group: { type: Type.INTEGER },
            },
            required: ["name", "hypothesis", "control", "variant", "primary_metric", "min_sample_per_group"],
          },
        },
        required: [
          "problem_detected",
          "supporting_evidence",
          "affected_segment",
          "contributing_factors",
          "estimated_financial_impact",
          "recommended_investigation",
          "confidence_assessment",
          "proposed_experiment",
        ],
      },
    },
  });

  const text = (response.text ?? "{}").trim();
  const parsed = JSON.parse(text);
  const diagnosticId = `diag_${Date.now()}_${snapshotHash.slice(0, 6)}`;

  const brief: AiDiagnosticBrief = {
    diagnostic_id: diagnosticId,
    scope: params.scope,
    created_at_ist: getIstNowString(),
    model_used: MODEL_NAME,
    problem_detected: parsed.problem_detected || "No problem identified from snapshot.",
    supporting_evidence: Array.isArray(parsed.supporting_evidence) ? parsed.supporting_evidence : [],
    affected_segment: parsed.affected_segment || "Unspecified",
    contributing_factors: Array.isArray(parsed.contributing_factors) ? parsed.contributing_factors : [],
    estimated_financial_impact: parsed.estimated_financial_impact || "Cannot compute without verified rupee loss data.",
    recommended_investigation: parsed.recommended_investigation || "Collect more verified events.",
    proposed_experiment: {
      name: parsed.proposed_experiment?.name || "Targeted Checkout Friction Test",
      hypothesis: parsed.proposed_experiment?.hypothesis || "",
      control: parsed.proposed_experiment?.control || "Current experience",
      variant: parsed.proposed_experiment?.variant || "Proposed treatment",
      primary_metric: parsed.proposed_experiment?.primary_metric || "incremental_gross_margin",
      min_sample_per_group: Number(parsed.proposed_experiment?.min_sample_per_group || 100),
    },
    confidence_assessment: parsed.confidence_assessment || "Low — requires experimental verification.",
  };

  if (isDatabaseConfigured()) {
    try {
      await dbQuery(
        `INSERT INTO ai_diagnostics (
           diagnostic_id, scope, input_snapshot_hash, problem_detected, supporting_evidence,
           affected_segment, contributing_factors, estimated_financial_impact,
           recommended_investigation, proposed_experiment, confidence_assessment, model_used
         ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12)`,
        [
          brief.diagnostic_id,
          brief.scope,
          snapshotHash,
          brief.problem_detected,
          JSON.stringify(brief.supporting_evidence),
          brief.affected_segment,
          JSON.stringify(brief.contributing_factors),
          brief.estimated_financial_impact,
          brief.recommended_investigation,
          JSON.stringify(brief.proposed_experiment),
          brief.confidence_assessment,
          brief.model_used,
        ]
      );
    } catch {
      // Do not mask brief if table isn't migrated yet
    }
  }

  return brief;
}

/**
 * On-demand "Explain" button for a single lost session:
 * Sends ONLY the stored diagnosis evidence and raw event trace to Gemini
 * to produce a plain-English explanation and WhatsApp follow-up draft.
 * Never reassigns causes or invents facts.
 */
export async function explainStoredSessionWithGemini(params: {
  diagnosis: SessionDiagnosis;
  events: RawEvent[];
}): Promise<{
  plainEnglishSummary: string;
  draftWhatsAppMessage: string;
  modelUsed: string;
}> {
  const ai = getGeminiClient();
  const payload = {
    session_id: params.diagnosis.session_id,
    cause: params.diagnosis.cause,
    cause_label: params.diagnosis.cause_label,
    confidence: params.diagnosis.confidence,
    cart_value_inr: params.diagnosis.cart_value,
    stored_evidence: params.diagnosis.evidence,
    suggested_action: params.diagnosis.suggested_action,
    events: params.events.slice(0, 30).map((e) => ({
      ts: e.ts,
      event_name: e.event_name,
      page_path: e.page_path,
      product_id: e.product_id,
    })),
  };

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `Explain this stored EkoRaa Bazaar session diagnosis and draft a polite, concise WhatsApp follow-up message strictly grounded in the stored evidence:\n\n${JSON.stringify(payload, null, 2)}`,
    config: {
      systemInstruction:
        "You summarize stored deterministic session diagnoses for EkoRaa Bazaar staff. Never change the assigned cause, never fabricate product names or rupee amounts not in the JSON, and keep the WhatsApp draft polite, short, and non-pushy.",
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          plainEnglishSummary: { type: Type.STRING },
          draftWhatsAppMessage: { type: Type.STRING },
        },
        required: ["plainEnglishSummary", "draftWhatsAppMessage"],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? "{}").trim());
  return {
    plainEnglishSummary: parsed.plainEnglishSummary || "",
    draftWhatsAppMessage: parsed.draftWhatsAppMessage || "",
    modelUsed: MODEL_NAME,
  };
}
