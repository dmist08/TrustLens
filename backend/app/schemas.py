"""Typed API schemas for TrustLens.

These Pydantic models are the single source of truth for the HTTP contract.
`shared/openapi.json` is generated from them (see backend/scripts/export_openapi.py).

Offsets: every `start`/`end` in a response is a UTF-16 code-unit offset with an
exclusive end, so that JavaScript `text.slice(start, end)` returns the span.
"""
from __future__ import annotations

from enum import Enum
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

API_VERSION = "1.0.0"

# Hard input limits (enforced server-side; mirrored in /api/health.limits)
MAX_TEXT_CHARS = 10_000
MAX_CONTEXT_NOTE_CHARS = 300
MAX_ENTITY_IDS = 500


# --------------------------------------------------------------------------- enums
class RiskLabel(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"


class Audience(str, Enum):
    private = "private"
    internal_team = "internal_team"
    organization = "organization"
    public = "public"
    unknown = "unknown"


class TextType(str, Enum):
    general = "general"
    email = "email"
    social = "social"
    medical = "medical"
    financial = "financial"
    other = "other"


class Purpose(str, Enum):
    review = "review"
    ai_processing = "ai_processing"
    publication = "publication"
    other = "other"
    unknown = "unknown"


class DataOrigin(str, Enum):
    synthetic = "synthetic"
    real = "real"
    unknown = "unknown"


class ModelStatus(str, Enum):
    available = "available"      # model loaded and produced a prediction
    unavailable = "unavailable"  # model not loaded (no prediction is fabricated)
    error = "error"              # model loaded but inference failed for this request


class AgreementStatus(str, Enum):
    agree = "agree"
    disagree = "disagree"
    single_model = "single_model"
    no_models = "no_models"


class EntityStatus(str, Enum):
    confirmed = "confirmed"   # value present and pattern/checksum/NER strongly supported
    uncertain = "uncertain"   # plausible candidate; needs human judgement
    masked = "masked"         # value already masked/redacted in the input (e.g. ***-**-1234, [REDACTED])
    reference = "reference"   # mentions a sensitive field without disclosing a value ("send me your SSN")


class Sensitivity(str, Enum):
    low = "low"
    moderate = "moderate"
    high = "high"


class FactorLevel(str, Enum):
    low = "low"
    moderate = "moderate"
    high = "high"
    unknown = "unknown"


class DecisionSource(str, Enum):
    models_agree = "models_agree"
    disagreement_policy = "disagreement_policy"
    single_model = "single_model"
    protective_rule = "protective_rule"
    rules_only = "rules_only"


class RedactionStyle(str, Enum):
    placeholder = "placeholder"  # [EMAIL_1]
    category = "category"        # [EMAIL]
    mask = "mask"                # ███████ (same UTF-16 length is NOT guaranteed)


# ------------------------------------------------------------------------ requests
class AssessmentContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    audience: Audience = Field(Audience.unknown, description="Who the text will be shared with.")
    text_type: TextType = Field(TextType.general, description="Kind of text.")
    purpose: Purpose = Field(Purpose.unknown, description="Why the text is being shared/processed.")
    data_origin: DataOrigin = Field(DataOrigin.unknown, description="Whether the data is synthetic or about real people.")
    context_note: Optional[str] = Field(
        None, max_length=MAX_CONTEXT_NOTE_CHARS,
        description="Optional short free-text note. Treated as untrusted data; used only for display and keyword cues.",
    )


class AnalyzeRequest(AssessmentContext):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS, description="Text to assess (untrusted).")


class RedactRequest(AssessmentContext):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    entity_ids: Optional[List[str]] = Field(
        None, max_length=MAX_ENTITY_IDS,
        description="Entity IDs from a previous /api/analyze of the SAME text. null = all redactable entities.",
    )
    style: RedactionStyle = RedactionStyle.placeholder
    reassess: bool = Field(False, description="If true, also return a full assessment of the redacted text.")


class CompareRequest(AssessmentContext):
    original_text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    edited_text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)


# ----------------------------------------------------------------------- responses
class ClassScores(BaseModel):
    LOW: float
    MEDIUM: float
    HIGH: float


class ModelResult(BaseModel):
    model_id: str = Field(..., description="gptoss_student | mistral_student")
    display_name: str
    teacher: str = Field(..., description="Teacher LLM whose labels trained this student.")
    status: ModelStatus
    label: Optional[RiskLabel] = Field(None, description="Predicted label; null when status != available.")
    scores: Optional[ClassScores] = Field(
        None, description="Softmax probabilities. UNCALIBRATED - not a trust/confidence percentage.")
    scores_calibrated: bool = False
    chunks_evaluated: int = 0
    chunk_aggregation: Optional[str] = None
    version: Optional[str] = None
    error: Optional[str] = None


class ModelAgreement(BaseModel):
    status: AgreementStatus
    labels: Dict[str, Optional[RiskLabel]]
    combined_label: Optional[RiskLabel] = Field(None, description="Model-only combined label before protective rules.")
    description: str


class Entity(BaseModel):
    id: str = Field(..., description="Stable ID; deterministic for the same text.")
    type: str = Field(..., description="Fine-grained type, e.g. EMAIL_ADDRESS, IN_PAN, PASSWORD.")
    category: str = Field(..., description="Group: identity | contact | location | government_id | financial | health | credential | digital_id | employment | education | demographic | other")
    label: str = Field(..., description="Human-readable type name.")
    start: int = Field(..., ge=0, description="UTF-16 start offset (inclusive).")
    end: int = Field(..., ge=0, description="UTF-16 end offset (exclusive).")
    source: str = Field(..., description="Detector: presidio | spacy_ner | pattern | checksum | tag_markup | context")
    detector_score: float = Field(..., ge=0, le=1, description="Detector heuristic score (not calibrated).")
    status: EntityStatus
    sensitivity: Sensitivity
    redactable: bool
    placeholder: str = Field(..., description="Placeholder used by default redaction, e.g. [EMAIL_1].")
    validation: Optional[str] = Field(None, description="e.g. luhn_valid, verhoeff_valid, context_keyword")


