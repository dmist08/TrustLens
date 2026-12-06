export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type AudienceOption =
  | 'private'
  | 'internal_team'
  | 'organization'
  | 'public'
  | 'unknown';

export type TextCategoryOption =
  | 'general'
  | 'email'
  | 'social'
  | 'medical'
  | 'financial'
  | 'other';

export type PurposeOption =
  | 'review'
  | 'ai_processing'
  | 'publication'
  | 'other'
  | 'unknown';

export type DataOriginOption = 'synthetic' | 'real' | 'unknown';

export type RedactionStyle = 'placeholder' | 'category' | 'mask';

export interface AnalyzeContext {
  audience: AudienceOption;
  text_type: TextCategoryOption;
  purpose: PurposeOption;
  data_origin: DataOriginOption;
  context_note: string | null;
}

export interface AnalyzeRequest extends AnalyzeContext {
  text: string;
}

export interface ClassScores {
  LOW: number;
  MEDIUM: number;
  HIGH: number;
}

export interface ModelResult {
  model_id: string;
  display_name: string;
  teacher: string;
  status: 'available' | 'unavailable' | 'error';
  label: RiskLevel | null;
  scores: ClassScores | null;
  scores_calibrated: boolean;
  chunks_evaluated: number;
  chunk_aggregation: string | null;
  version: string | null;
  error: string | null;
}

export interface ModelAgreement {
  status: 'agree' | 'disagree' | 'single_model' | 'no_models';
  labels: Record<string, RiskLevel | null>;
  combined_label: RiskLevel | null;
  description: string;
}

export type EntityStatus = 'confirmed' | 'uncertain' | 'masked' | 'reference';
export type Sensitivity = 'low' | 'moderate' | 'high';

export interface DetectedEntity {
  id: string;
  type: string;
  category: string;
  label: string;
  start: number;
  end: number;
  source: string;
  detector_score: number;
  status: EntityStatus;
  sensitivity: Sensitivity;
  redactable: boolean;
  placeholder: string;
  validation: string | null;
  // Derived client-side strictly via text.slice(start, end) when offsets are valid
  extracted_text: string;
  masked_value: string;
}

export type FactorLevel = 'low' | 'moderate' | 'high' | 'unknown';

export interface NistFactorAssessment {
  id:
    | 'identifiability'
    | 'quantity'
    | 'sensitivity'
    | 'context_of_use'
    | 'obligation'
    | 'access_location'
    | string;
  name: string;
  level: FactorLevel | string;
  evidence: string[];
  rule_ids: string[];
}

export type DecisionSource =
  | 'models_agree'
  | 'disagreement_policy'
  | 'single_model'
  | 'protective_rule'
  | 'rules_only';

export interface TriggeredRule {
  id: string;
  name: string;
  effect: 'floor_high' | 'floor_medium' | 'raise_one' | 'review' | 'note' | string;
  description: string;
  entity_ids: string[];
}

export interface ExplanationPoint {
  kind: 'model' | 'disagreement' | 'entity' | 'context' | 'rule' | 'limitation' | string;
  text: string;
}

export interface Explanation {
  summary: string;
  model_note: string;
  rule_note: string | null;
  points: ExplanationPoint[];
}

export interface Recommendation {
  id: string;
  priority: 'high' | 'medium' | 'low' | string;
  text: string;
  entity_ids: string[];
}

export interface WarningItem {
  code: string;
  message: string;
}

export interface LatencyBreakdown {
  total: number | null;
  models: number | null;
  pii: number | null;
  rules: number | null;
}

export interface InputStats {
  characters: number;
  utf16_length: number;
  model_tokens: number | null;
  chunks: number;
  tagged_markup_detected: boolean;
  likely_english: boolean;
}

export interface AnalyzeResponse {
  status: 'ok' | 'partial' | string;
  request_id: string;
  final_risk: RiskLevel;
  models: {
    gptoss_student: ModelResult;
    mistral_student: ModelResult;
  };
  model_agreement: ModelAgreement;
  entities: DetectedEntity[];
  factors: NistFactorAssessment[];
  decision_source: DecisionSource | string;
  triggered_rules: TriggeredRule[];
  explanation: Explanation;
  recommendations: Recommendation[];
  redacted_text: string;
  review_required: boolean;
  review_reasons: string[];
  warnings: WarningItem[];
  model_versions: Record<string, string | null>;
  latency_ms: LatencyBreakdown;
  input_stats: InputStats;
  context: AnalyzeContext;
  offset_encoding: 'utf-16';
  mock: boolean;
  disclaimer: string;
}

export interface ModelHealth {
  status: 'loaded' | 'not_loaded' | 'error' | string;
  version: string | null;
  teacher: string;
  device: string | null;
  detail: string | null;
}

