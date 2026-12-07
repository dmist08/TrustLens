import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconActivityHeartbeat, IconRefresh } from '@tabler/icons-react';
import { useTrustLens } from '../state/useTrustLens';

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [statusDetailsOpen, setStatusDetailsOpen] = useState(false);
  const statusButtonRef = useRef<HTMLButtonElement | null>(null);
  const {
    health,
    healthLoading,
    healthWarmingSlow,
    healthError,
    refreshHealth,
    isDevMockMode,
  } = useTrustLens();

  useEffect(() => {
    if (!statusDetailsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatusDetailsOpen(false);
        statusButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [statusDetailsOpen]);

  const gptossStatus = health?.models?.gptoss_student?.status ?? 'not_loaded';
  const mistralStatus = health?.models?.mistral_student?.status ?? 'not_loaded';
  const gptossReady = gptossStatus === 'loaded';
  const mistralReady = mistralStatus === 'loaded';
  const backendMock = Boolean(health?.mock_mode);

  let statusDotClass = 'bg-secondary';
  let statusText = 'Checking service...';
  let statusBadgeClass = 'bg-secondary-lt text-secondary';

  if (healthLoading) {
    if (healthWarmingSlow) {
      statusDotClass = 'tl-dot-amber';
      statusText = 'Starting service...';
      statusBadgeClass = 'tl-badge-medium-lt';
    }
  } else if (healthError || !health) {
    statusDotClass = 'bg-red';
    statusText = 'Service unavailable';
    statusBadgeClass = 'tl-badge-high-lt';
  } else if (gptossReady && mistralReady) {
    statusDotClass = 'bg-green';
    statusText = 'Ready (2 models)';
    statusBadgeClass = 'tl-badge-low-lt';
  } else if (gptossReady || mistralReady) {
    statusDotClass = 'tl-dot-amber';
    statusText = 'Partial model availability';
    statusBadgeClass = 'tl-badge-medium-lt';
  } else {
    statusDotClass = 'tl-dot-amber';
    statusText = 'Unavailable (rules-only)';
    statusBadgeClass = 'tl-badge-medium-lt';
  }

  return (
    <div className="tl-shell">
      <a href="#main-content" className="tl-skip-link">
        Skip to main content
      </a>

      <header className="tl-header py-2 d-print-none">
        <div className="tl-container d-flex flex-wrap align-items-center justify-content-between gap-2">
          <Link
            to="/"
            className="d-flex align-items-center gap-2 text-decoration-none min-w-0"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="flex-shrink-0"
            >
              <rect x="2" y="2" width="24" height="24" rx="4" fill="#0054a6" />
              <path
                d="M14 6.5L20 9.2V14.1C20 17.8 17.4 20.9 14 22C10.6 20.9 8 17.8 8 14.1V9.2L14 6.5Z"
                stroke="#ffffff"
                strokeWidth="1.75"
                fill="none"
              />
              <circle cx="14" cy="13.8" r="2.2" fill="#ffffff" />
            </svg>
            <div className="min-w-0">
              <span className="fw-bold text-body fs-3 lh-1 d-inline-block">
                TrustLens
              </span>
              <span className="text-secondary small ms-2 d-none d-sm-inline">
                Privacy-Risk Assessment
              </span>
            </div>
          </Link>

          <div className="d-flex align-items-center gap-2 flex-wrap">
            {(isDevMockMode || backendMock) && (
              <span
                className="badge tl-badge-medium-lt fw-semibold"
                data-testid="dev-mock-badge"
              >
                {isDevMockMode ? 'DEV MOCK MODE' : 'SERVER MOCK MODE'}
              </span>
            )}

            <div className="position-relative">
              <button
                ref={statusButtonRef}
                type="button"
                className={`btn btn-sm ${statusBadgeClass} d-inline-flex align-items-center gap-2`}
                onClick={() => setStatusDetailsOpen((o) => !o)}
                aria-expanded={statusDetailsOpen}
                aria-haspopup="dialog"
                data-testid="backend-status-button"
              >
                <span
                  className={`status-dot ${statusDotClass}`}
                  aria-hidden="true"
                />
                <span>{statusText}</span>
              </button>

              {statusDetailsOpen && (
                <div
                  className="card position-absolute end-0 mt-2 shadow-sm tl-status-popover"
                  role="dialog"
                  aria-label="Service and model readiness details"
                >
                  <div className="card-header py-2 d-flex align-items-center justify-content-between">
                    <span className="fw-semibold small d-flex align-items-center gap-1">
                      <IconActivityHeartbeat size={16} aria-hidden="true" />
                      Service Readiness
                    </span>
                    <button
                      type="button"
                      className="btn-close"
                      aria-label="Close status details"
                      onClick={() => {
                        setStatusDetailsOpen(false);
                        statusButtonRef.current?.focus();
                      }}
                    />
                  </div>
                  <div className="card-body p-3 small">
                    {healthError ? (
                      <div className="text-red mb-2">{healthError.message}</div>
                    ) : health ? (
                      <dl className="row mb-0 gy-2">
                        <dt className="col-6 text-secondary">Service Status</dt>
                        <dd className="col-6 text-end mb-0 fw-medium">
                          {health.status}
                        </dd>
                        <dt className="col-6 text-secondary">GPT-OSS Student</dt>
                        <dd className="col-6 text-end mb-0">
                          <span
                            className={`badge ${
                              gptossReady ? 'tl-badge-low-lt' : 'tl-badge-high-lt'
                            }`}
                          >
                            {gptossStatus}
                          </span>
                        </dd>
                        <dt className="col-6 text-secondary">Mistral Student</dt>
                        <dd className="col-6 text-end mb-0">
                          <span
                            className={`badge ${
                              mistralReady ? 'tl-badge-low-lt' : 'tl-badge-high-lt'
                            }`}
                          >
                            {mistralStatus}
                          </span>
                        </dd>
                        <dt className="col-6 text-secondary">PII Detector</dt>
                        <dd className="col-6 text-end mb-0">
                          <span className="badge bg-azure-lt text-azure border">
                            {health.pii_detector?.status ?? 'unknown'}
                          </span>
                        </dd>
                      </dl>
                    ) : (
                      <div className="text-secondary">
                        Checking service readiness...
                      </div>
                    )}

                    <div className="mt-3 pt-2 border-top d-flex justify-content-end">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                        onClick={() => void refreshHealth()}
                        disabled={healthLoading}
                      >
                        <IconRefresh size={14} aria-hidden="true" />
                        Refresh
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-grow-1 py-4">
        <div className="tl-container">
          {healthLoading && healthWarmingSlow && (
            <div
              className="alert alert-info mb-3 py-2 px-3 small d-flex align-items-center gap-2"
              role="status"
              data-testid="service-starting-banner"
            >
              <span
                className="spinner-border spinner-border-sm flex-shrink-0"
                role="status"
                aria-hidden="true"
              />
              <span>
                <strong>Service starting:</strong> Loading classification models.
                The first request after idle may take 15–25 seconds.
              </span>
            </div>
          )}
          {children}
        </div>
      </main>

      <footer className="bg-white border-top py-3 mt-4 d-print-none">
        <div className="tl-container small text-secondary">
          <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2">
            <div>
              <strong className="text-body">
                TrustLens — Trustworthy AI Course Project
              </strong>{' '}
              · Dhirubhai Ambani University
            </div>
            <div>
              GitHub:{' '}
              <a
                href="https://github.com/dmist08/TrustLens"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary text-break"
              >
                https://github.com/dmist08/TrustLens
              </a>
            </div>
          </div>
          <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mt-1">
            <div>
              Dharmikkumar Mistry — 202511039 · Dhairya Patel — 202511054
            </div>
            <div>
              Extends{' '}
              <a
                href="https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge"
                target="_blank"
                rel="noopener noreferrer"
                className="text-secondary text-decoration-underline"
              >
                Privacy Risk Classification using LLM as-a-judge
              </a>{' '}
              · UI: Tabler &amp; Chart.js (MIT License)
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