class Factor(BaseModel):
    id: Literal["identifiability", "quantity", "sensitivity", "context_of_use", "obligation", "access_location"]
    name: str
    level: FactorLevel
    evidence: List[str]
    rule_ids: List[str] = []


class TriggeredRule(BaseModel):
    id: str
    name: str
    effect: Literal["floor_high", "floor_medium", "raise_one", "review", "note"]
    description: str
    entity_ids: List[str] = []


class ExplanationPoint(BaseModel):
    kind: Literal["model", "disagreement", "entity", "context", "rule", "limitation"]
    text: str


class Explanation(BaseModel):
    summary: str
    model_note: str = Field(..., description="States that DistilBERT outputs are statistical and not rule-based reasoning.")
    rule_note: Optional[str] = Field(None, description="Why a protective rule adjusted the model result, if it did.")
    points: List[ExplanationPoint]


class Recommendation(BaseModel):
    id: str
    priority: Literal["high", "medium", "low"]
    text: str
    entity_ids: List[str] = []


class Warning_(BaseModel):
    code: str
    message: str


class LatencyBreakdown(BaseModel):
    total: float
    models: float
    pii: float
    rules: float


class InputStats(BaseModel):
    characters: int
    utf16_length: int
    model_tokens: Optional[int] = None
    chunks: int = 0
    tagged_markup_detected: bool = False
    likely_english: bool = True


class AnalyzeResponse(BaseModel):
    status: Literal["ok", "partial"] = Field(..., description="partial = at least one model unavailable/errored.")
    request_id: str
    final_risk: RiskLabel
    models: Dict[str, ModelResult] = Field(..., description="Keys: gptoss_student, mistral_student")
    model_agreement: ModelAgreement
    entities: List[Entity]
    factors: List[Factor]
    decision_source: DecisionSource
    triggered_rules: List[TriggeredRule]
    explanation: Explanation
    recommendations: List[Recommendation]
    redacted_text: str = Field(..., description="Default redaction of all redactable entities (placeholder style). Editable.")
    review_required: bool
    review_reasons: List[str] = []
    warnings: List[Warning_]
    model_versions: Dict[str, Optional[str]]
    latency_ms: LatencyBreakdown
    input_stats: InputStats
    context: AssessmentContext
    offset_encoding: Literal["utf-16"] = "utf-16"
    mock: bool = Field(False, description="True only in development mock mode. Never true in deployment.")
    disclaimer: str


class AppliedRedaction(BaseModel):
    entity_id: str
    type: str
    placeholder: str
    original_start: int
    original_end: int
    redacted_start: int
    redacted_end: int


class RedactResponse(BaseModel):
    request_id: str
    redacted_text: str
    applied: List[AppliedRedaction]
    skipped_entity_ids: List[str] = Field([], description="Non-redactable entities that were requested (e.g. references).")
    reassessment: Optional[AnalyzeResponse] = None
    warnings: List[Warning_] = []
    disclaimer: str
    offset_encoding: Literal["utf-16"] = "utf-16"


class RiskDelta(BaseModel):
    original_risk: RiskLabel
    edited_risk: RiskLabel
    change: Literal["decreased", "unchanged", "increased"]
    original_entity_count: int
    edited_entity_count: int
    remaining_high_sensitivity: int
    same_model_versions: bool


class CompareResponse(BaseModel):
    request_id: str
    original: AnalyzeResponse
    edited: AnalyzeResponse
    delta: RiskDelta
    disclaimer: str


class ModelHealth(BaseModel):
    status: Literal["loaded", "not_loaded", "error"]
    version: Optional[str] = None
    teacher: str
    device: Optional[str] = None
    detail: Optional[str] = None


class HealthResponse(BaseModel):
    status: Literal["ready", "partial", "unavailable"]
    models: Dict[str, ModelHealth]
    pii_detector: Dict[str, str]
    mock_mode: bool
    api_version: str
    limits: Dict[str, int]


class ErrorDetail(BaseModel):
    field: Optional[str] = None
    message: str


class ErrorBody(BaseModel):
    code: str = Field(..., description="validation_error | text_too_long | unknown_entity_ids | rate_limited | timeout | models_unavailable | not_found | internal_error")
    message: str
    details: List[ErrorDetail] = []
    request_id: Optional[str] = None


class ErrorResponse(BaseModel):
    error: ErrorBody


class DemoExample(BaseModel):
    id: str
    title: str
    text: str
    context: AssessmentContext
    description: str
    expected_behavior: str = Field(..., description="Test hypothesis, NOT a hard-coded result.")
    tags: List[str] = []


class ExamplesResponse(BaseModel):
    examples: List[DemoExample]
    note: str


class MetricsResponse(BaseModel):
    """Free-form but sectioned. Every block carries `provenance`:
    historical_paper | historical_recomputed | measured | synthetic_functional | incomplete."""
    model_config = ConfigDict(extra="allow")
    generated_at: Optional[str] = None
    sections: List[dict]


class MethodologyResponse(BaseModel):
    model_config = ConfigDict(extra="allow")
    pipeline: List[dict]
    labels: Dict[str, str]
    nist_factors: List[dict]
    rules: List[dict]
    decision_policy: dict
    limitations: List[str]
    privacy: List[str]
