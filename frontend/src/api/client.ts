import type {
  AnalyzeContext,
  AnalyzeRequest,
  AnalyzeResponse,
  ApiErrorDetail,
  ApiErrorInfo,
  CompareRequest,
  CompareResponse,
  DemoExample,
  DetectedEntity,
  EntityStatus,
  HealthResponse,
  MethodologyResponse,
  MetricsResponse,
  MetricsSection,
  ModelAgreement,
  ModelResult,
  NistFactorAssessment,
  Recommendation,
  RedactRequest,
  RedactResponse,
  RiskLevel,
  Sensitivity,
  TriggeredRule,
  WarningItem,
} from '../types/api';
import { maskEntityText } from '../utils/entityHighlighter';
import { normalizeContextNote } from '../utils/textLength';

const DEFAULT_TIMEOUT_MS = 35_000;

/**
 * Explicit development-only mock mode flag.
 * In production builds Vite evaluates `import.meta.env.DEV` as `false` at compile time,
 * ensuring dev mock payloads are eliminated and never used silently.
 */
export const IS_DEV_MOCK_MODE: boolean =
  Boolean(import.meta.env.DEV) && import.meta.env.VITE_USE_MOCKS === 'true';

function getApiBaseUrl(): string {
  if (import.meta.env.DEV) {
    const raw = (import.meta.env.VITE_API_BASE_URL ?? '').trim();
    return raw.replace(/\/+$/, '');
  }
  return '';
}

export class TrustLensApiError extends Error {
  readonly info: ApiErrorInfo;

  constructor(info: ApiErrorInfo) {
    super(info.message);
    this.name = 'TrustLensApiError';
    this.info = info;
  }
}

function throwInvalidResponse(message: string): never {
  throw new TrustLensApiError({
    message,
    statusCode: null,
    code: 'invalid_response',
    details: [],
    requestId: null,
    isTimeout: false,
    isAborted: false,
    isNetworkError: false,
  });
}

export function normalizeRiskLevel(value: unknown): RiskLevel | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  if (upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
    return upper;
  }
  return null;
}

function sanitizeContext(ctx: AnalyzeContext): AnalyzeContext {
  // Never truncate: the UI blocks notes over the API limit (counted in code points) before submission.
  const note = normalizeContextNote(ctx.context_note);
  return {
    audience: ctx.audience,
    text_type: ctx.text_type,
    purpose: ctx.purpose,
    data_origin: ctx.data_origin,
    context_note: note,
  };
}

function normalizeModelResult(raw: unknown, fallbackId: string): ModelResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const label = normalizeRiskLevel(obj.label);
  const rawStatus = obj.status;
  const status: ModelResult['status'] =
    rawStatus === 'available' || rawStatus === 'unavailable' || rawStatus === 'error'
      ? rawStatus
      : label !== null
        ? 'available'
        : 'unavailable';

  let scores: ModelResult['scores'] = null;
  if (obj.scores && typeof obj.scores === 'object') {
    const s = obj.scores as Record<string, unknown>;
    if (
      typeof s.LOW === 'number' &&
      Number.isFinite(s.LOW) &&
      typeof s.MEDIUM === 'number' &&
      Number.isFinite(s.MEDIUM) &&
      typeof s.HIGH === 'number' &&
      Number.isFinite(s.HIGH)
    ) {
      scores = { LOW: s.LOW, MEDIUM: s.MEDIUM, HIGH: s.HIGH };
    }
  }

  return {
    model_id: typeof obj.model_id === 'string' ? obj.model_id : fallbackId,
    display_name:
      typeof obj.display_name === 'string'
        ? obj.display_name
        : fallbackId === 'gptoss_student'
          ? 'DistilBERT (GPT-OSS-120B labels)'
          : 'DistilBERT (Mistral-7B labels)',
    teacher:
      typeof obj.teacher === 'string'
        ? obj.teacher
        : fallbackId === 'gptoss_student'
          ? 'GPT-OSS-120B'
          : 'Mistral-7B',
    status,
    label: status === 'available' ? label : null,
    scores: status === 'available' ? scores : null,
    scores_calibrated: Boolean(obj.scores_calibrated),
    chunks_evaluated:
      typeof obj.chunks_evaluated === 'number' ? obj.chunks_evaluated : 0,
    chunk_aggregation:
      typeof obj.chunk_aggregation === 'string' ? obj.chunk_aggregation : null,
    version: typeof obj.version === 'string' ? obj.version : null,
    error: typeof obj.error === 'string' ? obj.error : null,
  };
}