export interface HealthResponse {
  status: 'ready' | 'partial' | 'unavailable' | string;
  models: {
    gptoss_student: ModelHealth;
    mistral_student: ModelHealth;
  };
  pii_detector: {
    status: string;
    engine?: string;
  };
  mock_mode: boolean;
  api_version: string;
  limits: {
    max_text_chars: number;
    max_context_note_chars: number;
    max_entity_ids: number;
    rate_limit_per_minute: number;
  };
}

export interface RedactRequest extends AnalyzeContext {
  text: string;
  entity_ids: string[] | null;
  style: RedactionStyle;
  reassess: boolean;
}

export interface AppliedRedaction {
  entity_id: string;
  type: string;
  placeholder: string;
  original_start: number;
  original_end: number;
  redacted_start: number;
  redacted_end: number;
}

export interface RedactResponse {
  request_id: string;
  redacted_text: string;
  applied: AppliedRedaction[];
  skipped_entity_ids: string[];
  reassessment: AnalyzeResponse | null;
  warnings: WarningItem[];
  disclaimer: string;
  offset_encoding: 'utf-16';
}

export interface CompareRequest extends AnalyzeContext {
  original_text: string;
  edited_text: string;
}

export interface RiskDelta {
  original_risk: RiskLevel;
  edited_risk: RiskLevel;
  change: 'decreased' | 'unchanged' | 'increased';
  original_entity_count: number;
  edited_entity_count: number;
  remaining_high_sensitivity: number;
  same_model_versions: boolean;
}

export interface CompareResponse {
  request_id: string;
  original: AnalyzeResponse;
  edited: AnalyzeResponse;
  delta: RiskDelta;
  disclaimer: string;
}

export interface ClassMetrics {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  support: number | null;
}

export interface ConfusionMatrixData {
  labels: RiskLevel[];
  matrix: number[][];
}

export type MetricProvenance =
  | 'historical_paper'
  | 'historical_recomputed'
  | 'measured'
  | 'synthetic_functional'
  | 'incomplete';

export interface MetricBlock {
  name?: string;
  model_id?: string;
  split?: string;
  status?: string;
  provenance?: MetricProvenance;
  accuracy?: number | null;
  macro_f1?: number | null;
  weighted_f1?: number | null;
  high_false_negatives?: number | null;
  n?: number | null;
  per_class?: Partial<Record<RiskLevel, ClassMetrics>> | null;
  confusion_matrix?: ConfusionMatrixData | null;
  notes?: string | null;
}

export interface MetricsSection {
  id: string;
  title: string;
  provenance: MetricProvenance | string;
  description?: string;
  status?: string;
  notes?: string;
  // Flexible section payloads returned by backend/app/schemas.py
  datasets?: Array<{
    name?: string;
    dataset?: string;
    total_samples?: number;
    n?: number;
    gptoss?: Partial<Record<RiskLevel | 'UNKNOWN', number>> | null;
    mistral?: Partial<Record<RiskLevel | 'UNKNOWN', number>> | null;
    human?: Partial<Record<RiskLevel, number>> | null;
    notes?: string;
  }>;
  distribution?: Partial<Record<RiskLevel, number>> | null;
  total_items?: number | null;
  mapping_rule?: string | null;
  models?: MetricBlock[];
  metrics?: MetricBlock;
  disagreement?: {
    total?: number | null;
    agreement_rate?: number | null;
    disagreement_rate?: number | null;
    matrix?: number[][] | null;
    labels?: RiskLevel[];
    notes?: string;
  };
  limitations?: string[];
  [key: string]: unknown;
}

export interface MetricsResponse {
  generated_at: string | null;
  sections: MetricsSection[];
}

export interface DemoExample {
  id: string;
  title: string;
  text: string;
  context: AnalyzeContext;
  description: string;
  expected_behavior: string;
  tags: string[];
}

export interface MethodologyResponse {
  project_title?: string;
  students?: Array<{ name: string; student_id: string }>;
  problem_statement?: string;
  base_paper?: {
    title?: string;
    authors?: string;
    year?: string;
    summary?: string;
    citation?: string;
  };
  trustlens_additions?: string[];
  datasets?: Array<{ name: string; role?: string; size?: string; details?: string }>;
  pipeline: Array<Record<string, unknown>>;
  labels: Record<string, string>;
  nist_factors: Array<Record<string, unknown>>;
  rules: Array<Record<string, unknown>>;
  decision_policy: Record<string, unknown>;
  limitations: string[];
  privacy: string[];
  references?: Array<{ label: string; detail: string; url?: string }>;
  [key: string]: unknown;
}

export interface ApiErrorDetail {
  field: string | null;
  message: string;
}

export interface ApiErrorInfo {
  message: string;
  statusCode: number | null;
  code: string | null;
  details: ApiErrorDetail[];
  requestId: string | null;
  isTimeout: boolean;
  isAborted: boolean;
  isNetworkError: boolean;
}
