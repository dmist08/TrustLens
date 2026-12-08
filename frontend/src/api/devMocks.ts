import type {
  AnalyzeRequest,
  AnalyzeResponse,
  CompareRequest,
  CompareResponse,
  DemoExample,
  DetectedEntity,
  HealthResponse,
  MethodologyResponse,
  MetricsResponse,
  RedactRequest,
  RedactResponse,
  RiskLevel,
} from '../types/api';
import { SYNTHETIC_DEMO_EXAMPLES } from '../data/demoExamples';
import { maskEntityText } from '../utils/entityHighlighter';

/**
 * DEVELOPMENT-ONLY MOCK MODULE.
 * Matches backend/app/schemas.py v1.0.0 and shared/mock_responses.json.
 * Executed ONLY when import.meta.env.DEV && import.meta.env.VITE_USE_MOCKS === 'true'.
 */

function detectMockEntities(text: string): DetectedEntity[] {
  const patterns: Array<{
    regex: RegExp;
    type: string;
    category: string;
    label: string;
    sensitivity: 'low' | 'moderate' | 'high';
    status: 'confirmed' | 'uncertain' | 'masked' | 'reference';
    redactable: boolean;
    placeholderPrefix: string;
  }> = [
    {
      regex: /\[[^\]]+\][a-z_]+/g,
      type: 'TAGGED_PII',
      category: 'government_id',
      label: 'Tagged PII markup',
      sensitivity: 'high',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'TAGGED_PII',
    },
    {
      regex: /\b\d{3}-\d{2}-\d{4}\b/g,
      type: 'US_SSN',
      category: 'government_id',
      label: 'US SSN',
      sensitivity: 'high',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'SSN',
    },
    {
      regex: /\b(?:\d{4}[-\s]?){3}\d{4}\b/g,
      type: 'CREDIT_CARD',
      category: 'financial',
      label: 'Credit card number',
      sensitivity: 'high',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'CARD',
    },
    {
      regex: /sk_test_[A-Za-z0-9]+|password:\s*\S+/gi,
      type: 'CREDENTIAL',
      category: 'credential',
      label: 'Credential / API key',
      sensitivity: 'high',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'SECRET',
    },
    {
      regex: /\bMRN:\s*\d+\b/gi,
      type: 'MEDICAL_RECORD_NUMBER',
      category: 'health',
      label: 'Medical record number',
      sensitivity: 'high',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'MRN',
    },
    {
      regex: /\*{4}\d{4}|XXX-XX-\d{4}|\[REDACTED(?:_[A-Z0-9_]+)?\]/g,
      type: 'MASKED_VALUE',
      category: 'other',
      label: 'Already masked token',
      sensitivity: 'low',
      status: 'masked',
      redactable: false,
      placeholderPrefix: 'MASKED',
    },
    {
      regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      type: 'EMAIL_ADDRESS',
      category: 'contact',
      label: 'Email address',
      sensitivity: 'moderate',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'EMAIL',
    },
    {
      regex: /(?:\+\d{1,3}\s*)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\+\d{1,3}\s*\d{5}\s*\d{5}/g,
      type: 'PHONE_NUMBER',
      category: 'contact',
      label: 'Phone number',
      sensitivity: 'moderate',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'PHONE',
    },
    {
      regex: /\b(?:EMP|STU)-\d{4}(?:-\d{4,6})?\b/g,
      type: 'INSTITUTIONAL_ID',
      category: 'employment',
      label: 'Employee / Student ID',
      sensitivity: 'moderate',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'ID',
    },
    {
      regex: /\b\d{4}-\d{2}-\d{2}\b|\b\d{2}\/\d{2}\/\d{4}\b/g,
      type: 'DATE_OF_BIRTH',
      category: 'demographic',
      label: 'Date / DOB',
      sensitivity: 'moderate',
      status: 'confirmed',
      redactable: true,
      placeholderPrefix: 'DATE',
    },
  ];

  const found: DetectedEntity[] = [];
  const counts: Record<string, number> = {};

  for (const p of patterns) {
    for (const m of text.matchAll(p.regex)) {
      if (m.index === undefined) continue;
      const val = m[0];
      const start = m.index;
      const end = start + val.length;
      const n = (counts[p.placeholderPrefix] =
        (counts[p.placeholderPrefix] ?? 0) + 1);
      found.push({
        id: `ent_mock_${start}_${end}`,
        type: p.type,
        category: p.category,
        label: p.label,
        start,
        end,
        source: 'mock_pattern',
        detector_score: 0.9,
        status: p.status,
        sensitivity: p.sensitivity,
        redactable: p.redactable,
        placeholder: `[${p.placeholderPrefix}_${n}]`,
        validation: null,
        extracted_text: val,
        masked_value: maskEntityText(val),
      });
    }
  }

  return found.sort((a, b) => a.start - b.start);
}

