# TrustLens API Contract (v1.0.0)

Implemented by `backend/app`; consumed by the SPA in `frontend/`.
Machine-readable source of truth: `shared/openapi.json` (generated from `backend/app/schemas.py`).
Example payloads: `shared/mock_responses.json`. Demo inputs: `shared/demo_examples.json`.

Any breaking change will bump the version here and be listed under **Changelog**.

## Conventions

- Base path: `/api`. Same origin as the SPA in deployment (no CORS needed). Local dev: backend on `http://127.0.0.1:8000`; Vite dev server should proxy `/api` to it.
- JSON only, UTF-8. All enums are lowercase strings except risk labels (`LOW` | `MEDIUM` | `HIGH`).
- **Offsets are UTF-16 code units, end-exclusive.** In JavaScript, `text.slice(entity.start, entity.end)` is the span. Do not convert. (Emoji count as 2 units.)
- The service is stateless: the application does not intentionally persist submitted text or results between requests. Hosting-provider retention is outside this guarantee and has not been verified independently. `/api/redact` re-detects entities on the text you send and validates the IDs.
- Entity IDs are deterministic for the same text (`ent_` + hash of type and offsets). If the text changes, IDs change: re-analyze before redacting edited text.
- Raw model `scores` are **uncalibrated softmax probabilities**. Do not display them as "confidence %" or "trust score". If shown, label them "model score (uncalibrated)".
- `mock: true` appears only when the server runs with `TRUSTLENS_MOCK=1` (development). Deployed builds have mock disabled; display a banner if `mock` is ever true.
- Limits: `text` (and `original_text`/`edited_text`) ≤ 10,000 characters; `context_note` ≤ 300 characters; an explicit `entity_ids` list ≤ 500 IDs (`entity_ids: null` redacts all redactable entities, however many). Text and note limits count **Unicode code points** (Python `len`), not UTF-16 units: an emoji counts 1 toward the limit but 2 in offsets. Offsets stay UTF-16 code units. Clients must not truncate `text` or `context_note`. Longer text returns `413 text_too_long` (never silently truncated). Rate limit: 30 requests/minute per client IP (429).

## Context fields (shared by analyze / redact / compare)

| field | type | default | values |
|---|---|---|---|
| `audience` | enum | `unknown` | `private`, `internal_team`, `organization`, `public`, `unknown` |
| `text_type` | enum | `general` | `general`, `email`, `social`, `medical`, `financial`, `other` |
| `purpose` | enum | `unknown` | `review`, `ai_processing`, `publication`, `other`, `unknown` |
| `data_origin` | enum | `unknown` | `synthetic`, `real`, `unknown` |
| `context_note` | string \| null | `null` | ≤ 300 code points, treated as untrusted data; never truncated |

Unknown fields are rejected (422).

## Endpoints

### `GET /api/health`
```json
{"status":"ready|partial|unavailable",
 "models":{"gptoss_student":{"status":"loaded|not_loaded|error","version":"...","teacher":"GPT-OSS-120B","device":"cpu","detail":null},
           "mistral_student":{...}},
 "pii_detector":{"status":"ready","engine":"presidio+spacy(en_core_web_md)+custom"},
 "mock_mode":false,"api_version":"1.0.0",
 "limits":{"max_text_chars":10000,"max_context_note_chars":300,"max_entity_ids":500,"rate_limit_per_minute":30}}
```
`ready` = both students loaded; `partial` = one loaded; `unavailable` = none loaded (analysis still runs rules-only, clearly flagged).

### `POST /api/analyze`
Request: `{ "text": "...", ...context fields }`

Response (`AnalyzeResponse`), key fields:

