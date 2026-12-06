import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  IconActivityHeartbeat,
  IconBook2,
  IconChartBar,
  IconEyeOff,
  IconMenu2,
  IconRefresh,
  IconShieldCheck,
  IconX,
} from '@tabler/icons-react';
import { useTrustLens } from '../state/useTrustLens';

interface RouteMeta {
  path: string;
  label: string;
  subtitle: string;
}

const ROUTES: RouteMeta[] = [
  {
    path: '/',
    label: 'Privacy Analyzer',
    subtitle: 'Check privacy risk, inspect sensitive text, and prepare text for redaction',
  },
  {
    path: '/redact',
    label: 'Redact & Compare',
    subtitle: 'Redact selected identifiers, edit text, and reassess privacy risk',
  },
  {
    path: '/evaluation',
    label: 'Model Evaluation',
    subtitle: 'Measured TrustLens benchmarks compared separately against historical baselines',
  },
  {
    path: '/methodology',
    label: 'About & Methodology',
    subtitle: 'Distillation pipeline, datasets, NIST SP 800-122 safeguards, and limitations',
  },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [statusDetailsOpen, setStatusDetailsOpen] = useState(false);
  const {
    health,
    healthLoading,
    healthWarmingSlow,
    healthError,
    refreshHealth,
    isDevMockMode,
  } = useTrustLens();

  const currentRoute = ROUTES.find((r) => r.path === pathname) ?? ROUTES[0]!;

  const gptossStatus = health?.models?.gptoss_student?.status ?? 'not_loaded';
  const mistralStatus = health?.models?.mistral_student?.status ?? 'not_loaded';
  const gptossReady = gptossStatus === 'loaded';
  const mistralReady = mistralStatus === 'loaded';
  const backendMock = Boolean(health?.mock_mode);

  let statusDotClass = 'bg-secondary';
  let statusText = 'Checking backend...';
  let statusBadgeClass = 'bg-secondary-lt text-secondary';

  if (healthLoading) {
    if (healthWarmingSlow) {
      statusDotClass = 'tl-dot-amber';
      statusText = 'Starting service & loading models...';
      statusBadgeClass = 'tl-badge-medium-lt';
    }
  } else if (healthError || !health) {
    statusDotClass = 'bg-red';
    statusText = 'Backend unavailable';
    statusBadgeClass = 'tl-badge-high-lt';
  } else if (gptossReady && mistralReady) {
    statusDotClass = 'bg-green';
    statusText = 'Both models loaded';
    statusBadgeClass = 'tl-badge-low-lt';
  } else if (gptossReady || mistralReady) {
    statusDotClass = 'tl-dot-amber';
    statusText = 'Partial model availability';
    statusBadgeClass = 'tl-badge-medium-lt';
  } else {
    statusDotClass = 'tl-dot-amber';
    statusText = 'Backend connected (rules-only; models not loaded)';
    statusBadgeClass = 'tl-badge-medium-lt';
  }

  const navItems = [
    { to: '/', label: 'Privacy Analyzer', icon: IconShieldCheck },
    { to: '/redact', label: 'Redact & Compare', icon: IconEyeOff },
    { to: '/evaluation', label: 'Model Evaluation', icon: IconChartBar },
    { to: '/methodology', label: 'About & Methodology', icon: IconBook2 },
  ];

  return (
    <div className="page tl-page-shell">
      <a href="#main-content" className="tl-skip-link">
        Skip to main content
      </a>

      <aside
        className="navbar navbar-vertical navbar-expand-lg tl-sidebar"
        aria-label="Primary navigation"
      >
        <div className="container-fluid">
          <div className="d-flex align-items-center justify-content-between w-100 py-1">
            <NavLink
              to="/"
              className="navbar-brand navbar-brand-autodark d-flex align-items-center gap-2 text-decoration-none px-2"
              onClick={() => setMobileNavOpen(false)}
            >
              <svg
                width="28"
                height="28"
                viewBox="0 0 28 28"
                fill="none"
                aria-hidden="true"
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
              <div>
                <div className="fw-bold text-body fs-3 lh-1">TrustLens</div>
                <div className="text-secondary small mt-1">
                  Privacy-Risk Assessment
                </div>
              </div>
            </NavLink>

            <button
              type="button"
              className="navbar-toggler d-lg-none"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              aria-controls="sidebar-menu"
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              {mobileNavOpen ? <IconX size={20} /> : <IconMenu2 size={20} />}
            </button>
          </div>

          <div
            id="sidebar-menu"
            className={`collapse navbar-collapse ${mobileNavOpen ? 'show' : ''}`}
          >
            <ul className="navbar-nav pt-lg-3 w-100">
              <li className="nav-item px-3 pb-1 text-uppercase text-secondary fw-semibold small">
                Workspace
              </li>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <li className="nav-item" key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        `nav-link d-flex align-items-center gap-2 ${isActive ? 'active' : ''}`
                      }
                      onClick={() => setMobileNavOpen(false)}
                    >
                      <Icon size={18} stroke={1.75} aria-hidden="true" />
                      <span>{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>

            <div className="mt-auto p-3 border-top w-100 small text-secondary">
              <div className="fw-semibold text-body mb-1">
                Trustworthy AI Research Project
              </div>
              <div>Dharmikkumar Mistry — 202511039</div>
              <div>Dhairya Patel — 202511054</div>
              <div className="mt-2 pt-2 border-top text-muted">
                NIST SP 800-122 · Dual DistilBERT
              </div>
            </div>
          </div>
        </div>
      </aside>

      <div className="page-wrapper tl-page-wrapper">
        <header className="navbar navbar-expand-md d-print-none tl-topbar">
          <div className="container-xl d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div className="d-flex align-items-center gap-2">
              <nav aria-label="Breadcrumb">
                <ol className="breadcrumb breadcrumb-arrows mb-0">
                  <li className="breadcrumb-item">
                    <span className="text-secondary">TrustLens</span>
                  </li>
                  <li className="breadcrumb-item active fw-semibold" aria-current="page">
                    {currentRoute.label}
                  </li>
                </ol>
              </nav>
            </div>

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
                  type="button"
                  className={`btn btn-sm ${statusBadgeClass} d-inline-flex align-items-center gap-2`}
                  onClick={() => setStatusDetailsOpen((o) => !o)}
                  aria-expanded={statusDetailsOpen}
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
                    className="card position-absolute end-0 mt-2 shadow-sm"
                    style={{ width: '20rem', zIndex: 1050 }}
                    role="dialog"
                    aria-label="Backend and model status details"
                  >
                    <div className="card-header py-2 d-flex align-items-center justify-content-between">
                      <span className="fw-semibold small d-flex align-items-center gap-1">
                        <IconActivityHeartbeat size={16} />
                        Service &amp; Model Status
                      </span>
                      <button
                        type="button"
                        className="btn-close"
                        aria-label="Close status details"
                        onClick={() => setStatusDetailsOpen(false)}
                      />
                    </div>
                    <div className="card-body p-3 small">
                      {healthError ? (
                        <div className="text-red mb-2">{healthError.message}</div>
                      ) : health ? (
                        <dl className="row mb-0 gy-2">
                          <dt className="col-6 text-secondary">API Status</dt>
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
                          {health.api_version && (
                            <>
                              <dt className="col-6 text-secondary">API Version</dt>
                              <dd className="col-6 text-end mb-0 font-monospace">
                                {health.api_version}
                              </dd>
                            </>
                          )}
                        </dl>
                      ) : (
                        <div className="text-secondary">Loading health status...</div>
                      )}

                      <div className="mt-3 pt-2 border-top d-flex justify-content-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                          onClick={() => void refreshHealth()}
                          disabled={healthLoading}
                        >
                          <IconRefresh size={14} />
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

        <div className="page-header d-print-none mt-3 mb-2">
          <div className="container-xl">
            <div className="row align-items-center">
              <div className="col">
                <h1 className="page-title fs-2 fw-bold text-body mb-1">
                  {currentRoute.label}
                </h1>
                <div className="text-secondary small">{currentRoute.subtitle}</div>
              </div>
            </div>
          </div>
        </div>

        <main id="main-content" className="page-body mt-2">
          <div className="container-xl">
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
                  <strong>Service starting:</strong> Initializing the assessment
                  service and loading classification models. The first request
                  after idle may take up to ~25 seconds.
                </span>
              </div>
            )}
            {children}
          </div>
        </main>

        <footer className="footer footer-transparent d-print-none py-3 mt-4 border-top bg-white">
          <div className="container-xl">
            <div className="row text-center align-items-center flex-row-reverse">
              <div className="col-lg-auto ms-lg-auto">
                <span className="text-secondary small">
                  UI foundation: Tabler (MIT License, Copyright © 2018–2026 The Tabler
                  Authors &amp; Paweł Kuna)
                </span>
              </div>
              <div className="col-12 col-lg-auto mt-2 mt-lg-0">
                <span className="text-secondary small">
                  TrustLens: Interactive Privacy-Risk Assessment for Trustworthy AI ·
                  Stateless in-memory session
                </span>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
};