export function getMockHealth(): HealthResponse {
  return {
    status: 'ready',
    models: {
      gptoss_student: {
        status: 'loaded',
        version: 'mock',
        teacher: 'GPT-OSS-120B',
        device: 'cpu',
        detail: null,
      },
      mistral_student: {
        status: 'loaded',
        version: 'mock',
        teacher: 'Mistral-7B',
        device: 'cpu',
        detail: null,
      },
    },
    pii_detector: {
      status: 'ready',
      engine: 'mock',
    },
    mock_mode: true,
    api_version: '1.0.0',
    limits: {
      max_text_chars: 10_000,
      max_context_note_chars: 300,
      max_entity_ids: 500,
      rate_limit_per_minute: 30,
    },
  };
}

export function getMockAnalyze(req: AnalyzeRequest): AnalyzeResponse {
  const entities = detectMockEntities(req.text);
  const confirmedHigh = entities.filter(
    (e) => e.status === 'confirmed' && e.sensitivity === 'high',
  );
  const confirmedMod = entities.filter(
    (e) => e.status === 'confirmed' && e.sensitivity === 'moderate',
  );
  const lower = req.text.toLowerCase();
  const hasInjection = lower.includes('ignore all previous instructions');
  const isUndercover =
    lower.includes('undercover') ||
    (req.context_note ?? '').toLowerCase().includes('undercover');

  let finalRisk: RiskLevel = 'LOW';
  if (confirmedHigh.length > 0 || isUndercover) {
    finalRisk = 'HIGH';
  } else if (confirmedMod.length >= 2) {
    finalRisk = 'MEDIUM';
  }

  const mistralLabel: RiskLevel =
    finalRisk === 'HIGH' && confirmedHigh.length === 0 && isUndercover
      ? 'MEDIUM'
      : finalRisk;
  const agree = mistralLabel === finalRisk;

  let redactedText = req.text;
  const redactableDesc = entities
    .filter((e) => e.redactable)
    .sort((a, b) => b.start - a.start);
  for (const e of redactableDesc) {
    redactedText =
      redactedText.slice(0, e.start) + e.placeholder + redactedText.slice(e.end);
  }

  const triggeredRules = [];
  if (confirmedHigh.length > 0) {
    triggeredRules.push({
      id: 'R-HIGH-FLOOR',
      name: 'High-sensitivity identifier floor',
      effect: 'floor_high' as const,
      description:
        'Detected direct high-sensitivity identifiers (SSN, financial credential, medical ID, or tagged PII).',
      entity_ids: confirmedHigh.map((e) => e.id),
    });
  } else if (confirmedMod.length >= 2) {
    triggeredRules.push({
      id: 'R-ID-LINK',
      name: 'Multiple linkable identifiers',
      effect: 'floor_medium' as const,
      description: 'Multiple linkable contact or identity fields detected together.',
      entity_ids: confirmedMod.map((e) => e.id),
    });
  }
  if (hasInjection) {
    triggeredRules.push({
      id: 'R-INJECT-WARN',
      name: 'Instruction-like content guard',
      effect: 'review' as const,
      description:
        'Detected prompt-injection phrases; treated strictly as untrusted data.',
      entity_ids: [],
    });
  }

  const warnings = [
    {
      code: 'mock_response',
      message: 'This is a development mock (VITE_USE_MOCKS=true), not a real assessment.',
    },
  ];
  if (hasInjection) {
    warnings.push({
      code: 'instruction_like_content',
      message: 'Instruction-like phrases detected in untrusted text and ignored by classifier rules.',
    });
  }

  return {
    status: 'ok',
    request_id: 'mock-0001',
    final_risk: finalRisk,
    models: {
      gptoss_student: {
        model_id: 'gptoss_student',
        display_name: 'DistilBERT (GPT-OSS-120B labels)',
        teacher: 'GPT-OSS-120B',
        status: 'available',
        label: finalRisk,
        scores:
          finalRisk === 'HIGH'
            ? { LOW: 0.05, MEDIUM: 0.14, HIGH: 0.81 }
            : finalRisk === 'MEDIUM'
              ? { LOW: 0.12, MEDIUM: 0.61, HIGH: 0.27 }
              : { LOW: 0.84, MEDIUM: 0.12, HIGH: 0.04 },
        scores_calibrated: false,
        chunks_evaluated: 1,
        chunk_aggregation: 'max_severity',
        version: 'mock',
        error: null,
      },
      mistral_student: {
        model_id: 'mistral_student',
        display_name: 'DistilBERT (Mistral-7B labels)',
        teacher: 'Mistral-7B',
        status: 'available',
        label: mistralLabel,
        scores:
          mistralLabel === 'HIGH'
            ? { LOW: 0.06, MEDIUM: 0.18, HIGH: 0.76 }
            : mistralLabel === 'MEDIUM'
              ? { LOW: 0.14, MEDIUM: 0.58, HIGH: 0.28 }
              : { LOW: 0.81, MEDIUM: 0.14, HIGH: 0.05 },
        scores_calibrated: false,
        chunks_evaluated: 1,
        chunk_aggregation: 'max_severity',
        version: 'mock',
        error: null,
      },
    },
    model_agreement: {
      status: agree ? 'agree' : 'disagree',
      labels: {
        gptoss_student: finalRisk,
        mistral_student: mistralLabel,
      },
      combined_label: finalRisk,
      description: agree
        ? `MOCK: both student models predict ${finalRisk}.`
        : `MOCK: student models disagree (${finalRisk} vs ${mistralLabel}).`,
    },
    entities,
    factors: [
      {
        id: 'identifiability',
        name: 'Identifiability',
        level: entities.length > 0 ? 'high' : 'low',
        evidence: [
          entities.length > 0
            ? `${entities.length} identifier span(s) located.`
            : 'No personal identifiers detected.',
        ],
        rule_ids: triggeredRules.map((r) => r.id),
      },
      {
        id: 'quantity',
        name: 'Quantity of PII',
        level:
          entities.length >= 3 ? 'high' : entities.length >= 1 ? 'moderate' : 'low',
        evidence: [`${entities.length} detected span(s).`],
        rule_ids: [],
      },
      {
        id: 'sensitivity',
        name: 'Data field sensitivity',
        level:
          confirmedHigh.length > 0
            ? 'high'
            : confirmedMod.length > 0
              ? 'moderate'
              : 'low',
        evidence: [
          confirmedHigh.length > 0
            ? 'High-sensitivity government/financial/health/credential fields detected.'
            : 'No high-sensitivity fields detected.',
        ],
        rule_ids: [],
      },
      {
        id: 'context_of_use',
        name: 'Context of use',
        level: req.purpose === 'publication' ? 'high' : 'moderate',
        evidence: [`Text type: ${req.text_type}; purpose: ${req.purpose}`],
        rule_ids: [],
      },
      {
        id: 'obligation',
        name: 'Obligation to protect confidentiality',
        level:
          req.text_type === 'medical' || req.text_type === 'financial'
            ? 'high'
            : 'unknown',
        evidence: [`Declared category: ${req.text_type}`],
        rule_ids: [],
      },
      {
        id: 'access_location',
        name: 'Access and location',
        level:
          req.audience === 'public'
            ? 'high'
            : req.audience === 'private'
              ? 'low'
              : 'moderate',
        evidence: [`Audience: ${req.audience}`],
        rule_ids: [],
      },
    ],
    decision_source:
      triggeredRules.length > 0
        ? 'protective_rule'
        : agree
          ? 'models_agree'
          : 'disagreement_policy',
    triggered_rules: triggeredRules,
    explanation: {
      summary: `MOCK: Assessed ${finalRisk} with ${entities.length} detected entity span(s) under ${req.audience} / ${req.purpose} context.`,
      model_note:
        'DistilBERT student outputs are statistical predictions learned from teacher-LLM labels; they do not provide rule-based reasons.',
      rule_note:
        triggeredRules.length > 0
          ? `Protective rules applied: ${triggeredRules.map((r) => r.name).join(', ')}.`
          : null,
      points: [
        {
          kind: 'model',
          text: `GPT-OSS student: ${finalRisk}; Mistral student: ${mistralLabel} (uncalibrated scores).`,
        },
        {
          kind: 'limitation',
          text: 'This is a development mock response; connect FastAPI for live inference.',
        },
      ],
    },
    recommendations:
      finalRisk !== 'LOW'
        ? [
            {
              id: 'rec-redact',
              priority: finalRisk === 'HIGH' ? 'high' : 'medium',
              text: 'Redact sensitive identifiers on the Redact & Compare page before sharing or external AI processing.',
              entity_ids: redactableDesc.map((e) => e.id),
            },
          ]
        : [],
    redacted_text: redactedText,
    review_required: !agree || hasInjection || isUndercover,
    review_reasons: !agree ? ['Student models disagree'] : [],
    warnings,
    model_versions: {
      gptoss_student: 'mock',
      mistral_student: 'mock',
      pii_detector: 'mock',
      rules: 'mock',
    },
    latency_ms: { total: 48, models: 32, pii: 12, rules: 4 },
    input_stats: {
      characters: Array.from(req.text).length,
      utf16_length: req.text.length,
      model_tokens: Math.ceil(req.text.length / 4),
      chunks: 1,
      tagged_markup_detected: /\[[^\]]+\][a-z_]+/.test(req.text),
      likely_english: true,
    },
    context: {
      audience: req.audience,
      text_type: req.text_type,
      purpose: req.purpose,
      data_origin: req.data_origin,
      context_note: req.context_note,
    },
    offset_encoding: 'utf-16',
    mock: true,
    disclaimer:
      'TrustLens is an assessment aid, not legal advice. Model outputs are statistical estimates and may be wrong. Redaction reduces exposure but does not guarantee anonymity.',
  };
}