function normalizeAgreement(
  raw: unknown,
  gptoss: ModelResult,
  mistral: ModelResult,
): ModelAgreement {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawStatus = obj.status;
  const status: ModelAgreement['status'] =
    rawStatus === 'agree' ||
    rawStatus === 'disagree' ||
    rawStatus === 'single_model' ||
    rawStatus === 'no_models'
      ? rawStatus
      : gptoss.status === 'available' && mistral.status === 'available'
        ? gptoss.label === mistral.label
          ? 'agree'
          : 'disagree'
        : gptoss.status === 'available' || mistral.status === 'available'
          ? 'single_model'
          : 'no_models';

  const labels: Record<string, RiskLevel | null> = {
    gptoss_student: gptoss.label,
    mistral_student: mistral.label,
  };
  if (obj.labels && typeof obj.labels === 'object') {
    for (const [k, v] of Object.entries(obj.labels as Record<string, unknown>)) {
      labels[k] = normalizeRiskLevel(v);
    }
  }

  return {
    status,
    labels,
    combined_label: normalizeRiskLevel(obj.combined_label),
    description: typeof obj.description === 'string' ? obj.description : '',
  };
}

function normalizeEntities(raw: unknown, sourceText: string): DetectedEntity[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const start = typeof obj.start === 'number' ? obj.start : -1;
    const end = typeof obj.end === 'number' ? obj.end : -1;
    const validSlice =
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      end <= sourceText.length &&
      start < end;
    const extracted = validSlice ? sourceText.slice(start, end) : '';
    const rawStatus = obj.status;
    const status: EntityStatus =
      rawStatus === 'confirmed' ||
      rawStatus === 'uncertain' ||
      rawStatus === 'masked' ||
      rawStatus === 'reference'
        ? rawStatus
        : 'confirmed';

    const rawSens = obj.sensitivity;
    const sensitivity: Sensitivity =
      rawSens === 'low' || rawSens === 'moderate' || rawSens === 'high'
        ? rawSens
        : 'moderate';

    const type = typeof obj.type === 'string' ? obj.type : 'OTHER';

    return {
      id: typeof obj.id === 'string' ? obj.id : `ent_${idx}_${start}_${end}`,
      type,
      category: typeof obj.category === 'string' ? obj.category : 'other',
      label: typeof obj.label === 'string' ? obj.label : type,
      start,
      end,
      source: typeof obj.source === 'string' ? obj.source : 'unknown',
      detector_score:
        typeof obj.detector_score === 'number' ? obj.detector_score : 0,
      status,
      sensitivity,
      redactable: typeof obj.redactable === 'boolean' ? obj.redactable : true,
      placeholder:
        typeof obj.placeholder === 'string' ? obj.placeholder : `[${type}]`,
      validation: typeof obj.validation === 'string' ? obj.validation : null,
      extracted_text: extracted,
      masked_value: maskEntityText(extracted),
    };
  });
}

function normalizeFactors(raw: unknown): NistFactorAssessment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const ev = Array.isArray(obj.evidence)
      ? obj.evidence.filter((x): x is string => typeof x === 'string')
      : typeof obj.evidence === 'string' && obj.evidence
        ? [obj.evidence]
        : [];
    const ruleIds = Array.isArray(obj.rule_ids)
      ? obj.rule_ids.filter((x): x is string => typeof x === 'string')
      : [];
    return {
      id: typeof obj.id === 'string' ? obj.id : `factor_${idx}`,
      name: typeof obj.name === 'string' ? obj.name : `Factor ${idx + 1}`,
      level: typeof obj.level === 'string' ? obj.level : 'unknown',
      evidence: ev,
      rule_ids: ruleIds,
    };
  });
}

function normalizeRules(raw: unknown): TriggeredRule[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      id: typeof obj.id === 'string' ? obj.id : `rule_${idx}`,
      name: typeof obj.name === 'string' ? obj.name : `Rule ${idx + 1}`,
      effect: typeof obj.effect === 'string' ? obj.effect : 'note',
      description: typeof obj.description === 'string' ? obj.description : '',
      entity_ids: Array.isArray(obj.entity_ids)
        ? obj.entity_ids.filter((x): x is string => typeof x === 'string')
        : [],
    };
  });
}

