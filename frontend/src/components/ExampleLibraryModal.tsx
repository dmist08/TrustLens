import React, { useEffect, useMemo, useState } from 'react';
import { IconCheck, IconSearch, IconX } from '@tabler/icons-react';
import {
  EXAMPLE_CATEGORY_ORDER,
  getExampleCategory,
  groupExamplesByCategory,
} from '../data/demoExamples';
import type { DemoExample } from '../types/api';

interface ExampleLibraryModalProps {
  open: boolean;
  examples: DemoExample[];
  source: 'api' | 'builtin_synthetic_fallback';
  activeId?: string | null;
  onSelect: (example: DemoExample) => void;
  onClose: () => void;
}

export const ExampleLibraryModal: React.FC<ExampleLibraryModalProps> = ({
  open,
  examples,
  source,
  activeId,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return examples.filter((ex) => {
      if (selectedCategory !== 'ALL' && getExampleCategory(ex) !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        ex.title.toLowerCase().includes(q) ||
        ex.description.toLowerCase().includes(q) ||
        ex.text.toLowerCase().includes(q) ||
        ex.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [examples, query, selectedCategory]);

  const grouped = useMemo(() => groupExamplesByCategory(filtered), [filtered]);

  if (!open) return null;

  return (
    <div
      className="tl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="example-library-title"
      data-testid="example-library-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-dialog modal-xl modal-dialog-scrollable mx-auto">
        <div className="modal-content">
          <div className="modal-header">
            <div>
              <h2
                id="example-library-title"
                className="modal-title fs-3 fw-bold"
              >
                Sample Paragraphs ({examples.length})
              </h2>
              <div className="text-secondary small mt-1">
                All paragraphs use synthetic values only. Loading an example fills
                the editor; predictions come live from the backend.
                {source === 'api'
                  ? ' (Source: GET /api/examples)'
                  : ' (Source: bundled synthetic templates)'}
              </div>
            </div>
            <button
              type="button"
              className="btn-close"
              aria-label="Close example library"
              onClick={onClose}
            />
          </div>

          <div className="modal-body">
            <div className="row g-2 mb-3">
              <div className="col-md-7">
                <div className="input-icon">
                  <span className="input-icon-addon">
                    <IconSearch size={16} aria-hidden="true" />
                  </span>
                  <input
                    type="search"
                    className="form-control"
                    placeholder="Filter examples by title, tag, or text..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Search examples"
                  />
                </div>
              </div>
              <div className="col-md-5">
                <select
                  className="form-select"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  aria-label="Filter by category"
                >
                  <option value="ALL">All Categories ({examples.length})</option>
                  {EXAMPLE_CATEGORY_ORDER.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="alert alert-secondary mb-0">
                No sample examples match your filter.
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {grouped.map((group) => (
                  <div key={group.category}>
                    <h3 className="fs-5 fw-semibold text-secondary text-uppercase mb-2">
                      {group.category} ({group.items.length})
                    </h3>
                    <div className="row g-3">
                      {group.items.map((ex) => {
                        const isActive = activeId === ex.id;
                        return (
                          <div className="col-md-6" key={ex.id}>
                            <div
                              className={`card h-100 ${isActive ? 'border-primary' : ''}`}
                            >
                              <div className="card-body d-flex flex-column">
                                <div className="d-flex justify-content-between align-items-start gap-2 mb-1">
                                  <h4 className="card-title fs-4 fw-semibold mb-0">
                                    {ex.title}
                                  </h4>
                                  {isActive && (
                                    <span className="badge bg-green-lt text-green d-inline-flex align-items-center gap-1 flex-shrink-0">
                                      <IconCheck size={12} /> Loaded
                                    </span>
                                  )}
                                </div>
                                <p className="text-secondary small mb-2">
                                  {ex.description}
                                </p>
                                <div
                                  className="border rounded bg-light p-2 font-monospace small mb-2 text-body"
                                  style={{ maxHeight: '5rem', overflowY: 'auto' }}
                                >
                                  {ex.text}
                                </div>
                                <div className="mt-auto pt-2 border-top d-flex justify-content-between align-items-center gap-2">
                                  <div className="small text-secondary text-truncate">
                                    {ex.context.context_note
                                      ? `Note: ${ex.context.context_note}`
                                      : `Focus: ${ex.tags.slice(0, 2).join(', ')}`}
                                  </div>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary flex-shrink-0"
                                    onClick={() => {
                                      onSelect(ex);
                                      onClose();
                                    }}
                                    data-testid={`load-example-${ex.id}`}
                                  >
                                    Load Example
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
              onClick={onClose}
            >
              <IconX size={16} aria-hidden="true" />
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