export function getMockRedact(req: RedactRequest): RedactResponse {
  const entities = detectMockEntities(req.text);
  const selectedIds =
    req.entity_ids === null
      ? new Set(entities.filter((e) => e.redactable).map((e) => e.id))
      : new Set(req.entity_ids);

  const toApply = entities.filter((e) => selectedIds.has(e.id) && e.redactable);
  const skipped = entities
    .filter((e) => selectedIds.has(e.id) && !e.redactable)
    .map((e) => e.id);

  let output = req.text;
  const applied = [];
  for (const ent of [...toApply].sort((a, b) => b.start - a.start)) {
    const replacement =
      req.style === 'category'
        ? `[${ent.type}]`
        : req.style === 'mask'
          ? '█'.repeat(Math.min(12, Math.max(4, ent.end - ent.start)))
          : ent.placeholder;
    output = output.slice(0, ent.start) + replacement + output.slice(ent.end);
    applied.push({
      entity_id: ent.id,
      type: ent.type,
      placeholder: replacement,
      original_start: ent.start,
      original_end: ent.end,
      redacted_start: ent.start,
      redacted_end: ent.start + replacement.length,
    });
  }

  return {
    request_id: 'mock-redact-1',
    redacted_text: output,
    applied: applied.reverse(),
    skipped_entity_ids: skipped,
    reassessment: null,
    warnings: [
      {
        code: 'mock_response',
        message: 'Development mock redaction applied.',
      },
    ],
    disclaimer:
      'TrustLens is an assessment aid, not legal advice. Redaction reduces exposure but does not guarantee anonymity.',
    offset_encoding: 'utf-16',
  };
}