| field | meaning |
|---|---|
| `status` | `ok` or `partial` (a model unavailable/errored) |
| `final_risk` | `LOW`/`MEDIUM`/`HIGH` – final TrustLens assessment |
| `models.gptoss_student`, `models.mistral_student` | raw student outputs: `status`, `label` (null if unavailable), `scores` (uncalibrated), `chunks_evaluated`, `version` |
| `model_agreement` | `status` (`agree`/`disagree`/`single_model`/`no_models`), per-model labels, `combined_label` (model-only, before rules), `description` |
| `entities[]` | `id`, `type`, `category`, `label`, `start`, `end` (UTF-16), `source`, `detector_score`, `status` (`confirmed`/`uncertain`/`masked`/`reference`), `sensitivity`, `redactable`, `placeholder`, `validation` |
| `factors[]` | the six NIST SP 800-122 §3.2 factors: `id`, `name`, `level` (`low`/`moderate`/`high`/`unknown`), `evidence[]`, `rule_ids[]` |
| `decision_source` | `models_agree`, `disagreement_policy`, `single_model`, `protective_rule`, `rules_only` |
| `triggered_rules[]` | `id`, `name`, `effect` (`floor_high`, `floor_medium`, `raise_one`, `review`, `note`), `description`, `entity_ids[]` |
| `explanation` | `summary`, `model_note`, `rule_note`, `points[]` (`kind`, `text`). Deterministic templates grounded in detections, rules and model outputs. `rule_note` names as causes only the protective rules that actually raised the level, in firing order. Other applicable floors are named as "also applicable". `triggered_rules[]` always lists every applicable rule. |
| `recommendations[]` | `id`, `priority`, `text`, `entity_ids[]` |
| `redacted_text` | default placeholder redaction of all redactable entities (editable by the user) |
| `review_required`, `review_reasons[]` | human review flag and why |
| `warnings[]` | `code`, `message` (e.g. `tagged_markup`, `non_english`, `chunked_input`, `instruction_like_content`, `model_unavailable`, `model_disagreement`, `weak_evidence`, `low_not_guaranteed_safe`). Codes are an open set: clients must display unknown codes by `message`. |
| `model_versions` | version strings for both students, PII detector, rules |
| `latency_ms` | `total`, `models`, `pii`, `rules` |
| `input_stats` | `characters`, `utf16_length`, `model_tokens`, `chunks`, `tagged_markup_detected`, `likely_english` |
| `context` | echo of the context used |
| `disclaimer` | fixed text: assessment aid, not legal advice; redaction does not guarantee anonymity |

Entity `status` meanings: `confirmed` (value present, strongly supported), `uncertain` (plausible candidate – show differently), `masked` (already masked in input, e.g. `****4821`), `reference` (field mentioned without a value, e.g. "send your SSN"; not redactable).

### `POST /api/redact`
Request: `{ "text": "...", "entity_ids": ["ent_..."] | null, "style": "placeholder|category|mask", "reassess": false, ...context }`
- `entity_ids: null` → all redactable entities.
- IDs are validated against a fresh server-side detection on `text`; unknown IDs → `422 unknown_entity_ids` with the offending IDs in `details`.
- Overlapping selections are merged; repeated values get consistent numbered placeholders (`[EMAIL_1]` everywhere the same address appears).

Response: `{ request_id, redacted_text, applied[] {entity_id,type,placeholder,original_start,original_end,redacted_start,redacted_end}, skipped_entity_ids[], reassessment (AnalyzeResponse|null), warnings[], disclaimer }`

### `POST /api/compare`
Request: `{ "original_text": "...", "edited_text": "...", ...context }` (same context applied to both)
Response: `{ request_id, original: AnalyzeResponse, edited: AnalyzeResponse, delta: {original_risk, edited_risk, change: decreased|unchanged|increased, original_entity_count, edited_entity_count, remaining_high_sensitivity, same_model_versions} , disclaimer }`

### `GET /api/metrics`
`{ generated_at, sections: [ { id, title, provenance, ... } ] }`
`provenance` ∈ `historical_paper` (numbers quoted from the paper), `historical_recomputed` (recomputed from the repository's saved prediction CSVs), `measured` (new models trained in this project), `synthetic_functional` (functional tests on synthetic demo inputs), `incomplete`. The UI must show provenance next to each number.

Each metrics block (where present) has: `accuracy`, `macro_f1`, `weighted_f1`, `per_class {LOW|MEDIUM|HIGH: {precision, recall, f1, support}}`, `confusion_matrix {labels, matrix (rows=true, cols=pred)}`, `high_false_negatives`, `n`.

### `GET /api/examples`
`{ examples: DemoExample[], note }` – same content as `shared/demo_examples.json`. `expected_behavior` is a hypothesis, not a guaranteed output.

### `GET /api/methodology`
`{ pipeline[], labels{}, nist_factors[], rules[], decision_policy{}, limitations[], privacy[] }` – static description for the methodology page.

## Errors
All errors: `{ "error": { "code", "message", "details": [{"field","message"}], "request_id" } }`

| HTTP | code |
|---|---|
| 400 | `bad_request` |
| 404 | `not_found` (unknown `/api/*` path) |
| 405 | `method_not_allowed` (known path, unsupported method; `Allow` header lists the methods) |
| 413 | `text_too_long` |
| 422 | `validation_error`, `unknown_entity_ids` |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 503 | `models_unavailable` (only if `TRUSTLENS_REQUIRE_MODELS=1`) |
| 504 | `timeout` |

## Changelog
- 1.0.0 – initial contract.
- 1.0.0 (additive, no schema change) – new warning codes `model_disagreement`, `weak_evidence`, `low_not_guaranteed_safe`; every student disagreement now sets `review_required`.
- 1.0.0 (no schema change) – the `rule_note` causal attribution is corrected (only raising rules are named as causes); the limit units are documented (code points; offsets UTF-16); a wrong method on a known `/api/*` path returns `405 method_not_allowed` with `Allow` instead of `404`; early `413`/`429` responses carry the standard security headers and `X-Request-ID`.