function normalizeWarnings(raw: unknown): WarningItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((w) => {
      if (typeof w === 'string') {
        return { code: 'notice', message: w };
      }
      const obj = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
      return {
        code: typeof obj.code === 'string' ? obj.code : 'notice',
        message: typeof obj.message === 'string' ? obj.message : '',
      };
    })
    .filter((w) => w.message.length > 0);
}

function normalizeRecommendations(raw: unknown): Recommendation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      if (typeof item === 'string') {
        return {
          id: `rec_${idx}`,
          priority: 'medium',
          text: item,
          entity_ids: [],
        };
      }
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' ? obj.id : `rec_${idx}`,
        priority: typeof obj.priority === 'string' ? obj.priority : 'medium',
        text: typeof obj.text === 'string' ? obj.text : '',
        entity_ids: Array.isArray(obj.entity_ids)
          ? obj.entity_ids.filter((x): x is string => typeof x === 'string')
          : [],
      };
    })
    .filter((r) => r.text.length > 0);
}

export function normalizeAnalyzeResponse(
  raw: unknown,
  sourceText: string,
): AnalyzeResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throwInvalidResponse(
      'Invalid response from backend: expected a JSON analysis object.',
    );
  }

  const obj = raw as Record<string, unknown>;
  const finalRisk = normalizeRiskLevel(obj.final_risk);
  if (!finalRisk) {
    throwInvalidResponse(
      'Invalid response from backend: missing or unrecognized final_risk classification.',
    );
  }

  if (!obj.models || typeof obj.models !== 'object' || Array.isArray(obj.models)) {
    throwInvalidResponse(
      'Invalid response from backend: missing models payload.',
    );
  }

  const modelsRaw = obj.models as Record<string, unknown>;
  const gptoss = normalizeModelResult(modelsRaw.gptoss_student, 'gptoss_student');
  const mistral = normalizeModelResult(modelsRaw.mistral_student, 'mistral_student');

  const expRaw = (
    obj.explanation && typeof obj.explanation === 'object' ? obj.explanation : {}
  ) as Record<string, unknown>;
  const expPoints = Array.isArray(expRaw.points)
    ? expRaw.points
        .filter((p): p is Record<string, unknown> =>
          Boolean(p && typeof p === 'object'),
        )
        .map((p) => ({
          kind: typeof p.kind === 'string' ? p.kind : 'note',
          text: typeof p.text === 'string' ? p.text : '',
        }))
        .filter((p) => p.text.length > 0)
    : [];

  const latRaw = (
    obj.latency_ms && typeof obj.latency_ms === 'object' ? obj.latency_ms : {}
  ) as Record<string, unknown>;
  const statsRaw = (
    obj.input_stats && typeof obj.input_stats === 'object' ? obj.input_stats : {}
  ) as Record<string, unknown>;
  const ctxRaw = (
    obj.context && typeof obj.context === 'object' ? obj.context : {}
  ) as Record<string, unknown>;

  const modelVersions: Record<string, string | null> = {};
  if (obj.model_versions && typeof obj.model_versions === 'object') {
    for (const [k, v] of Object.entries(
      obj.model_versions as Record<string, unknown>,
    )) {
      modelVersions[k] = typeof v === 'string' ? v : null;
    }
  }

  return {
    status: typeof obj.status === 'string' ? obj.status : 'ok',
    request_id: typeof obj.request_id === 'string' ? obj.request_id : '',
    final_risk: finalRisk,
    models: {
      gptoss_student: gptoss,
      mistral_student: mistral,
    },
    model_agreement: normalizeAgreement(obj.model_agreement, gptoss, mistral),
    entities: normalizeEntities(obj.entities, sourceText),
    factors: normalizeFactors(obj.factors),
    decision_source:
      typeof obj.decision_source === 'string' ? obj.decision_source : 'rules_only',
    triggered_rules: normalizeRules(obj.triggered_rules),
    explanation: {
      summary:
        typeof obj.explanation === 'string'
          ? obj.explanation
          : typeof expRaw.summary === 'string'
            ? expRaw.summary
            : '',
      model_note: typeof expRaw.model_note === 'string' ? expRaw.model_note : '',
      rule_note: typeof expRaw.rule_note === 'string' ? expRaw.rule_note : null,
      points: expPoints,
    },
    recommendations: normalizeRecommendations(obj.recommendations),
    redacted_text:
      typeof obj.redacted_text === 'string' ? obj.redacted_text : sourceText,
    review_required: Boolean(obj.review_required),
    review_reasons: Array.isArray(obj.review_reasons)
      ? obj.review_reasons.filter((x): x is string => typeof x === 'string')
      : [],
    warnings: normalizeWarnings(obj.warnings),
    model_versions: modelVersions,
    latency_ms: {
      total:
        typeof latRaw.total === 'number' && Number.isFinite(latRaw.total)
          ? latRaw.total
          : null,
      models:
        typeof latRaw.models === 'number' && Number.isFinite(latRaw.models)
          ? latRaw.models
          : null,
      pii:
        typeof latRaw.pii === 'number' && Number.isFinite(latRaw.pii)
          ? latRaw.pii
          : null,
      rules:
        typeof latRaw.rules === 'number' && Number.isFinite(latRaw.rules)
          ? latRaw.rules
          : null,
    },
    input_stats: {
      characters:
        typeof statsRaw.characters === 'number'
          ? statsRaw.characters
          : Array.from(sourceText).length,
      utf16_length:
        typeof statsRaw.utf16_length === 'number'
          ? statsRaw.utf16_length
          : sourceText.length,
      model_tokens:
        typeof statsRaw.model_tokens === 'number' ? statsRaw.model_tokens : null,
      chunks: typeof statsRaw.chunks === 'number' ? statsRaw.chunks : 0,
      tagged_markup_detected: Boolean(statsRaw.tagged_markup_detected),
      likely_english:
        typeof statsRaw.likely_english === 'boolean'
          ? statsRaw.likely_english
          : true,
    },
    context: {
      audience: (typeof ctxRaw.audience === 'string'
        ? ctxRaw.audience
        : 'unknown') as AnalyzeContext['audience'],
      text_type: (typeof ctxRaw.text_type === 'string'
        ? ctxRaw.text_type
        : 'general') as AnalyzeContext['text_type'],
      purpose: (typeof ctxRaw.purpose === 'string'
        ? ctxRaw.purpose
        : 'unknown') as AnalyzeContext['purpose'],
      data_origin: (typeof ctxRaw.data_origin === 'string'
        ? ctxRaw.data_origin
        : 'unknown') as AnalyzeContext['data_origin'],
      context_note:
        typeof ctxRaw.context_note === 'string' ? ctxRaw.context_note : null,
    },
    offset_encoding: 'utf-16',
    mock: Boolean(obj.mock),
    disclaimer:
      typeof obj.disclaimer === 'string'
        ? obj.disclaimer
        : 'TrustLens is an assessment aid, not legal advice. Redaction does not guarantee anonymity.',
  };
}