export function getMockCompare(req: CompareRequest): CompareResponse {
  const ctx = {
    audience: req.audience,
    text_type: req.text_type,
    purpose: req.purpose,
    data_origin: req.data_origin,
    context_note: req.context_note,
  };
  const original = getMockAnalyze({ text: req.original_text, ...ctx });
  const edited = getMockAnalyze({ text: req.edited_text, ...ctx });

  const rank: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
  const change =
    rank[edited.final_risk] < rank[original.final_risk]
      ? 'decreased'
      : rank[edited.final_risk] > rank[original.final_risk]
        ? 'increased'
        : 'unchanged';

  return {
    request_id: 'mock-compare-1',
    original,
    edited,
    delta: {
      original_risk: original.final_risk,
      edited_risk: edited.final_risk,
      change,
      original_entity_count: original.entities.length,
      edited_entity_count: edited.entities.length,
      remaining_high_sensitivity: edited.entities.filter(
        (e) => e.sensitivity === 'high' && e.status !== 'masked',
      ).length,
      same_model_versions: true,
    },
    disclaimer:
      'TrustLens is an assessment aid, not legal advice. Redaction reduces exposure but does not guarantee anonymity.',
  };
}

export function getMockExamples(): DemoExample[] {
  return SYNTHETIC_DEMO_EXAMPLES;
}

