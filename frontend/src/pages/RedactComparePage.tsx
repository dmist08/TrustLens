import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconCheck,
  IconChecks,
  IconCopy,
  IconEraser,
  IconEye,
  IconEyeOff,
  IconGitCompare,
  IconShieldExclamation,
  IconSquareOff,
} from '@tabler/icons-react';
import { HighlightedText } from '../components/HighlightedText';
import { RiskBadge } from '../components/RiskBadge';
import { useTrustLens } from '../state/useTrustLens';
import type { RedactionStyle } from '../types/api';
import {
  getEntityStatusBadge,
  getEntityVisualStyle,
} from '../utils/entityHighlighter';
import { formatLatencyMs } from '../utils/formatting';

export const RedactComparePage: React.FC = () => {
  const navigate = useNavigate();
  const {
    maxTextChars,
    inputText,
    analysis,
    analyzedTextSnapshot,
    selectedEntityIds,
    setSelectedEntityIds,
    redactionStyle,
    setRedactionStyle,
    redactedText,
    setRedactedTextManual,
    redactedDirty,
    redacting,
    redactError,
    redactWarnings,
    appliedRedactions,
    skippedEntityIds,
    applySelectedRedaction,
    comparison,
    comparing,
    compareError,
    runComparison,
    clearComparison,
  } = useTrustLens();

  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

  const originalText = analyzedTextSnapshot || inputText;
  const entities = analysis?.entities ?? [];
  const redactableEntities = entities.filter((e) => e.redactable);

  const toggleEntitySelection = (id: string) => {
    setSelectedEntityIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const selectAllEntities = () => {
    setSelectedEntityIds(redactableEntities.map((e) => e.id));
  };

  const deselectAllEntities = () => {
    setSelectedEntityIds([]);
  };

  const toggleRevealValue = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyRedacted = async () => {
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(redactedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setCopyError(
        err instanceof Error
          ? err.message
          : 'Could not copy automatically; please select and copy from the editor.',
      );
    }
  };

  if (!analysis || !originalText.trim()) {
    return (
      <div className="card" data-testid="redact-empty-state">
        <div className="card-body py-5 text-center">
          <IconEyeOff
            size={34}
            stroke={1.5}
            className="text-primary mb-2"
            aria-hidden="true"
          />
          <h2 className="fs-3 fw-semibold mb-1">No Assessed Text Yet</h2>
          <p
            className="text-secondary small mx-auto mb-3"
            style={{ maxWidth: '30rem' }}
          >
            Analyze a paragraph on the Privacy Analyzer page first to detect
            identifiers and prepare redacted text.
          </p>
          <button
            type="button"
            className="btn btn-primary d-inline-flex align-items-center gap-1"
            onClick={() => navigate('/')}
          >
            <IconArrowLeft size={16} aria-hidden="true" />
            Go to Privacy Analyzer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="d-flex flex-column gap-3">
      {/* Notice + Quick Navigation */}
      <div
        className="alert alert-warning mb-0 d-flex flex-wrap justify-content-between align-items-center gap-2"
        role="note"
        data-testid="redaction-disclaimer"
      >
        <div className="d-flex align-items-start gap-2 small">
          <IconShieldExclamation
            size={18}
            className="flex-shrink-0 mt-1"
            aria-hidden="true"
          />
          <span>
            <strong>Important:</strong> Redaction removes selected text spans
            but <strong>does not guarantee anonymity</strong>. Reassessed risk
            can stay unchanged or increase depending on remaining context.
          </span>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 bg-white"
            onClick={() => navigate('/')}
            data-testid="return-to-analyzer-button"
          >
            <IconArrowLeft size={14} aria-hidden="true" />
            Back to Analyzer
          </button>
          {comparison && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 bg-white"
              onClick={clearComparison}
              data-testid="clear-comparison-button"
            >
              <IconEraser size={14} aria-hidden="true" />
              Clear Reassessment
            </button>
          )}
        </div>
      </div>

      {/* Primary Two Readable Text Panels */}
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="card h-100">
            <div className="card-header d-flex justify-content-between align-items-center gap-2">
              <h2 className="card-title fs-4 fw-semibold mb-0">
                Original Text
              </h2>
              <RiskBadge risk={analysis.final_risk} size="sm" />
            </div>
            <div className="card-body">
              <HighlightedText
                text={originalText}
                entities={entities}
                showTable={false}
              />
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card h-100">
            <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
              <h2 className="card-title fs-4 fw-semibold mb-0">
                Redacted / Edited Text
              </h2>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={() => void handleCopyRedacted()}
                disabled={!redactedText}
                data-testid="copy-redacted-button"
              >
                {copied ? (
                  <>
                    <IconCheck size={14} className="text-green" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <IconCopy size={14} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="card-body d-flex flex-column">
              {redactedDirty && (
                <div
                  className="alert alert-info py-2 px-3 small mb-2 d-flex align-items-center gap-2"
                  role="status"
                  data-testid="reassessment-required-banner"
                >
                  <IconAlertTriangle size={15} className="flex-shrink-0" />
                  <span>
                    Text edited or newly redacted. Click{' '}
                    <strong>Reanalyze / Compare</strong> to check updated risk.
                  </span>
                </div>
              )}

              {copyError && (
                <div className="alert alert-warning py-2 px-3 small mb-2">
                  {copyError}
                </div>
              )}

              <label
                htmlFor="redacted-text-editor"
                className="form-label small text-secondary mb-1"
              >
                Edit text directly if needed ({redactedText.length.toLocaleString()}{' '}
                / {maxTextChars.toLocaleString()} characters)
              </label>
              <textarea
                id="redacted-text-editor"
                className="form-control font-monospace flex-grow-1"
                rows={8}
                maxLength={maxTextChars}
                value={redactedText}
                onChange={(e) => setRedactedTextManual(e.target.value)}
                data-testid="redacted-textarea"
              />

              <div className="mt-3 d-flex justify-content-end">
                <button
                  type="button"
                  className="btn btn-primary d-inline-flex align-items-center gap-2"
                  onClick={() => void runComparison()}
                  disabled={comparing || !redactedText.trim()}
                  data-testid="compare-button"
                >
                  {comparing ? (
                    <>
                      <span
                        className="spinner-border spinner-border-sm"
                        role="status"
                        aria-hidden="true"
                      />
                      <span>Reassessing...</span>
                    </>
                  ) : (
                    <>
                      <IconGitCompare size={18} aria-hidden="true" />
                      <span>Reanalyze / Compare</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {compareError && (
        <div className="alert alert-danger mb-0" role="alert">
          <strong>Reassessment failed:</strong> {compareError.message}
        </div>
      )}

      {/* Reassessment Comparison Results (whenever run) */}
      {comparison && (
        <div className="card" data-testid="comparison-results">
          <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
            <h2 className="card-title fs-4 fw-semibold mb-0">
              Before vs. After Risk Reassessment
            </h2>
            <div className="d-flex align-items-center gap-2">
              <span
                className={`badge ${
                  comparison.delta.change === 'decreased'
                    ? 'tl-badge-low-lt'
                    : comparison.delta.change === 'increased'
                      ? 'tl-badge-high-lt'
                      : 'tl-badge-medium-lt'
                }`}
                data-testid="risk-change-direction"
              >
                {comparison.delta.change === 'decreased'
                  ? 'Risk Decreased'
                  : comparison.delta.change === 'increased'
                    ? 'Risk Increased'
                    : 'Risk Unchanged'}
              </span>
              <span className="badge bg-light text-secondary border font-monospace">
                {formatLatencyMs(comparison.edited.latency_ms.total)}
              </span>
            </div>
          </div>

          <div className="card-body">
            <div className="table-responsive border rounded mb-3">
              <table className="table table-sm table-vcenter card-table mb-0">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Original Text</th>
                    <th>Redacted / Edited Text</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="fw-semibold">Final Risk Level</td>
                    <td data-testid="compare-original-risk">
                      <RiskBadge risk={comparison.delta.original_risk} size="sm" />
                    </td>
                    <td data-testid="compare-redacted-risk">
                      <RiskBadge risk={comparison.delta.edited_risk} size="sm" />
                    </td>
                  </tr>
                  <tr>
                    <td className="fw-semibold">Detected Sensitive Items</td>
                    <td className="font-monospace">
                      {comparison.delta.original_entity_count}
                    </td>
                    <td className="font-monospace">
                      {comparison.delta.edited_entity_count} (high sensitivity
                      remaining: {comparison.delta.remaining_high_sensitivity})
                    </td>
                  </tr>
                  <tr>
                    <td className="fw-semibold">Manual Review Required</td>
                    <td>{comparison.original.review_required ? 'Yes' : 'No'}</td>
                    <td>{comparison.edited.review_required ? 'Yes' : 'No'}</td>
                  </tr>
                  <tr>
                    <td className="fw-semibold">Summary</td>
                    <td className="small text-secondary">
                      {comparison.original.explanation.summary || '—'}
                    </td>
                    <td className="small text-secondary">
                      {comparison.edited.explanation.summary || '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {(comparison.edited.recommendations.length > 0 ||
              comparison.edited.warnings.length > 0 ||
              comparison.delta.remaining_high_sensitivity > 0) && (
              <div
                className="alert alert-warning mb-3 small"
                data-testid="residual-concerns"
              >
                <div className="fw-semibold mb-1">
                  Remaining Concerns &amp; Recommendations
                </div>
                <ul className="mb-0 ps-3">
                  {comparison.delta.remaining_high_sensitivity > 0 && (
                    <li>
                      {comparison.delta.remaining_high_sensitivity}{' '}
                      high-sensitivity identifier(s) remain in the edited text.
                    </li>
                  )}
                  {comparison.edited.recommendations.map((r) => (
                    <li key={r.id}>{r.text}</li>
                  ))}
                  {comparison.edited.warnings.map((w, idx) => (
                    <li key={idx}>{w.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {comparison.edited.entities.length > 0 && (
              <div className="mb-2">
                <div className="small fw-semibold mb-2">
                  Remaining Entities in Redacted Text
                </div>
                <HighlightedText
                  text={redactedText}
                  entities={comparison.edited.entities}
                  showTable={true}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Entity Selection & Style Controls */}
      <div className="card">
        <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
          <h2 className="card-title fs-4 fw-semibold mb-0">
            Select Entities to Redact ({selectedEntityIds.length} /{' '}
            {redactableEntities.length})
          </h2>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <select
              id="redaction-style-select"
              className="form-select form-select-sm w-auto"
              value={redactionStyle}
              onChange={(e) =>
                setRedactionStyle(e.target.value as RedactionStyle)
              }
              aria-label="Redaction replacement style"
            >
              <option value="placeholder">Numbered Placeholder ([EMAIL_1])</option>
              <option value="category">Category Tag ([EMAIL_ADDRESS])</option>
              <option value="mask">Block Mask (████)</option>
            </select>

            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={selectAllEntities}
              disabled={redactableEntities.length === 0}
              data-testid="select-all-entities"
            >
              <IconChecks size={15} aria-hidden="true" />
              Select All
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={deselectAllEntities}
              disabled={redactableEntities.length === 0}
              data-testid="deselect-all-entities"
            >
              <IconSquareOff size={15} aria-hidden="true" />
              Deselect All
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void applySelectedRedaction()}
              disabled={redacting || redactableEntities.length === 0}
              data-testid="apply-redaction-button"
            >
              {redacting ? 'Applying...' : 'Apply Redaction'}
            </button>
          </div>
        </div>

        {(redactError ||
          redactWarnings.length > 0 ||
          appliedRedactions.length > 0 ||
          skippedEntityIds.length > 0) && (
          <div className="card-body border-bottom py-2 px-3 small bg-light">
            {redactError && (
              <div className="text-red fw-semibold">
                Redaction failed: {redactError.message}
              </div>
            )}
            {appliedRedactions.length > 0 && (
              <div>
                Replaced {appliedRedactions.length} selected span(s) in the
                editor above.
              </div>
            )}
            {skippedEntityIds.length > 0 && (
              <div className="text-secondary">
                Left {skippedEntityIds.length} non-redactable reference/masked
                item(s) unchanged.
              </div>
            )}
            {redactWarnings.map((w, idx) => (
              <div key={idx} className="tl-text-amber">
                {w.message}
              </div>
            ))}
          </div>
        )}

        <div className="card-body p-0">
          {entities.length === 0 ? (
            <div className="p-3 small text-secondary">
              No individual entities were detected in the original text. You can
              edit the text manually above and click{' '}
              <strong>Reanalyze / Compare</strong>.
            </div>
          ) : (
            <div className="table-responsive">
              <table
                className="table table-sm table-vcenter card-table mb-0"
                data-testid="redact-entity-table"
              >
                <thead>
                  <tr>
                    <th className="w-1">Redact</th>
                    <th>Entity</th>
                    <th>Status</th>
                    <th>Value (Masked)</th>
                    <th>Replacement</th>
                    <th className="w-1">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {entities.map((ent) => {
                    const checked = selectedEntityIds.includes(ent.id);
                    const revealed = revealedIds.has(ent.id);
                    const style = getEntityVisualStyle(ent);
                    const statusBadge = getEntityStatusBadge(ent.status);
                    return (
                      <tr key={ent.id}>
                        <td>
                          <input
                            type="checkbox"
                            className="form-check-input"
                            checked={checked}
                            disabled={!ent.redactable}
                            onChange={() => toggleEntitySelection(ent.id)}
                            aria-label={`Select ${style.label} for redaction`}
                            data-testid={`entity-checkbox-${ent.id}`}
                          />
                        </td>
                        <td>
                          <span className={`badge ${style.badgeClass}`}>
                            {style.label}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${statusBadge.className}`}>
                            {statusBadge.label}
                          </span>
                        </td>
                        <td className="font-monospace small">
                          {revealed ? ent.extracted_text : ent.masked_value}
                        </td>
                        <td className="font-monospace small text-secondary">
                          {ent.redactable ? ent.placeholder : 'Not redactable'}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost-secondary d-inline-flex align-items-center gap-1"
                            onClick={() => toggleRevealValue(ent.id)}
                          >
                            {revealed ? (
                              <IconEyeOff size={14} aria-hidden="true" />
                            ) : (
                              <IconEye size={14} aria-hidden="true" />
                            )}
                            <span>{revealed ? 'Hide' : 'Reveal'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
