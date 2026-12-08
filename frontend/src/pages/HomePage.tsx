import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  IconChevronDown,
  IconChevronRight,
  IconEraser,
  IconInfoCircle,
  IconPlayerStop,
  IconRefresh,
  IconShieldCheck,
} from '@tabler/icons-react';
import { AnalysisResultsSection } from '../components/AnalysisResultsSection';
import { EvaluationSection } from '../components/EvaluationSection';
import { MethodologySection } from '../components/MethodologySection';
import { RedactSection } from '../components/RedactSection';
import { groupExamplesByCategory } from '../data/demoExamples';
import { useTrustLens } from '../state/useTrustLens';
import { codePointLength, contextNoteLength } from '../utils/textLength';
import type {
  AudienceOption,
  DataOriginOption,
  PurposeOption,
  TextCategoryOption,
} from '../types/api';
import {
  AUDIENCE_LABELS,
  DATA_ORIGIN_LABELS,
  PURPOSE_LABELS,
  TEXT_CATEGORY_LABELS,
} from '../utils/formatting';

interface HomePageProps {
  unknownRoute?: boolean;
}

function focusAndScroll(el: HTMLElement | null) {
  if (!el) return;
  if (typeof el.focus === 'function') {
    el.focus({ preventScroll: true });
  }
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export const HomePage: React.FC<HomePageProps> = ({ unknownRoute = false }) => {
  const { pathname } = useLocation();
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
  } = useTrustLens();

  const [contextOpen, setContextOpen] = useState(false);
  const [redactOpen, setRedactOpen] = useState(pathname === '/redact');
  const [evaluationOpen, setEvaluationOpen] = useState(
    pathname === '/evaluation',
  );
  const [methodologyOpen, setMethodologyOpen] = useState(
    pathname === '/methodology',
  );
  const [redactRouteNotice, setRedactRouteNotice] = useState(
    pathname === '/redact' && !analysis,
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const redactSectionRef = useRef<HTMLElement | null>(null);
  const evalSectionRef = useRef<HTMLElement | null>(null);
  const methSectionRef = useRef<HTMLElement | null>(null);
  const prevPathRef = useRef<string | null>(null);

  // Sync section visibility & focus when arriving at or navigating across legacy paths
  useEffect(() => {
    const isInitial = prevPathRef.current === null;
    const changed = prevPathRef.current !== pathname;
    prevPathRef.current = pathname;

    if (!changed) return;

    if (pathname === '/evaluation') {
      setEvaluationOpen(true);
      window.requestAnimationFrame(() => focusAndScroll(evalSectionRef.current));
    } else if (pathname === '/methodology') {
      setMethodologyOpen(true);
      window.requestAnimationFrame(() => focusAndScroll(methSectionRef.current));
    } else if (pathname === '/redact') {
      if (analysis) {
        setRedactOpen(true);
        setRedactRouteNotice(false);
        window.requestAnimationFrame(() =>
          focusAndScroll(redactSectionRef.current),
        );
      } else {
        setRedactOpen(false);
        setRedactRouteNotice(true);
        window.requestAnimationFrame(() => focusAndScroll(textareaRef.current));
      }
    } else if (!isInitial && pathname === '/') {
      setRedactRouteNotice(false);
      setRedactOpen(false);
      setEvaluationOpen(false);
      setMethodologyOpen(false);
    }
  }, [pathname, analysis]);

  // Collapse inline redaction cleanly if analysis was invalidated or cleared
  useEffect(() => {
    if (!analysis) {
      setRedactOpen(false);
    }
  }, [analysis]);

  const groupedExamples = useMemo(
    () => groupExamplesByCategory(examples),
    [examples],
  );

  // Limits count Unicode code points, matching the API (offsets elsewhere stay UTF-16).
  const charCount = codePointLength(inputText);
  const overLimit = charCount > maxTextChars;
  const noteChars = contextNoteLength(context.context_note);
  const noteOverLimit = noteChars > maxContextNoteChars;
  const nearLimit = charCount >= Math.floor(maxTextChars * 0.85);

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

  const handleQuickExampleChange = (
    e: React.ChangeEvent<HTMLSelectElement>,
  ) => {
    const id = e.target.value;
    if (!id) return;
    const found = examples.find((ex) => ex.id === id);
    if (found) {
      setRedactRouteNotice(false);
      loadExample(found);
    }
  };

  const handleClear = () => {
    clearWorkspace();
    setContextOpen(false);
    setRedactOpen(false);
    setRedactRouteNotice(false);
  };

  const handleActivateRedact = () => {
    setRedactOpen(true);
    window.requestAnimationFrame(() => focusAndScroll(redactSectionRef.current));
  };

  return (
    <div className="d-flex flex-column">
      {unknownRoute && (
        <div className="alert alert-secondary mb-3 py-2 px-3 small" role="status">
          The requested path was not found; showing the TrustLens analyzer.
        </div>
      )}

      {redactRouteNotice && !analysis && (
        <div
          className="alert alert-info mb-3 py-2 px-3 small d-flex justify-content-between align-items-center gap-2"
          role="status"
          data-testid="redact-empty-state"
        >
          <span>
            Analyze text below first to detect identifiers before redacting and
            reassessing.
          </span>
          <button
            type="button"
            className="btn-close"
            aria-label="Dismiss guidance"
            onClick={() => setRedactRouteNotice(false)}
          />
        </div>
      )}

      {/* Main Privacy Analyzer */}
      <section
        id="analyzer-section"
        className="tl-surface p-3 p-sm-4"
        aria-labelledby="analyzer-main-heading"
      >
        <div className="mb-3">
          <h1 id="analyzer-main-heading" className="fs-2 fw-bold text-body mb-1">
            Check the privacy risk of your text
          </h1>
          <p className="text-secondary small mb-0">
            Enter a passage or select a synthetic example below to evaluate
            privacy risk, highlight sensitive details, and test redaction before
            sharing.
          </p>
        </div>

        <div className="mb-3">
          <label
            htmlFor="quick-example-select"
            className="form-label small fw-semibold mb-1"
          >
            Synthetic sample paragraphs
          </label>
          <select
            id="quick-example-select"
            className="form-select"
            value={activeExample?.id ?? ''}
            onChange={handleQuickExampleChange}
            data-testid="quick-example-select"
          >
            <option value="">
              -- Choose a sample paragraph ({examples.length} synthetic examples) --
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
            <div className="form-hint mt-1" data-testid="active-example-hint">
              {activeExample.description}
            </div>
          )}
        </div>

        <div className="mb-3">
          <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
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
            ref={textareaRef}
            id="analyzer-text-input"
            className={`form-control font-monospace ${overLimit ? 'is-invalid' : ''}`}
            rows={8}
            placeholder="Paste or type a synthetic email, medical note, support message, or snippet..."
            value={inputText}
            onChange={(e) => {
              setRedactRouteNotice(false);
              setInputText(e.target.value);
            }}
            data-testid="analyzer-textarea"
          />
          {overLimit && (
            <div className="invalid-feedback d-block" data-testid="char-limit-error">
              Input exceeds the {maxTextChars.toLocaleString()}-character limit.
              Shorten the text before analyzing.
            </div>
          )}
        </div>

        {/* Collapsed-by-default Optional Context */}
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
                <IconChevronDown size={15} aria-hidden="true" />
              ) : (
                <IconChevronRight size={15} aria-hidden="true" />
              )}
              <span>Optional Context</span>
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
                <div className="col-sm-6 col-md-3">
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

                <div className="col-sm-6 col-md-3">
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
                    {Object.entries(TEXT_CATEGORY_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-sm-6 col-md-3">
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

                <div className="col-sm-6 col-md-3">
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
                    {Object.entries(DATA_ORIGIN_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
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
                  <span
                    className={`small font-monospace ${noteOverLimit ? 'text-red fw-bold' : 'text-secondary'}`}
                    data-testid="context-note-counter"
                  >
                    {noteChars} / {maxContextNoteChars}
                  </span>
                </div>
                <input
                  id="context-note"
                  type="text"
                  className={`form-control form-control-sm ${noteOverLimit ? 'is-invalid' : ''}`}
                  aria-invalid={noteOverLimit}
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
        {noteOverLimit && (
          <div className="invalid-feedback d-block mt-n2 mb-3" data-testid="context-note-limit-error">
            The context note is {noteChars} characters, over the {maxContextNoteChars}-character limit.
            Shorten it under Optional Context before analyzing; it is not truncated automatically.
          </div>
        )}

        {/* Accurate data-handling & non-persistence notice (shown before submission) */}
        <div
          className="mb-3 d-flex align-items-start gap-2 small text-secondary"
          data-testid="privacy-notice"
        >
          <IconInfoCircle
            size={16}
            className="flex-shrink-0 mt-1 text-primary"
            aria-hidden="true"
          />
          <div>
            <span>
              <strong>Use synthetic text only.</strong> TrustLens sends submitted
              text to its hosted backend for analysis. The application does not
              intentionally persist submitted text. Hosting-provider retention
              has not been independently verified.
            </span>{' '}
            <span className="text-muted">
              Client state stays in browser memory and clears on page reload or
              Clear.
            </span>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary d-inline-flex align-items-center justify-content-center gap-2 px-4"
            onClick={() => void runAnalysis()}
            disabled={analyzing || inputText.trim().length === 0 || overLimit || noteOverLimit}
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
                  {analyzeWarmingSlow ? 'Starting & Analyzing...' : 'Analyzing...'}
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

      </section>

      {/* Error & Loading States (never an empty results card before analysis) */}
      {analyzeError && (
        <div
          className="alert alert-danger mt-4 mb-0"
          role="alert"
          data-testid="analyze-error-alert"
        >
          <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
            <div>
              <h2 className="alert-title fs-4 mb-1">
                Privacy Analysis Unavailable
              </h2>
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
              disabled={analyzing || !inputText.trim() || overLimit || noteOverLimit}
            >
              <IconRefresh size={14} aria-hidden="true" />
              Retry
            </button>
          </div>
        </div>
      )}

      {analyzing && !analysis && (
        <div
          className="tl-surface mt-4 p-4 text-center"
          data-testid="analyzer-loading-state"
        >
          <div
            className="spinner-border text-primary mb-2"
            role="status"
            aria-label="Analyzing text"
          />
          <div className="fw-semibold">
            {analyzeWarmingSlow || (healthLoading && healthWarmingSlow)
              ? 'Starting assessment service and loading models...'
              : 'Analyzing privacy risk and detecting sensitive spans...'}
          </div>
          <div className="text-secondary small mt-1">
            {analyzeWarmingSlow
              ? 'Startup after idle typically finishes within 15–25 seconds.'
              : 'Evaluating text via TrustLens.'}
          </div>
        </div>
      )}

      {/* Analysis Results (rendered only when available) */}
      {analysis && (
        <AnalysisResultsSection
          analysis={analysis}
          analyzedTextSnapshot={analyzedTextSnapshot}
          redactOpen={redactOpen}
          onActivateRedact={handleActivateRedact}
        />
      )}

      {/* Inline Redact & Reassess (revealed when requested) */}
      {analysis && redactOpen && (
        <RedactSection
          sectionRef={redactSectionRef}
          onClose={() => setRedactOpen(false)}
        />
      )}

      {/* Collapsible Model Evaluation Disclosure */}
      <section
        id="evaluation-section"
        ref={evalSectionRef}
        tabIndex={-1}
        className="tl-surface mt-4 overflow-hidden"
        aria-labelledby="evaluation-disclosure-btn"
      >
        <button
          id="evaluation-disclosure-btn"
          type="button"
          className="tl-disclosure-toggle"
          aria-expanded={evaluationOpen}
          aria-controls="evaluation-panel"
          onClick={() => setEvaluationOpen((o) => !o)}
          data-testid="toggle-evaluation"
        >
          <div>
            <div className="fw-bold fs-4 d-flex align-items-center gap-2">
              {evaluationOpen ? (
                <IconChevronDown size={18} aria-hidden="true" />
              ) : (
                <IconChevronRight size={18} aria-hidden="true" />
              )}
              <span>Model Evaluation</span>
            </div>
            <div className="small text-secondary ms-4">
              250 human-rated benchmark, validation policy runs, 6 student
              experiments, synthetic checks, and separated historical baselines
            </div>
          </div>
        </button>

        <div
          id="evaluation-panel"
          hidden={!evaluationOpen}
          className="p-3 p-sm-4 border-top bg-light"
        >
          <EvaluationSection enabled={evaluationOpen} />
        </div>
      </section>

      {/* Collapsible How TrustLens Works Disclosure */}
      <section
        id="methodology-section"
        ref={methSectionRef}
        tabIndex={-1}
        className="tl-surface mt-3 overflow-hidden"
        aria-labelledby="methodology-disclosure-btn"
      >
        <button
          id="methodology-disclosure-btn"
          type="button"
          className="tl-disclosure-toggle"
          aria-expanded={methodologyOpen}
          aria-controls="methodology-panel"
          onClick={() => setMethodologyOpen((o) => !o)}
          data-testid="toggle-methodology"
        >
          <div>
            <div className="fw-bold fs-4 d-flex align-items-center gap-2">
              {methodologyOpen ? (
                <IconChevronDown size={18} aria-hidden="true" />
              ) : (
                <IconChevronRight size={18} aria-hidden="true" />
              )}
              <span>How TrustLens Works</span>
            </div>
            <div className="small text-secondary ms-4">
              Pipeline, three datasets, two teachers &amp; DistilBERT students,
              NIST SP 800-122 safeguards, limitations, and references
            </div>
          </div>
        </button>

        <div
          id="methodology-panel"
          hidden={!methodologyOpen}
          className="p-3 p-sm-4 border-top bg-light"
        >
          <MethodologySection enabled={methodologyOpen} />
        </div>
      </section>
    </div>
  );
};
