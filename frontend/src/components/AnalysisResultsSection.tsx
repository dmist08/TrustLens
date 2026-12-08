import React, { useMemo, useState } from 'react';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronRight,
  IconEyeOff,
} from '@tabler/icons-react';
import type { AnalyzeResponse } from '../types/api';
import {
  formatDecisionSource,
  formatLatencyBreakdown,
  getRiskMeta,
} from '../utils/formatting';
import { HighlightedText } from './HighlightedText';
import { ModelPredictionCard } from './ModelPredictionCard';
import { RiskBadge } from './RiskBadge';

interface AnalysisResultsSectionProps {
  analysis: AnalyzeResponse;
  analyzedTextSnapshot: string;
  redactOpen: boolean;
  onActivateRedact: () => void;
}

export const AnalysisResultsSection: React.FC<AnalysisResultsSectionProps> = ({
  analysis,
  analyzedTextSnapshot,
  redactOpen,
  onActivateRedact,
}) => {
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);

  const riskMeta = getRiskMeta(analysis.final_risk);
  const riskBannerClass =
    analysis.final_risk === 'HIGH'
      ? 'tl-risk-banner-high'
      : analysis.final_risk === 'MEDIUM'
        ? 'tl-risk-banner-medium'
        : analysis.final_risk === 'LOW'
          ? 'tl-risk-banner-low'
          : 'tl-risk-banner-unavailable';

  const modelsDisagree = analysis.model_agreement.status === 'disagree';
  const incompleteAnalysis =
    analysis.status !== 'ok' ||
    analysis.model_agreement.status === 'single_model' ||
    analysis.model_agreement.status === 'no_models';

  // Consolidate duplicate warnings while retaining every distinct warning meaning.
  const otherWarnings = useMemo(() => {
    const unavailableModelsCount = [
      analysis.models.gptoss_student,
      analysis.models.mistral_student,
    ].filter((m) => m.status !== 'available').length;

    const seenMessages = new Set<string>();
    return analysis.warnings.filter((w) => {
      if (modelsDisagree && w.code === 'model_disagreement') {
        return false;
      }
      if (
        incompleteAnalysis &&
        unavailableModelsCount > 0 &&
        w.code === 'model_unavailable'
      ) {
        return false;
      }
      const norm = w.message.trim();
      if (!norm || seenMessages.has(norm)) return false;
      seenMessages.add(norm);
      return true;
    });
  }, [
    analysis.models.gptoss_student,
    analysis.models.mistral_student,
    analysis.warnings,
    incompleteAnalysis,
    modelsDisagree,
  ]);

  const hasLowSafetyWarning = analysis.warnings.some(
    (w) => w.code === 'low_not_guaranteed_safe',
  );

  // Deduplicate review reasons relative to model disagreement banner when identical
  const distinctReviewReasons = useMemo(() => {
    if (!analysis.review_required) return [];
    const items = analysis.review_reasons.filter((r) => {
      if (modelsDisagree && /^student models disagree/i.test(r.trim())) {
        return false;
      }
      return r.trim().length > 0;
    });
    return Array.from(new Set(items));
  }, [analysis.review_reasons, analysis.review_required, modelsDisagree]);

  // Keep short entity/context points only, avoiding duplicate model/disagreement/warning text
  const conciseExplanationPoints = useMemo(() => {
    return analysis.explanation.points.filter(
      (pt) => pt.kind === 'entity' || pt.kind === 'context',
    );
  }, [analysis.explanation.points]);

  const unavailableSummary = useMemo(() => {
    const missing: string[] = [];
    if (analysis.models.gptoss_student.status !== 'available') {
      missing.push(
        `GPT-OSS student (${analysis.models.gptoss_student.status}${analysis.models.gptoss_student.error ? `: ${analysis.models.gptoss_student.error}` : ''})`,
      );
    }
    if (analysis.models.mistral_student.status !== 'available') {
      missing.push(
        `Mistral student (${analysis.models.mistral_student.status}${analysis.models.mistral_student.error ? `: ${analysis.models.mistral_student.error}` : ''})`,
      );
    }
    return missing.join('; ');
  }, [analysis.models.gptoss_student, analysis.models.mistral_student]);

  return (
    <section
      className="tl-surface mt-4 p-3 p-sm-4 d-flex flex-column gap-3"
      aria-labelledby="results-section-heading"
      data-testid="analysis-results"
    >
      {analysis.mock && (
        <div
          className="alert alert-warning mb-0 py-2 px-3 small"
          role="status"
          data-testid="mock-response-banner"
        >
          <strong>Mock response active:</strong> Results shown are development
          placeholders, not trained DistilBERT predictions.
        </div>
      )}

      {/* 1. Primary Verdict, Short Explanation & Reveal Redaction Action */}
      <div className={`rounded p-3 ${riskBannerClass}`}>
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
          <div>
            <h2
              id="results-section-heading"
              className="text-uppercase text-secondary fw-semibold small mb-1"
            >
              Privacy Risk Assessment
            </h2>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <RiskBadge risk={analysis.final_risk} size="lg" />
              <span className="badge bg-white text-body border">
                {formatDecisionSource(analysis.decision_source)}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary d-inline-flex align-items-center gap-2"
            onClick={onActivateRedact}
            data-testid="reveal-redact-button"
          >
            <IconEyeOff size={17} aria-hidden="true" />
            <span>
              {redactOpen
                ? 'Jump to Redact & Reassess'
                : 'Redact Sensitive Information'}
            </span>
          </button>
        </div>

        <p className="mt-3 mb-2 text-body fw-medium">
          {analysis.explanation.summary || riskMeta.description}
        </p>

        {analysis.explanation.rule_note && (
          <div className="small text-body mb-2">
            <strong>Protective guardrail:</strong>{' '}
            {analysis.explanation.rule_note}
          </div>
        )}

        {conciseExplanationPoints.length > 0 && (
          <ul className="small text-secondary mb-0 ps-3">
            {conciseExplanationPoints.map((pt, i) => (
              <li key={i}>{pt.text}</li>
            ))}
          </ul>
        )}
      </div>

      {/* 2. Consolidated Critical Warnings & Review Requirements */}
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
            <strong>Incomplete Model Analysis:</strong>{' '}
            {unavailableSummary ||
              'One or both DistilBERT classifiers were unavailable for this request.'}{' '}
            No substitute prediction was synthesized.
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
              <span>Disagreement Between Student Models</span>
              <span
                className="badge tl-badge-medium-lt"
                data-testid="model-agreement-badge"
              >
                Models Disagree
              </span>
              {analysis.review_required && (
                <span className="badge bg-white text-body border">
                  Manual Review Required
                </span>
              )}
            </div>
            <div className="mt-1">
              {analysis.model_agreement.description ||
                `GPT-OSS student predicted ${analysis.models.gptoss_student.label ?? 'unavailable'} while Mistral student predicted ${analysis.models.mistral_student.label ?? 'unavailable'}.`}{' '}
              Results are less reliable when the models disagree.
            </div>
            {analysis.review_required && (
              <div className="mt-1" data-testid="review-required-banner">
                <strong>Manual review required:</strong>{' '}
                {distinctReviewReasons.length > 0
                  ? distinctReviewReasons.join('; ')
                  : 'Review the text manually before relying on this assessment or sharing.'}
              </div>
            )}
          </div>
        </div>
      )}

      {!modelsDisagree && analysis.review_required && (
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
          <div className="small">
            <div className="fw-semibold">Manual Review Required</div>
            {distinctReviewReasons.length > 0 ? (
              <ul className="mb-0 ps-3 mt-1">
                {distinctReviewReasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            ) : (
              <div>
                Review this assessment manually before relying on or sharing the
                text.
              </div>
            )}
          </div>
        </div>
      )}

      {(otherWarnings.length > 0 ||
        (analysis.final_risk === 'LOW' && !hasLowSafetyWarning)) && (
        <div
          className="alert alert-secondary mb-0 py-2 px-3 small"
          role="status"
          data-testid="backend-warnings-box"
        >
          <div className="fw-semibold mb-1">Important Warnings &amp; Limits</div>
          <ul className="mb-0 ps-3">
            {otherWarnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
            {analysis.final_risk === 'LOW' && !hasLowSafetyWarning && (
              <li>
                LOW means no strong privacy-risk indicators were found; it does
                not guarantee the text is safe to share.
              </li>
            )}
          </ul>
        </div>
      )}

      {/* 3. Highlighted Original Input & Detected Entity Categories */}
      <div className="border-top pt-3">
        <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mb-2">
          <h3 className="fs-4 fw-semibold mb-0">
            Highlighted Sensitive Information (Original Text)
          </h3>
          <span className="small text-secondary">
            Original text shown below may still contain sensitive values.
          </span>
        </div>
        <HighlightedText
          text={analyzedTextSnapshot}
          entities={analysis.entities}
          showTable={true}
        />
      </div>

      {/* 4. Practical Recommendations */}
      {analysis.recommendations.length > 0 && (
        <div className="border-top pt-3" data-testid="recommendations-card">
          <h3 className="fs-4 fw-semibold mb-2">Recommendations</h3>
          <ul className="mb-0 ps-3 small text-body">
            {analysis.recommendations.map((rec) => (
              <li key={rec.id} className="mb-1">
                {rec.text}
              </li>
            ))}
          </ul>
          {analysis.disclaimer && (
            <div className="mt-2 small text-secondary">
              {analysis.disclaimer}
            </div>
          )}
        </div>
      )}

      {/* 5. Collapsed-by-Default Technical Details Disclosure */}
      <div className="border rounded bg-light">
        <button
          type="button"
          className="tl-disclosure-toggle"
          aria-expanded={techDetailsOpen}
          aria-controls="technical-details-body"
          onClick={() => setTechDetailsOpen((o) => !o)}
          data-testid="toggle-tech-details"
        >
          <span className="fw-semibold small d-flex align-items-center gap-2">
            {techDetailsOpen ? (
              <IconChevronDown size={16} aria-hidden="true" />
            ) : (
              <IconChevronRight size={16} aria-hidden="true" />
            )}
            <span>
              Technical Details (Model predictions, uncalibrated scores, NIST SP
              800-122 factors, rule IDs &amp; latency)
            </span>
          </span>
        </button>

        {techDetailsOpen && (
          <div
            id="technical-details-body"
            className="p-3 border-top bg-white rounded-bottom d-flex flex-column gap-3 small"
          >
            <div>
              <div className="d-flex justify-content-between align-items-center gap-2 mb-2 flex-wrap">
                <div className="fw-semibold text-body">
                  DistilBERT Student Predictions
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

            {analysis.triggered_rules.length > 0 && (
              <div data-testid="triggered-rules-section">
                <div className="fw-semibold text-body mb-2">
                  Triggered Protective Rules ({analysis.triggered_rules.length})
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
                              <span className={`badge ${lvlBadge}`}>{lvl}</span>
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

            <dl className="row mb-0 gy-2 pt-2 border-top">
              <dt className="col-sm-4 text-secondary">Latency</dt>
              <dd
                className="col-sm-8 mb-0 font-monospace text-break"
                data-testid="analysis-latency"
              >
                {formatLatencyBreakdown(analysis.latency_ms)}
              </dd>

              <dt className="col-sm-4 text-secondary">Input Stats</dt>
              <dd className="col-sm-8 mb-0 font-monospace text-break">
                {analysis.input_stats.characters} chars ·{' '}
                {analysis.input_stats.utf16_length} UTF-16 units ·{' '}
                {analysis.input_stats.model_tokens ?? '—'} tokens ·{' '}
                {analysis.input_stats.chunks} chunk(s)
              </dd>

              <dt className="col-sm-4 text-secondary">
                Model &amp; Policy Versions
              </dt>
              <dd className="col-sm-8 mb-0 font-monospace text-break">
                {Object.entries(analysis.model_versions)
                  .map(([k, v]) => `${k}=${v ?? 'unavailable'}`)
                  .join(' | ') || '—'}
              </dd>

              <dt className="col-sm-4 text-secondary">
                Request ID &amp; Status
              </dt>
              <dd className="col-sm-8 mb-0 font-monospace text-break">
                {analysis.request_id || '—'} ({analysis.status})
              </dd>
            </dl>
          </div>
        )}
      </div>
    </section>
  );
};
