import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBooks,
  IconChevronDown,
  IconChevronRight,
  IconEraser,
  IconInfoCircle,
  IconPlayerStop,
  IconRefresh,
  IconShieldCheck,
} from '@tabler/icons-react';
import { ExampleLibraryModal } from '../components/ExampleLibraryModal';
import { HighlightedText } from '../components/HighlightedText';
import { ModelPredictionCard } from '../components/ModelPredictionCard';
import { RiskBadge } from '../components/RiskBadge';
import { groupExamplesByCategory } from '../data/demoExamples';
import { useTrustLens } from '../state/useTrustLens';
import type {
  AudienceOption,
  DataOriginOption,
  PurposeOption,
  TextCategoryOption,
} from '../types/api';
import {
  AUDIENCE_LABELS,
  DATA_ORIGIN_LABELS,
  formatDecisionSource,
  formatLatencyBreakdown,
  formatLatencyMs,
  getRiskMeta,
  PURPOSE_LABELS,
  TEXT_CATEGORY_LABELS,
} from '../utils/formatting';

export const AnalyzerPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    healthLoading,
    healthWarmingSlow,
    maxTextChars,
    maxContextNoteChars,
    inputText,
    setInputText,
    context,
    setContext,
    activeExample,
    loadExample,
    analysis,
    analyzedTextSnapshot,
    analyzing,
    analyzeWarmingSlow,
    analyzeError,
    runAnalysis,
    cancelAnalysis,
    clearWorkspace,
    examples,
    examplesSource,
  } = useTrustLens();

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);

  const groupedExamples = useMemo(
    () => groupExamplesByCategory(examples),
    [examples],
  );

  const charCount = inputText.length;
  const overLimit = charCount > maxTextChars;
  const nearLimit = charCount >= Math.floor(maxTextChars * 0.85);
  const textEditedSinceAnalysis =
    Boolean(analysis) && inputText !== analyzedTextSnapshot;

  const hasCustomContext =
    context.audience !== 'unknown' ||
    context.text_type !== 'general' ||
    context.purpose !== 'unknown' ||
    context.data_origin !== 'unknown' ||
    Boolean(context.context_note && context.context_note.trim().length > 0);

  const contextSummaryText = hasCustomContext
    ? [
        context.audience !== 'unknown'
          ? AUDIENCE_LABELS[context.audience]
          : null,
        context.text_type !== 'general'
          ? TEXT_CATEGORY_LABELS[context.text_type]
          : null,
        context.purpose !== 'unknown' ? PURPOSE_LABELS[context.purpose] : null,
        context.context_note ? 'Note set' : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'Custom'
    : 'Default (Unspecified)';

  const riskMeta = getRiskMeta(analysis?.final_risk);
  const riskBannerClass =
    analysis?.final_risk === 'HIGH'
      ? 'tl-risk-banner-high'
      : analysis?.final_risk === 'MEDIUM'
        ? 'tl-risk-banner-medium'
        : analysis?.final_risk === 'LOW'
          ? 'tl-risk-banner-low'
          : 'tl-risk-banner-unavailable';

  const handleQuickExampleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    if (!id) return;
    const found = examples.find((ex) => ex.id === id);
    if (found) loadExample(found);
  };

  const handleClear = () => {
    clearWorkspace();
    setContextOpen(false);
    setTechDetailsOpen(false);
  };

  const modelsDisagree = analysis?.model_agreement.status === 'disagree';
  const incompleteAnalysis =
    Boolean(analysis) &&
    (analysis!.status !== 'ok' ||
      analysis!.model_agreement.status === 'single_model' ||
      analysis!.model_agreement.status === 'no_models');

  return (
    <div>
      <div className="row g-3 align-items-start">
        {/* Left Column: Simple Input Workflow */}
        <div className="col-lg-5">
          <div className="card">
            <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
              <h2 className="card-title fs-4 fw-semibold mb-0">Input Text</h2>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={() => setLibraryOpen(true)}
                data-testid="open-example-library"
              >
                <IconBooks size={15} aria-hidden="true" />
                Sample Library ({examples.length})
              </button>
            </div>

            <div className="card-body">
              <div className="mb-3">
                <label
                  htmlFor="quick-example-select"
                  className="form-label small fw-semibold mb-1"
                >
                  Load a synthetic example
                </label>
                <select
                  id="quick-example-select"
                  className="form-select"
                  value={activeExample?.id ?? ''}
                  onChange={handleQuickExampleChange}
                  data-testid="quick-example-select"
                >
                  <option value="">
                    -- Choose a sample paragraph ({examples.length}) --
                  </option>
                  {groupedExamples.map((group) => (
                    <optgroup key={group.category} label={group.category}>
                      {group.items.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {activeExample && (
                  <div className="form-hint mt-1">
                    {activeExample.description}
                  </div>
                )}
              </div>

              <div className="mb-3">
                <div className="d-flex justify-content-between align-items-baseline mb-1">
                  <label
                    htmlFor="analyzer-text-input"
                    className="form-label fw-semibold mb-0"
                  >
                    Text to evaluate
                  </label>
                  <span
                    className={`small font-monospace ${
                      overLimit
                        ? 'text-red fw-bold'
                        : nearLimit
                          ? 'tl-text-amber fw-semibold'
                          : 'text-secondary'
                    }`}
                    data-testid="char-counter"
                  >
                    {charCount.toLocaleString()} / {maxTextChars.toLocaleString()}{' '}
                    characters
                  </span>
                </div>
                <textarea
                  id="analyzer-text-input"
                  className={`form-control font-monospace ${overLimit ? 'is-invalid' : ''}`}
                  rows={8}
                  placeholder="Paste or type an email, clinical note, support message, or snippet to check privacy risk..."
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  data-testid="analyzer-textarea"
                />
                {overLimit && (
                  <div className="invalid-feedback d-block">
                    Input exceeds the {maxTextChars.toLocaleString()}-character
                    limit. Shorten the text before analyzing.
                  </div>
                )}
              </div>

              {/* Expandable Optional Sharing Context (collapsed by default) */}
              <div className="mb-3 border rounded bg-light">
                <button
                  type="button"
                  className="btn btn-link w-100 px-3 py-2 text-decoration-none d-flex justify-content-between align-items-center text-body"
                  aria-expanded={contextOpen}
                  aria-controls="optional-context-panel"
                  onClick={() => setContextOpen((o) => !o)}
                  data-testid="toggle-advanced-context"
                >
                  <span className="small fw-semibold d-flex align-items-center gap-1">
                    {contextOpen ? (
                      <IconChevronDown size={15} />
                    ) : (
                      <IconChevronRight size={15} />
                    )}
                    Optional Context
                  </span>
                  <span className="small text-secondary text-truncate ms-2">
                    {contextSummaryText}
                  </span>
                </button>

                {contextOpen && (
                  <div
                    id="optional-context-panel"
                    className="px-3 pb-3 pt-2 border-top bg-white rounded-bottom"
                  >
                    <div className="row g-2 mb-2">
                      <div className="col-sm-6">
                        <label
                          htmlFor="context-audience"
                          className="form-label small fw-semibold mb-1"
                        >
                          Audience
                        </label>
                        <select
                          id="context-audience"
                          className="form-select form-select-sm"
                          value={context.audience}
                          onChange={(e) =>
                            setContext((prev) => ({
                              ...prev,
                              audience: e.target.value as AudienceOption,
                            }))
                          }
                          data-testid="select-audience"
                        >
                          {Object.entries(AUDIENCE_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-sm-6">
                        <label
                          htmlFor="context-text-type"
                          className="form-label small fw-semibold mb-1"
                        >
                          Text Category
                        </label>
                        <select
                          id="context-text-type"
                          className="form-select form-select-sm"
                          value={context.text_type}
                          onChange={(e) =>
                            setContext((prev) => ({
                              ...prev,
                              text_type: e.target.value as TextCategoryOption,
                            }))
                          }
                          data-testid="select-text-type"
                        >
                          {Object.entries(TEXT_CATEGORY_LABELS).map(
                            ([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ),
                          )}
                        </select>
                      </div>

                      <div className="col-sm-6">
                        <label
                          htmlFor="context-purpose"
                          className="form-label small fw-semibold mb-1"
                        >
                          Purpose
                        </label>
                        <select
                          id="context-purpose"
                          className="form-select form-select-sm"
                          value={context.purpose}
                          onChange={(e) =>
                            setContext((prev) => ({
                              ...prev,
                              purpose: e.target.value as PurposeOption,
                            }))
                          }
                          data-testid="select-purpose"
                        >
                          {Object.entries(PURPOSE_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-sm-6">
                        <label
                          htmlFor="context-origin"
                          className="form-label small fw-semibold mb-1"
                        >
                          Data Origin
                        </label>
                        <select
                          id="context-origin"
                          className="form-select form-select-sm"
                          value={context.data_origin}
                          onChange={(e) =>
                            setContext((prev) => ({
                              ...prev,
                              data_origin: e.target.value as DataOriginOption,
                            }))
                          }
                          data-testid="select-data-origin"
                        >
                          {Object.entries(DATA_ORIGIN_LABELS).map(
                            ([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ),
                          )}
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="d-flex justify-content-between align-items-baseline mb-1">
                        <label
                          htmlFor="context-note"
                          className="form-label small fw-semibold mb-0"
                        >
                          Context Note
                        </label>
                        <span className="small text-secondary font-monospace">
                          {(context.context_note ?? '').length} /{' '}
                          {maxContextNoteChars}
                        </span>
                      </div>
                      <input
                        id="context-note"
                        type="text"
                        className="form-control form-control-sm"
                        maxLength={maxContextNoteChars}
                        placeholder="e.g., Text from published directory or draft prompt"
                        value={context.context_note ?? ''}
                        onChange={(e) =>
                          setContext((prev) => ({
                            ...prev,
                            context_note: e.target.value || null,
                          }))
                        }
                        data-testid="input-context-note"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="d-flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary flex-grow-1 d-inline-flex align-items-center justify-content-center gap-2"
                  onClick={() => void runAnalysis()}
                  disabled={analyzing || inputText.trim().length === 0 || overLimit}
                  data-testid="analyze-button"
                >
                  {analyzing ? (
                    <>
                      <span
                        className="spinner-border spinner-border-sm"
                        role="status"
                        aria-hidden="true"
                      />
                      <span>
                        {analyzeWarmingSlow
                          ? 'Starting & Analyzing...'
                          : 'Analyzing...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <IconShieldCheck size={18} aria-hidden="true" />
                      <span>Analyze Privacy Risk</span>
                    </>
                  )}
                </button>

                {analyzing && (
                  <button
                    type="button"
                    className="btn btn-outline-danger d-inline-flex align-items-center gap-1"
                    onClick={cancelAnalysis}
                    data-testid="cancel-analysis-button"
                  >
                    <IconPlayerStop size={16} aria-hidden="true" />
                    Cancel
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={handleClear}
                  data-testid="clear-workspace-button"
                >
                  <IconEraser size={16} aria-hidden="true" />
                  Clear
                </button>
              </div>

              <div className="mt-3 pt-2 border-top d-flex align-items-start gap-2 small text-secondary">
                <IconInfoCircle
                  size={16}
                  className="flex-shrink-0 mt-1 text-primary"
                  aria-hidden="true"
                />
                <span>
                  Text and results stay in browser memory for your current session
                  only and are cleared when you reload or click Clear.
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Focused Output Flow */}
        <div className="col-lg-7">
          {analyzeError && (
            <div
              className="alert alert-danger mb-3"
              role="alert"
              data-testid="analyze-error-alert"
            >
              <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
                <div>
                  <h3 className="alert-title fs-4 mb-1">
                    Privacy Analysis Unavailable
                  </h3>
                  <div className="small">{analyzeError.message}</div>
                  {analyzeError.details.length > 0 && (
                    <ul className="small mb-0 mt-1 ps-3">
                      {analyzeError.details.map((d, i) => (
                        <li key={i}>
                          {d.field ? `${d.field}: ` : ''}
                          {d.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                  onClick={() => void runAnalysis()}
                >
                  <IconRefresh size={14} />
                  Retry
                </button>
              </div>
            </div>
          )}

          {textEditedSinceAnalysis && (
            <div
              className="alert alert-info mb-3 py-2 px-3 small d-flex justify-content-between align-items-center gap-2"
              role="status"
            >
              <span>
                Input text changed since this assessment. Re-analyze to update
                risk results and detected spans.
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void runAnalysis()}
                disabled={analyzing || !inputText.trim() || overLimit}
              >
                Re-analyze
              </button>
            </div>
          )}

          {!analysis && !analyzing && (
            <div className="card" data-testid="analyzer-empty-state">
              <div className="card-body py-5 text-center">
                <IconShieldCheck
                  size={34}
                  stroke={1.5}
                  className="text-primary mb-2"
                  aria-hidden="true"
                />
                <h2 className="fs-3 fw-semibold mb-1">
                  Enter Text to Check Privacy Risk
                </h2>
                <p
                  className="text-secondary small mx-auto mb-0"
                  style={{ maxWidth: '30rem' }}
                >
                  Paste your text or pick a sample paragraph on the left, then
                  click <strong>Analyze Privacy Risk</strong>. You can highlight
                  sensitive items, review recommendations, and selectively redact
                  before sharing.
                </p>
                {healthLoading && healthWarmingSlow && (
                  <div className="small text-secondary mt-3">
                    Initializing backend service and loading DistilBERT models...
                  </div>
                )}
              </div>
            </div>
          )}

          {analyzing && !analysis && (
            <div className="card" data-testid="analyzer-loading-state">
              <div className="card-body py-5 text-center">
                <div
                  className="spinner-border text-primary mb-3"
                  role="status"
                  aria-label="Analyzing text"
                />
                <div className="fw-semibold">
                  {analyzeWarmingSlow
                    ? 'Starting assessment service & loading models...'
                    : 'Analyzing privacy risk and detecting sensitive text...'}
                </div>
                <div className="text-secondary small mt-1">
                  {analyzeWarmingSlow
                    ? 'Startup after idle typically finishes within ~25 seconds.'
                    : 'Evaluating text via TrustLens.'}
                </div>
              </div>
            </div>
          )}

          {analysis && (
            <div
              className="d-flex flex-column gap-3"
              data-testid="analysis-results"
            >
              {analysis.mock && (
                <div
                  className="alert alert-warning mb-0 py-2 px-3 small"
                  role="status"
                  data-testid="mock-response-banner"
                >
                  <strong>Mock response active:</strong> Results shown are
                  development placeholders, not trained DistilBERT predictions.
                </div>
              )}

              {/* 1. Primary Verdict, Concise Explanation & Redact Action */}
              <div className={`card ${riskBannerClass}`}>
                <div className="card-body">
                  <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
                    <div>
                      <div className="text-uppercase text-secondary fw-semibold small mb-1">
                        Overall Privacy Risk
                      </div>
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        <RiskBadge risk={analysis.final_risk} size="lg" />
                        <span className="badge bg-white text-body border">
                          {formatDecisionSource(analysis.decision_source)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary d-inline-flex align-items-center gap-1"
                      onClick={() => navigate('/redact')}
                      data-testid="go-to-redact-button"
                    >
                      <span>Redact &amp; Compare</span>
                      <IconArrowRight size={16} aria-hidden="true" />
                    </button>
                  </div>

                  <p className="mt-3 mb-2 text-body fw-medium">
                    {analysis.explanation.summary || riskMeta.description}
                  </p>

                  {analysis.explanation.rule_note && (
                    <div className="small text-body mb-2">
                      <strong>Safety guardrail:</strong>{' '}
                      {analysis.explanation.rule_note}
                    </div>
                  )}

                  {analysis.explanation.points.length > 0 && (
                    <ul className="small text-body mb-0 ps-3">
                      {analysis.explanation.points.map((pt, i) => (
                        <li key={i}>{pt.text}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* 2. Critical Warnings Always Visible (Disagreement, Incomplete, Review Required, Input Warnings) */}
              {incompleteAnalysis && (
                <div
                  className="alert alert-danger mb-0 d-flex align-items-start gap-2"
                  role="alert"
                  data-testid="incomplete-analysis-banner"
                >
                  <IconAlertTriangle
                    size={18}
                    className="flex-shrink-0 mt-1"
                    aria-hidden="true"
                  />
                  <div className="small">
                    <strong>Incomplete Model Analysis:</strong> One or both
                    DistilBERT classifiers were unavailable for this request.
                    See Technical Details for model availability status.
                  </div>
                </div>
              )}

              {modelsDisagree && (
                <div
                  className="alert alert-warning mb-0 d-flex align-items-start gap-2"
                  role="alert"
                  data-testid="model-disagreement-banner"
                >
                  <IconAlertTriangle
                    size={18}
                    className="flex-shrink-0 mt-1"
                    aria-hidden="true"
                  />
                  <div className="small">
                    <div className="fw-semibold d-flex align-items-center gap-2 flex-wrap">
                      <span>Models Disagree on Risk Level</span>
                      <span
                        className="badge tl-badge-medium-lt"
                        data-testid="model-agreement-badge"
                      >
                        Models Disagree
                      </span>
                    </div>
                    <div className="mt-1">
                      {analysis.model_agreement.description ||
                        `GPT-OSS student predicted ${analysis.models.gptoss_student.label ?? 'unavailable'} while Mistral student predicted ${analysis.models.mistral_student.label ?? 'unavailable'}.`}
                    </div>
                  </div>
                </div>
              )}

              {analysis.review_required && (
                <div
                  className="alert alert-warning mb-0 d-flex align-items-start gap-2"
                  role="alert"
                  data-testid="review-required-banner"
                >
                  <IconAlertTriangle
                    size={18}
                    className="flex-shrink-0 mt-1"
                    aria-hidden="true"
                  />
                  <div>
                    <div className="fw-semibold small">Manual Review Required</div>
                    {analysis.review_reasons.length > 0 ? (
                      <ul className="small mb-0 ps-3 mt-1">
                        {analysis.review_reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="small">
                        This assessment requires manual human review before sharing.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {analysis.warnings.length > 0 && (
                <div
                  className="alert alert-secondary mb-0 py-2 px-3 small"
                  role="status"
                  data-testid="backend-warnings-box"
                >
                  <div className="fw-semibold mb-1">Important Notices</div>
                  <ul className="mb-0 ps-3">
                    {analysis.warnings.map((w, i) => (
                      <li key={i}>{w.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 3. Highlighted Sensitive Spans */}
              <div className="card">
                <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <h2 className="card-title fs-4 fw-semibold mb-0">
                    Highlighted Sensitive Text
                  </h2>
                  <span className="badge bg-blue-lt text-blue">
                    {analysis.entities.length} item
                    {analysis.entities.length === 1 ? '' : 's'} detected
                  </span>
                </div>
                <div className="card-body">
                  <HighlightedText
                    text={analyzedTextSnapshot}
                    entities={analysis.entities}
                  />
                </div>
              </div>

              {/* 4. Practical Recommendations */}
              {analysis.recommendations.length > 0 && (
                <div className="card" data-testid="recommendations-card">
                  <div className="card-header">
                    <h2 className="card-title fs-4 fw-semibold mb-0">
                      Recommended Actions
                    </h2>
                  </div>
                  <div className="card-body">
                    <ul className="mb-0 ps-3 small text-body">
                      {analysis.recommendations.map((rec) => (
                        <li key={rec.id} className="mb-1">
                          {rec.text}
                        </li>
                      ))}
                    </ul>
                    {analysis.disclaimer && (
                      <div className="mt-2 pt-2 border-top small text-secondary">
                        {analysis.disclaimer}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 5. Collapsed-by-Default Expandable Technical Details */}
              <div className="card">
                <div className="card-header py-2">
                  <button
                    type="button"
                    className="btn btn-link p-0 text-decoration-none w-100 d-flex justify-content-between align-items-center text-body"
                    aria-expanded={techDetailsOpen}
                    aria-controls="technical-details-body"
                    onClick={() => setTechDetailsOpen((o) => !o)}
                    data-testid="toggle-tech-details"
                  >
                    <span className="fw-semibold small text-start">
                      Technical Details (Model predictions, raw scores, NIST SP
                      800-122 factors, rule IDs &amp; latency)
                    </span>
                    {techDetailsOpen ? (
                      <IconChevronDown size={16} className="flex-shrink-0 ms-2" />
                    ) : (
                      <IconChevronRight size={16} className="flex-shrink-0 ms-2" />
                    )}
                  </button>
                </div>

                {techDetailsOpen && (
                  <div
                    id="technical-details-body"
                    className="card-body d-flex flex-column gap-3 small"
                  >
                    {/* Individual DistilBERT Student Models & Uncalibrated Scores */}
                    <div>
                      <div className="d-flex justify-content-between align-items-center gap-2 mb-2 flex-wrap">
                        <div className="fw-semibold text-body">
                          Individual DistilBERT Student Predictions
                        </div>
                        <span
                          className={`badge ${
                            analysis.model_agreement.status === 'agree'
                              ? 'tl-badge-low-lt'
                              : analysis.model_agreement.status === 'disagree'
                                ? 'tl-badge-medium-lt'
                                : 'bg-secondary-lt text-secondary border'
                          }`}
                          data-testid={
                            modelsDisagree
                              ? 'tech-model-agreement-badge'
                              : 'model-agreement-badge'
                          }
                        >
                          {analysis.model_agreement.status === 'agree'
                            ? 'Models Agree'
                            : analysis.model_agreement.status === 'disagree'
                              ? 'Models Disagree'
                              : analysis.model_agreement.status === 'single_model'
                                ? 'Single Model Only'
                                : 'No Models Available'}
                        </span>
                      </div>

                      <div className="row g-3">
                        <div className="col-md-6">
                          <ModelPredictionCard
                            title={analysis.models.gptoss_student.display_name}
                            teacherNote={`Teacher: ${analysis.models.gptoss_student.teacher}`}
                            prediction={analysis.models.gptoss_student}
                            testId="model-card-gptoss"
                          />
                        </div>
                        <div className="col-md-6">
                          <ModelPredictionCard
                            title={analysis.models.mistral_student.display_name}
                            teacherNote={`Teacher: ${analysis.models.mistral_student.teacher}`}
                            prediction={analysis.models.mistral_student}
                            testId="model-card-mistral"
                          />
                        </div>
                      </div>

                      {(analysis.explanation.model_note ||
                        analysis.model_agreement.description) && (
                        <div className="text-secondary mt-2">
                          {analysis.model_agreement.description}{' '}
                          {analysis.explanation.model_note}
                        </div>
                      )}
                    </div>

                    {/* Triggered Rules */}
                    {analysis.triggered_rules.length > 0 && (
                      <div data-testid="triggered-rules-section">
                        <div className="fw-semibold text-body mb-2">
                          Triggered Protective Rules (
                          {analysis.triggered_rules.length})
                        </div>
                        <div className="d-flex flex-column gap-2">
                          {analysis.triggered_rules.map((rule) => (
                            <div
                              key={rule.id}
                              className="border rounded p-2 bg-light"
                            >
                              <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                                <span className="fw-semibold text-body">
                                  <code>{rule.id}</code> · {rule.name}
                                </span>
                                <span className="badge bg-azure-lt text-azure border font-monospace">
                                  {rule.effect}
                                </span>
                              </div>
                              {rule.description && (
                                <div className="text-secondary mt-1">
                                  {rule.description}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* NIST SP 800-122 Factors */}
                    {analysis.factors.length > 0 && (
                      <div>
                        <div className="fw-semibold text-body mb-2">
                          NIST SP 800-122 §3.2 Factor Breakdown
                        </div>
                        <div className="table-responsive border rounded">
                          <table
                            className="table table-sm table-vcenter card-table mb-0"
                            data-testid="nist-factors-table"
                          >
                            <thead>
                              <tr>
                                <th>Factor</th>
                                <th>Level</th>
                                <th>Evidence</th>
                              </tr>
                            </thead>
                            <tbody>
                              {analysis.factors.map((f) => {
                                const lvl = f.level.toUpperCase();
                                const lvlBadge =
                                  lvl === 'HIGH'
                                    ? 'tl-badge-high-lt'
                                    : lvl === 'MODERATE' || lvl === 'MEDIUM'
                                      ? 'tl-badge-medium-lt'
                                      : lvl === 'LOW'
                                        ? 'tl-badge-low-lt'
                                        : 'bg-secondary-lt text-secondary border';
                                return (
                                  <tr key={f.id}>
                                    <td className="fw-semibold text-nowrap">
                                      {f.name}
                                    </td>
                                    <td>
                                      <span className={`badge ${lvlBadge}`}>
                                        {lvl}
                                      </span>
                                    </td>
                                    <td>
                                      {f.evidence.length > 0 ? (
                                        <ul className="mb-0 ps-3">
                                          {f.evidence.map((ev, i) => (
                                            <li key={i}>{ev}</li>
                                          ))}
                                        </ul>
                                      ) : (
                                        <span className="text-secondary">—</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Request, Latency & Model Versions */}
                    <dl className="row mb-0 gy-2 pt-2 border-top">
                      <dt className="col-sm-4 text-secondary">Latency</dt>
                      <dd
                        className="col-sm-8 mb-0 font-monospace"
                        data-testid="analysis-latency"
                      >
                        {formatLatencyMs(analysis.latency_ms.total)} ·{' '}
                        {formatLatencyBreakdown(analysis.latency_ms)}
                      </dd>

                      <dt className="col-sm-4 text-secondary">Input Stats</dt>
                      <dd className="col-sm-8 mb-0 font-monospace">
                        {analysis.input_stats.characters} chars ·{' '}
                        {analysis.input_stats.utf16_length} UTF-16 units ·{' '}
                        {analysis.input_stats.model_tokens ?? '—'} tokens ·{' '}
                        {analysis.input_stats.chunks} chunk(s)
                      </dd>

                      <dt className="col-sm-4 text-secondary">Model &amp; Policy Versions</dt>
                      <dd className="col-sm-8 mb-0 font-monospace">
                        {Object.entries(analysis.model_versions)
                          .map(([k, v]) => `${k}=${v ?? 'unavailable'}`)
                          .join(' | ') || '—'}
                      </dd>

                      <dt className="col-sm-4 text-secondary">Request ID &amp; Status</dt>
                      <dd className="col-sm-8 mb-0 font-monospace">
                        {analysis.request_id || '—'} ({analysis.status})
                      </dd>
                    </dl>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <ExampleLibraryModal
        open={libraryOpen}
        examples={examples}
        source={examplesSource}
        activeId={activeExample?.id ?? null}
        onSelect={loadExample}
        onClose={() => setLibraryOpen(false)}
      />
    </div>
  );
};