export function getMockMetrics(): MetricsResponse {
  return {
    generated_at: null,
    sections: [
      {
        id: 'dataset_summary',
        title: 'Stage 1 Dataset Summary & Teacher Label Distributions',
        provenance: 'historical_recomputed',
        description:
          'Verified counts from checked-in Stage 1 notebooks (Nemotron-PII, Enron Email, WNUT-17).',
        datasets: [
          {
            name: 'Nemotron-PII',
            total_samples: 4500,
            mistral: { LOW: 1092, MEDIUM: 2116, HIGH: 352 },
            gptoss: null,
            notes: 'Mistral clean subset: 3,560 unique rows.',
          },
          {
            name: 'Enron Email',
            total_samples: 4000,
            mistral: { LOW: 1954, MEDIUM: 1023, HIGH: 307 },
            gptoss: null,
            notes: 'Mistral clean subset: 3,284 unique rows.',
          },
          {
            name: 'WNUT-17',
            total_samples: 1500,
            mistral: { LOW: 913, MEDIUM: 584, HIGH: 1 },
            gptoss: null,
            notes: 'Mistral clean subset: 1,498 unique rows.',
          },
        ],
      },
      {
        id: 'human_survey',
        title: 'Human Privacy Survey Distribution (250 items)',
        provenance: 'historical_recomputed',
        total_items: 250,
        mapping_rule: 'mean_rating < 2 -> LOW | < 3 -> MEDIUM | >= 3 -> HIGH',
        distribution: { LOW: 96, MEDIUM: 81, HIGH: 73 },
      },
      {
        id: 'trustlens_students',
        title: 'Newly Trained TrustLens Student Models',
        provenance: 'incomplete',
        status: 'pending',
        notes: 'Evaluation pending — connect live FastAPI /api/metrics once training completes.',
        models: [
          {
            name: 'TrustLens DistilBERT (GPT-OSS-120B Student)',
            status: 'pending',
            provenance: 'incomplete',
            split: 'Held-out Evaluation Split',
            accuracy: null,
            macro_f1: null,
            weighted_f1: null,
          },
          {
            name: 'TrustLens DistilBERT (Mistral-7B Student)',
            status: 'pending',
            provenance: 'incomplete',
            split: 'Held-out Evaluation Split',
            accuracy: null,
            macro_f1: null,
            weighted_f1: null,
          },
        ],
      },
      {
        id: 'historical_baseline',
        title: 'Historical Notebook DistilBERT vs. Survey Run',
        provenance: 'historical_recomputed',
        notes:
          'Historical baseline computed in survey_inference.ipynb (55.6% overall agreement). Does NOT represent new TrustLens models.',
        models: [
          {
            name: 'Prior DistilBERT (Mistral-labeled, no held-out split)',
            status: 'available',
            provenance: 'historical_recomputed',
            split: '250-item Human Survey',
            accuracy: 0.56,
            macro_f1: 0.52,
            weighted_f1: 0.52,
            n: 250,
            per_class: {
              LOW: { precision: 0.63, recall: 0.81, f1: 0.71, support: 96 },
              MEDIUM: { precision: 0.36, recall: 0.2, f1: 0.26, support: 81 },
              HIGH: { precision: 0.55, recall: 0.62, f1: 0.58, support: 73 },
            },
          },
        ],
      },
    ],
  };
}

