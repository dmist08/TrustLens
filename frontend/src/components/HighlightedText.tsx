import React, { useMemo, useState } from 'react';
import { IconEye, IconEyeOff } from '@tabler/icons-react';
import type { DetectedEntity } from '../types/api';
import {
  buildHighlightSegments,
  formatEntityTypeLabel,
  getEntityStatusBadge,
  getEntityVisualStyle,
} from '../utils/entityHighlighter';
import { formatScore } from '../utils/formatting';

interface HighlightedTextProps {
  text: string;
  entities: DetectedEntity[];
  showTable?: boolean;
}

export const HighlightedText: React.FC<HighlightedTextProps> = ({
  text,
  entities,
  showTable = true,
}) => {
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

  const { segments, validEntities, invalidEntities } = useMemo(
    () => buildHighlightSegments(text, entities),
    [text, entities],
  );

  const typeSummary = useMemo(() => {
    const counts = new Map<
      string,
      { type: string; count: number; sensitivity: string; status: string }
    >();
    for (const e of entities) {
      const key = e.type.toUpperCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          type: e.type,
          count: 1,
          sensitivity: e.sensitivity,
          status: e.status,
        });
      }
    }
    return Array.from(counts.values());
  }, [entities]);

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const revealAll = () => setRevealedIds(new Set(entities.map((e) => e.id)));
  const hideAll = () => setRevealedIds(new Set());

  return (
    <div data-testid="highlighted-text-container">
      {typeSummary.length > 0 ? (
        <div
          className="d-flex flex-wrap align-items-center gap-2 mb-2"
          aria-label="Detected entity categories"
        >
          <span className="small text-secondary fw-semibold">
            Detected categories ({entities.length} item
            {entities.length === 1 ? '' : 's'}):
          </span>
          {typeSummary.map((item) => {
            const style = getEntityVisualStyle(item);
            return (
              <span key={item.type} className={`badge ${style.badgeClass}`}>
                {style.label} ({item.count})
              </span>
            );
          })}
        </div>
      ) : (
        <div className="small text-secondary mb-2">
          No sensitive entity spans were detected in this text. Automated detection
          can miss details, so an empty list does not guarantee safety.
        </div>
      )}

      {invalidEntities.length > 0 && (
        <div
          className="alert alert-warning py-2 px-3 small mb-2"
          role="status"
          data-testid="invalid-offset-warning"
        >
          {invalidEntities.length} entity span(s) had out-of-bounds or
          misaligned UTF-16 offsets and could not be highlighted inline.
        </div>
      )}

      {/* Safe plain-text rendering of UTF-16 spans (never uses dangerouslySetInnerHTML) */}
      <div
        className="tl-highlighted-surface"
        aria-label="Analyzed text with highlighted sensitive spans"
        data-testid="highlighted-text-surface"
      >
        {segments.length === 0 ? (
          <span className="text-secondary">No text available.</span>
        ) : (
          segments.map((seg) => {
            if (seg.entities.length === 0) {
              return <React.Fragment key={seg.key}>{seg.text}</React.Fragment>;
            }

            const primary = seg.entities[0]!;
            const isOverlap = seg.entities.length > 1;
            const style = getEntityVisualStyle(primary);
            const labels = Array.from(
              new Set(seg.entities.map((e) => formatEntityTypeLabel(e.type))),
            ).join(' + ');

            return (
              <mark
                key={seg.key}
                className={`${style.highlightClass} ${isOverlap ? 'tl-hl-overlap' : ''}`}
                title={`${labels} [${seg.start}:${seg.end}]`}
                aria-label={`${labels}: ${seg.text}`}
                data-entity-categories={labels}
              >
                {seg.text}
                <span className="tl-hl-tag">{labels}</span>
              </mark>
            );
          })
        )}
      </div>

      {showTable && entities.length > 0 && (
        <div className="mt-3">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
            <div className="small fw-semibold text-body">
              Detected Items ({entities.length})
              {invalidEntities.length > 0
                ? ` · ${invalidEntities.length} offset mismatch`
                : validEntities.length < entities.length
                  ? ` · ${validEntities.length} highlighted`
                  : ''}
            </div>
            <div className="btn-list">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={revealAll}
              >
                Reveal all
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={hideAll}
              >
                Mask all
              </button>
            </div>
          </div>

          <div className="table-responsive border rounded bg-white">
            <table
              className="table table-sm table-vcenter card-table mb-0"
              data-testid="entity-table"
            >
              <thead>
                <tr>
                  <th>Entity Type</th>
                  <th>Status</th>
                  <th>Value (Masked)</th>
                  <th className="w-1">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {entities.map((ent) => {
                  const style = getEntityVisualStyle(ent);
                  const statusBadge = getEntityStatusBadge(ent.status);
                  const isRevealed = revealedIds.has(ent.id);
                  const isInvalid = invalidEntities.some((i) => i.id === ent.id);
                  return (
                    <tr key={ent.id}>
                      <td
                        title={`Detector: ${ent.source} (score ${formatScore(ent.detector_score, 2)}), span [${ent.start}, ${ent.end})`}
                      >
                        <div className="d-flex flex-wrap align-items-center gap-1">
                          <span className={`badge ${style.badgeClass}`}>
                            {style.label}
                          </span>
                          {isInvalid && (
                            <span className="badge tl-badge-high">invalid span</span>
                          )}
                        </div>
                        <div className="small text-secondary mt-1">
                          {ent.label}
                          {ent.validation ? ` · ${ent.validation.replace(/_/g, ' ')}` : ''}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                      </td>
                      <td className="font-monospace small text-break">
                        {isRevealed ? (
                          <span data-testid={`entity-revealed-${ent.id}`}>
                            {ent.extracted_text || '—'}
                          </span>
                        ) : (
                          <span
                            className="text-secondary"
                            data-testid={`entity-masked-${ent.id}`}
                          >
                            {ent.masked_value}
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost-secondary d-inline-flex align-items-center gap-1"
                          onClick={() => toggleReveal(ent.id)}
                          aria-label={
                            isRevealed
                              ? `Mask value for ${style.label}`
                              : `Reveal value for ${style.label}`
                          }
                        >
                          {isRevealed ? (
                            <>
                              <IconEyeOff size={14} aria-hidden="true" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <IconEye size={14} aria-hidden="true" />
                              <span>Reveal</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
