import React, { useState } from 'react';
import {
  IconAlertTriangle,
  IconArrowRight,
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
import { useTrustLens } from '../state/useTrustLens';
import type { RedactionStyle } from '../types/api';
import {
  getEntityStatusBadge,
  getEntityVisualStyle,
} from '../utils/entityHighlighter';
import { formatLatencyMs } from '../utils/formatting';
import { codePointLength } from '../utils/textLength';
import { buildRedactionEntityIds, subsetTooLargeMessage } from '../utils/redactionRequest';
import { HighlightedText } from './HighlightedText';
import { RiskBadge } from './RiskBadge';

interface RedactSectionProps {
  sectionRef?: React.RefObject<HTMLElement>;
  onClose?: () => void;
}

export const RedactSection: React.FC<RedactSectionProps> = ({
  sectionRef,
  onClose,
}) => {
  const {
    maxTextChars,
    maxEntityIds,
    inputText,
    analysis,
    analyzedTextSnapshot,
    selectedEntityIds,
    setSelectedEntityIds,
    redactionStyle,
    setRedactionStyle,
    selectionDirty,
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
  if (!analysis || !originalText.trim()) {
    return null;
  }

  const entities = analysis.entities ?? [];
  const redactableEntities = entities.filter((e) => e.redactable);
  const selectionRequest = buildRedactionEntityIds(
    selectedEntityIds,
    redactableEntities.map((e) => e.id),
    maxEntityIds,
  );
  const redactedChars = codePointLength(redactedText);
  const redactedOverLimit = redactedChars > maxTextChars;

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
          : 'Could not copy automatically; select and copy from the editor.',
      );
    }
  };

  return (
    <section
      id="redact-section"
      ref={sectionRef}
      tabIndex={-1}
      className="tl-surface mt-4 p-3 p-sm-4 d-flex flex-column gap-3"
      aria-labelledby="redact-section-heading"
      data-testid="redact-section"
    >
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <h2 id="redact-section-heading" className="fs-3 fw-bold mb-1">
            Redact &amp; Reassess
          </h2>
          <p className="text-secondary small mb-0">
            Select entities to replace or edit the draft below, then reassess
            updated risk against your original text and context.
          </p>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {comparison && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={clearComparison}
              data-testid="clear-comparison-button"
            >
              <IconEraser size={14} aria-hidden="true" />
              Clear Reassessment
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={onClose}
              data-testid="hide-redact-button"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      <div
        className="alert alert-warning mb-0 py-2 px-3 small d-flex align-items-start gap-2"
        role="note"
        data-testid="redaction-disclaimer"
      >
        <IconShieldExclamation
          size={17}
          className="flex-shrink-0 mt-1"
          aria-hidden="true"
        />
        <span>
          <strong>Redaction does not guarantee anonymity.</strong> Remaining
          context may still identify people, and reassessed risk may stay
          unchanged or increase. Edited text sent for redaction or reassessment
          uses the same hosted backend (not intentionally persisted; hosting
          retention unverified).
        </span>
      </div>

      {/* Side-by-side Original vs Editable Redacted Text */}
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="border rounded p-3 bg-light h-100 d-flex flex-column">
            <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
              <h3 className="fs-4 fw-semibold mb-0">
                Original Text (Read-only)
              </h3>
              <RiskBadge risk={analysis.final_risk} size="sm" />
            </div>
            <HighlightedText
              text={originalText}
              entities={entities}
              showTable={false}
            />
          </div>
        </div>

        <div className="col-lg-6">
          <div className="border rounded p-3 bg-white h-100 d-flex flex-column">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <h3 className="fs-4 fw-semibold mb-0">Redacted / Edited Text</h3>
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

            {selectionDirty && (
              <div
                className="alert alert-warning py-2 px-3 small mb-2 d-flex align-items-center gap-2"
                role="status"
                data-testid="unapplied-selection-banner"
              >
                <IconAlertTriangle size={15} className="flex-shrink-0" />
                <span>
                  Entity selections or replacement style changed. Click{' '}
                  <strong>Apply Redaction</strong> below to regenerate this
                  text (manual edits are preserved until applied).
                </span>
              </div>
            )}

            {!redactedDirty &&
              !comparison &&
              !selectionDirty &&
              redactedText !== originalText && (
                <div className="alert alert-secondary py-2 px-3 small mb-2">
                  Pre-filled using default placeholders for all redactable
                  items. Customize checkboxes below or edit the text directly,
                  then click <strong>Reassess</strong>.
                </div>
              )}

            {redactedDirty && (
              <div
                className="alert alert-info py-2 px-3 small mb-2 d-flex align-items-center gap-2"
                role="status"
                data-testid="reassessment-required-banner"
              >
                <IconAlertTriangle size={15} className="flex-shrink-0" />
                <span>
                  Redacted text changed. Click <strong>Reassess</strong> to
                  evaluate updated privacy risk.
                </span>
              </div>
            )}

            {copyError && (
              <div className="alert alert-warning py-2 px-3 small mb-2">
                {copyError}
              </div>
            )}

            <div className="d-flex justify-content-between align-items-baseline mb-1">
              <label
                htmlFor="redacted-text-editor"
                className="form-label small text-secondary mb-0"
              >
                Edit redacted text directly if needed
              </label>
              <span
                className={`small font-monospace ${
                  redactedOverLimit ? 'text-red fw-bold' : 'text-secondary'
                }`}
                data-testid="redacted-char-counter"
              >
                {redactedChars.toLocaleString()} /{' '}
                {maxTextChars.toLocaleString()} chars
              </span>
            </div>

            <textarea
              id="redacted-text-editor"
              className={`form-control font-monospace flex-grow-1 ${redactedOverLimit ? 'is-invalid' : ''}`}
              rows={8}
              value={redactedText}
              onChange={(e) => setRedactedTextManual(e.target.value)}
              data-testid="redacted-textarea"
            />
            {redactedOverLimit && (
              <div className="invalid-feedback d-block" data-testid="redacted-limit-error">
                Edited text exceeds the {maxTextChars.toLocaleString()}
                -character limit.
              </div>
            )}

            <div className="mt-3 d-flex justify-content-end">
              <button
                type="button"
                className="btn btn-primary d-inline-flex align-items-center gap-2"
                onClick={() => void runComparison()}
                disabled={comparing || redacting || !redactedText.trim() || redactedOverLimit}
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
                    <span>Reassess</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {compareError && (
        <div
          className="alert alert-danger mb-0 d-flex flex-wrap justify-content-between align-items-center gap-2"
          role="alert"
        >
          <span className="small">
            <strong>Reassessment failed:</strong> {compareError.message}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger"
            onClick={() => void runComparison()}
            disabled={comparing || redacting || !redactedText.trim() || redactedOverLimit}
          >
            Retry
          </button>
        </div>
      )}

      {/* Before-and-After Reassessment Results */}
      {comparison && (
        <div
          className="border rounded p-3 bg-white"
          data-testid="comparison-results"
        >
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <div className="d-flex flex-wrap align-items-center gap-2">
              <h3 className="fs-4 fw-semibold mb-0 me-1">Reassessment:</h3>
              <span data-testid="compare-original-risk">
                <RiskBadge risk={comparison.delta.original_risk} size="sm" />
              </span>
              <IconArrowRight
                size={16}
                className="text-secondary"
                aria-hidden="true"
              />
              <span data-testid="compare-redacted-risk">
                <RiskBadge risk={comparison.delta.edited_risk} size="sm" />
              </span>
            </div>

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
                  <td>
                    <RiskBadge risk={comparison.delta.original_risk} size="sm" />
                  </td>
                  <td>
                    <RiskBadge risk={comparison.delta.edited_risk} size="sm" />
                  </td>
                </tr>
                <tr>
                  <td className="fw-semibold">Detected Sensitive Items</td>
                  <td className="font-monospace">
                    {comparison.delta.original_entity_count}
                  </td>
                  <td className="font-monospace">
                    {comparison.delta.edited_entity_count} (high-sensitivity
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

          {(comparison.edited.review_required ||
            comparison.edited.recommendations.length > 0 ||
            comparison.edited.warnings.length > 0 ||
            comparison.delta.remaining_high_sensitivity > 0) && (
            <div
              className="alert alert-warning mb-3 small"
              data-testid="residual-concerns"
            >
              <div className="fw-semibold mb-1">
                Remaining Concerns, Warnings &amp; Review Requirements
              </div>
              <ul className="mb-0 ps-3">
                {comparison.edited.review_required && (
                  <li>
                    <strong>Manual review required:</strong>{' '}
                    {comparison.edited.review_reasons.join('; ') ||
                      'Review the edited text before sharing.'}
                  </li>
                )}
                {comparison.delta.remaining_high_sensitivity > 0 && (
                  <li>
                    {comparison.delta.remaining_high_sensitivity}{' '}
                    high-sensitivity identifier(s) remain in the edited text.
                  </li>
                )}
                {comparison.edited.warnings
                  .filter(
                    (w) =>
                      !(
                        comparison.edited.review_required &&
                        w.code === 'model_disagreement'
                      ),
                  )
                  .map((w, idx) => (
                    <li key={`w-${idx}`}>{w.message}</li>
                  ))}
                {comparison.edited.recommendations
                  .filter(
                    (r) =>
                      !(
                        comparison.edited.review_required &&
                        r.id === 'rec-review'
                      ),
                  )
                  .map((r) => (
                    <li key={r.id}>{r.text}</li>
                  ))}
              </ul>
            </div>
          )}

          {comparison.edited.entities.length > 0 && (
            <div>
              <div className="small fw-semibold mb-2">
                Remaining Entities Detected in Redacted Text
              </div>
              <HighlightedText
                text={redactedText}
                entities={comparison.edited.entities}
                showTable={true}
              />
            </div>
          )}
        </div>
      )}

      {/* Entity Selection & Style Controls */}
      <div className="border rounded bg-white">
        <div className="p-3 border-bottom d-flex flex-wrap justify-content-between align-items-center gap-2">
          <h3 className="fs-4 fw-semibold mb-0">
            Select Entities to Redact ({selectedEntityIds.length} /{' '}
            {redactableEntities.length})
          </h3>
          <div className="d-flex flex-wrap align-items-center gap-2 w-100 w-sm-auto">
            <select
              id="redaction-style-select"
              className="form-select form-select-sm tl-select-responsive"
              value={redactionStyle}
              onChange={(e) =>
                setRedactionStyle(e.target.value as RedactionStyle)
              }
              aria-label="Redaction replacement style"
            >
              <option value="placeholder">
                Numbered Placeholder ([EMAIL_1])
              </option>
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
              disabled={redacting || redactableEntities.length === 0 || !selectionRequest.ok}
              data-testid="apply-redaction-button"
            >
              {redacting ? 'Applying...' : 'Apply Redaction'}
            </button>
          </div>
        </div>

        {!selectionRequest.ok && (
          <div
            className="border-bottom py-2 px-3 small text-red fw-semibold"
            role="status"
            data-testid="selection-limit-message"
          >
            {subsetTooLargeMessage(selectionRequest.selectedCount, selectionRequest.maxEntityIds)}
          </div>
        )}

        {(redactError ||
          redactWarnings.length > 0 ||
          appliedRedactions.length > 0 ||
          skippedEntityIds.length > 0) && (
          <div className="border-bottom py-2 px-3 small bg-light">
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

        <div>
          {entities.length === 0 ? (
            <div className="p-3 small text-secondary">
              No individual entities were detected in the original text. You can
              edit the text manually above and click <strong>Reassess</strong>.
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
    </section>
  );
};