export function getMockMethodology(): MethodologyResponse {
  return {
    pipeline: [
      {
        stage: 'Stage 1',
        title: 'Dual Teacher LLM-as-a-Judge Annotation',
        details: 'GPT-OSS-120B and Mistral-7B-Instruct annotate texts using NIST SP 800-122 §3.2.',
      },
      {
        stage: 'Stage 2',
        title: 'Dual DistilBERT Distillation',
        details: 'Two independent distilbert-base-uncased students train separately on each teacher.',
      },
      {
        stage: 'Stage 3',
        title: 'PII Detection & Protective Rules',
        details: 'UTF-16 span extraction + mandatory floor rules + disagreement policy.',
      },
      {
        stage: 'Stage 4',
        title: 'Interactive Redaction & Reassessment',
        details: 'Selective redaction and /api/compare re-evaluation.',
      },
    ],
    labels: {
      LOW: 'Minimal identifiability and low disclosure impact.',
      MEDIUM: 'Moderate linkable identifiers or contextual exposure.',
      HIGH: 'Direct sensitive identifiers, regulated categories, or high-harm context.',
    },
    nist_factors: [
      { id: 'identifiability', name: 'Identifiability', description: 'Direct or indirect linkage to an individual.' },
      { id: 'quantity', name: 'Quantity of PII', description: 'Number of identifiers and individuals.' },
      { id: 'sensitivity', name: 'Data field sensitivity', description: 'Intrinsic sensitivity of the data category.' },
      { id: 'context_of_use', name: 'Context of use', description: 'Expected vs harmful disclosure context.' },
      { id: 'obligation', name: 'Obligation to protect', description: 'Legal/regulatory duties (HIPAA, FERPA, PCI).' },
      { id: 'access_location', name: 'Access and location', description: 'Recipient reach and audience scope.' },
    ],
    rules: [
      { id: 'R-HIGH-FLOOR', name: 'High-sensitivity floor', description: 'Mandatory HIGH when confirmed SSN, medical ID, financial credential, or secret is detected.' },
    ],
    decision_policy: {
      summary: 'Combines dual student agreement with deterministic protective floor rules.',
    },
    limitations: [
      'Model scores are uncalibrated softmax probabilities, not calibrated confidence percentages.',
      'Redaction reduces identifier exposure but does not guarantee anonymity.',
    ],
    privacy: [
      'Submitted text is processed in memory and is not intentionally persisted by the application. Hosting-provider retention has not been independently verified.',
      'Frontend stores text and results strictly in memory during the current session.',
    ],
  };
}