function parseErrorEnvelope(payload: unknown, statusCode: number): ApiErrorInfo {
  let message = `Backend returned HTTP ${statusCode}`;
  let code: string | null = null;
  let requestId: string | null = null;
  const details: ApiErrorDetail[] = [];

  if (payload && typeof payload === 'object') {
    const p = payload as Record<string, unknown>;
    const errBody =
      p.error && typeof p.error === 'object'
        ? (p.error as Record<string, unknown>)
        : p;

    if (typeof errBody.message === 'string') {
      message = errBody.message;
    } else if (typeof errBody.detail === 'string') {
      message = errBody.detail;
    }
    if (typeof errBody.code === 'string') code = errBody.code;
    if (typeof errBody.request_id === 'string') requestId = errBody.request_id;
    if (Array.isArray(errBody.details)) {
      for (const d of errBody.details) {
        if (d && typeof d === 'object') {
          const item = d as Record<string, unknown>;
          if (typeof item.message === 'string') {
            details.push({
              field: typeof item.field === 'string' ? item.field : null,
              message: item.message,
            });
          }
        }
      }
    }
  }

  return {
    message,
    statusCode,
    code,
    details,
    requestId,
    isTimeout: statusCode === 504 || code === 'timeout',
    isAborted: false,
    isNetworkError: false,
  };
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const { method = 'GET', body, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      window.clearTimeout(timer);
      throw new TrustLensApiError({
        message: 'Request was cancelled.',
        statusCode: null,
        code: 'aborted',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: true,
        isNetworkError: false,
      });
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const url = `${getApiBaseUrl()}${path}`;
    const response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.toLowerCase().includes('application/json');

    let payload: unknown = null;
    if (isJson) {
      try {
        payload = await response.json();
      } catch {
        if (response.ok) {
          throwInvalidResponse(
            `Backend returned malformed JSON from ${path}.`,
          );
        }
      }
    } else {
      await response.text().catch(() => null);
    }

    if (!response.ok) {
      throw new TrustLensApiError(parseErrorEnvelope(payload, response.status));
    }

    if (!isJson || payload === null || typeof payload !== 'object') {
      throwInvalidResponse(
        `Backend returned non-JSON or empty payload from ${path}.`,
      );
    }

    return payload as T;
  } catch (err) {
    if (err instanceof TrustLensApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut) {
        throw new TrustLensApiError({
          message: `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
          statusCode: 504,
          code: 'timeout',
          details: [],
          requestId: null,
          isTimeout: true,
          isAborted: false,
          isNetworkError: false,
        });
      }
      throw new TrustLensApiError({
        message: 'Request cancelled by user.',
        statusCode: null,
        code: 'aborted',
        details: [],
        requestId: null,
        isTimeout: false,
        isAborted: true,
        isNetworkError: false,
      });
    }
    throw new TrustLensApiError({
      message:
        'Unable to reach the TrustLens backend API. Verify that the backend service is running.',
      statusCode: null,
      code: 'network_error',
      details: [],
      requestId: null,
      isTimeout: false,
      isAborted: false,
      isNetworkError: true,
    });
  } finally {
    window.clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockHealth();
  }

  const raw = await requestJson<Record<string, unknown>>('/api/health', {
    method: 'GET',
    signal,
    timeoutMs: 35_000,
  });

  if (
    typeof raw.status !== 'string' ||
    !raw.models ||
    typeof raw.models !== 'object'
  ) {
    throwInvalidResponse(
      'Invalid /api/health response: missing status or models field.',
    );
  }

  return raw as unknown as HealthResponse;
}

export async function analyzeText(
  req: AnalyzeRequest,
  signal?: AbortSignal,
): Promise<AnalyzeResponse> {
  const payload: AnalyzeRequest = {
    text: req.text,
    ...sanitizeContext(req),
  };

  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockAnalyze(payload);
  }

  const raw = await requestJson<unknown>('/api/analyze', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 60_000,
  });

  return normalizeAnalyzeResponse(raw, payload.text);
}

export async function redactText(
  req: RedactRequest,
  signal?: AbortSignal,
): Promise<RedactResponse> {
  const payload: RedactRequest = {
    text: req.text,
    entity_ids: req.entity_ids,
    style: req.style,
    reassess: req.reassess,
    ...sanitizeContext(req),
  };

  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockRedact(payload);
  }

  const raw = await requestJson<Record<string, unknown>>('/api/redact', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 60_000,
  });

  if (typeof raw.redacted_text !== 'string') {
    throwInvalidResponse(
      'Invalid /api/redact response: missing redacted_text string.',
    );
  }

  return {
    request_id: typeof raw.request_id === 'string' ? raw.request_id : '',
    redacted_text: raw.redacted_text,
    applied: Array.isArray(raw.applied)
      ? (raw.applied as RedactResponse['applied'])
      : [],
    skipped_entity_ids: Array.isArray(raw.skipped_entity_ids)
      ? raw.skipped_entity_ids.filter((x): x is string => typeof x === 'string')
      : [],
    reassessment: raw.reassessment
      ? normalizeAnalyzeResponse(raw.reassessment, raw.redacted_text)
      : null,
    warnings: normalizeWarnings(raw.warnings),
    disclaimer:
      typeof raw.disclaimer === 'string'
        ? raw.disclaimer
        : 'Redaction reduces exposure but does not guarantee anonymity.',
    offset_encoding: 'utf-16',
  };
}

export async function compareTexts(
  req: CompareRequest,
  signal?: AbortSignal,
): Promise<CompareResponse> {
  const payload: CompareRequest = {
    original_text: req.original_text,
    edited_text: req.edited_text,
    ...sanitizeContext(req),
  };

  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockCompare(payload);
  }

  const raw = await requestJson<Record<string, unknown>>('/api/compare', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 60_000,
  });

  if (
    !raw.original ||
    typeof raw.original !== 'object' ||
    !raw.edited ||
    typeof raw.edited !== 'object'
  ) {
    throwInvalidResponse(
      'Invalid /api/compare response: missing original or edited analysis payload.',
    );
  }

  const original = normalizeAnalyzeResponse(raw.original, payload.original_text);
  const edited = normalizeAnalyzeResponse(raw.edited, payload.edited_text);
  const dRaw = (
    raw.delta && typeof raw.delta === 'object' ? raw.delta : {}
  ) as Record<string, unknown>;

  const rawChange = dRaw.change;
  const change: CompareResponse['delta']['change'] =
    rawChange === 'decreased' ||
    rawChange === 'unchanged' ||
    rawChange === 'increased'
      ? rawChange
      : 'unchanged';

  return {
    request_id: typeof raw.request_id === 'string' ? raw.request_id : '',
    original,
    edited,
    delta: {
      original_risk: normalizeRiskLevel(dRaw.original_risk) ?? original.final_risk,
      edited_risk: normalizeRiskLevel(dRaw.edited_risk) ?? edited.final_risk,
      change,
      original_entity_count:
        typeof dRaw.original_entity_count === 'number'
          ? dRaw.original_entity_count
          : original.entities.length,
      edited_entity_count:
        typeof dRaw.edited_entity_count === 'number'
          ? dRaw.edited_entity_count
          : edited.entities.length,
      remaining_high_sensitivity:
        typeof dRaw.remaining_high_sensitivity === 'number'
          ? dRaw.remaining_high_sensitivity
          : 0,
      same_model_versions:
        typeof dRaw.same_model_versions === 'boolean'
          ? dRaw.same_model_versions
          : true,
    },
    disclaimer:
      typeof raw.disclaimer === 'string'
        ? raw.disclaimer
        : 'Redaction reduces exposure but does not guarantee anonymity.',
  };
}

export async function fetchExamples(signal?: AbortSignal): Promise<DemoExample[]> {
  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockExamples();
  }

  const raw = await requestJson<Record<string, unknown>>('/api/examples', {
    method: 'GET',
    signal,
  });

  if (!Array.isArray(raw.examples)) {
    throwInvalidResponse('Invalid /api/examples response: missing examples array.');
  }

  return raw.examples as DemoExample[];
}

export async function fetchMetrics(signal?: AbortSignal): Promise<MetricsResponse> {
  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockMetrics();
  }

  const raw = await requestJson<Record<string, unknown>>('/api/metrics', {
    method: 'GET',
    signal,
  });

  if (!Array.isArray(raw.sections)) {
    throwInvalidResponse('Invalid /api/metrics response: missing sections array.');
  }

  const sections: MetricsSection[] = raw.sections
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s, idx) => ({
      ...s,
      id: typeof s.id === 'string' ? s.id : `section_${idx}`,
      title: typeof s.title === 'string' ? s.title : `Evaluation Section ${idx + 1}`,
      provenance:
        typeof s.provenance === 'string' ? s.provenance : 'incomplete',
    }));

  return {
    generated_at: typeof raw.generated_at === 'string' ? raw.generated_at : null,
    sections,
  };
}

export async function fetchMethodology(
  signal?: AbortSignal,
): Promise<MethodologyResponse> {
  if (IS_DEV_MOCK_MODE) {
    const mocks = await import('./devMocks');
    return mocks.getMockMethodology();
  }

  const raw = await requestJson<Record<string, unknown>>('/api/methodology', {
    method: 'GET',
    signal,
  });

  if (!Array.isArray(raw.pipeline)) {
    throwInvalidResponse(
      'Invalid /api/methodology response: missing pipeline array.',
    );
  }

  return {
    ...raw,
    pipeline: raw.pipeline.filter((x): x is Record<string, unknown> =>
      Boolean(x && typeof x === 'object'),
    ),
    labels:
      raw.labels && typeof raw.labels === 'object' && !Array.isArray(raw.labels)
        ? (raw.labels as Record<string, string>)
        : {},
    nist_factors: Array.isArray(raw.nist_factors)
      ? raw.nist_factors.filter((x): x is Record<string, unknown> =>
          Boolean(x && typeof x === 'object'),
        )
      : [],
    rules: Array.isArray(raw.rules)
      ? raw.rules.filter((x): x is Record<string, unknown> =>
          Boolean(x && typeof x === 'object'),
        )
      : [],
    decision_policy:
      raw.decision_policy &&
      typeof raw.decision_policy === 'object' &&
      !Array.isArray(raw.decision_policy)
        ? (raw.decision_policy as Record<string, unknown>)
        : {},
    limitations: Array.isArray(raw.limitations)
      ? raw.limitations.filter((x): x is string => typeof x === 'string')
      : [],
    privacy: Array.isArray(raw.privacy)
      ? raw.privacy.filter((x): x is string => typeof x === 'string')
      : [],
  };
}
