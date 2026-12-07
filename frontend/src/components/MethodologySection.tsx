import React, { useCallback, useEffect, useState } from 'react';
import { IconAlertTriangle, IconLock, IconRefresh } from '@tabler/icons-react';
import { fetchMethodology, TrustLensApiError } from '../api/client';
import { useTrustLens } from '../state/useTrustLens';
import type { MethodologyResponse } from '../types/api';

const FALLBACK_METHODOLOGY: MethodologyResponse = {
  pipeline: [
    {
      step: 1,
      name: 'Input validation',
      detail:
        'Up to 10,000 characters; text treated as untrusted data and not intentionally persisted.',
    },
    {
      step: 2,
      name: 'Dual DistilBERT classification',
      detail:
        'Two independent distilbert-base-uncased students distilled from GPT-OSS-120B and Mistral-7B teacher labels.',
    },
    {
      step: 3,
      name: 'PII extraction & NIST-informed rules',
      detail:
        'Presidio + spaCy NER with Luhn/Verhoeff checksums, [value]tag parsing, and deterministic floor rules.',
    },
    {
      step: 4,
      name: 'Redaction & reassessment',
      detail:
        'Selected spans are replaced cleanly and edited text is re-evaluated with the same models and context.',
    },
  ],
  labels: {
    LOW: 'No strong risk indicators found. Not a guarantee of safety.',
    MEDIUM:
      'Limited harm; partial identifiers or contextual details that could identify someone.',
    HIGH: 'Significant harm; direct identifiers combined with financial, health, government-ID, or credential data.',
  },
  nist_factors: [
    {
      id: 'identifiability',
      name: 'Identifiability',
      question:
        'Can the data identify a specific person directly or by linkage?',
    },
    {
      id: 'quantity',
      name: 'Quantity of PII',
      question: 'How many individuals and how many fields are exposed?',
    },
    {
      id: 'sensitivity',
      name: 'Data field sensitivity',
      question: 'How sensitive is each field on its own and in combination?',
    },
    {
      id: 'context_of_use',
      name: 'Context of use',
      question:
        'Could disclosure in this context cause harm (e.g., vulnerable individuals)?',
    },
    {
      id: 'obligation',
      name: 'Obligation to protect confidentiality',
      question: 'Might legal, regulatory, or institutional duties apply?',
    },
    {
      id: 'access_location',
      name: 'Access and location',
      question: 'Who can access the text and how broadly is it shared?',
    },
  ],
  rules: [
    {
      id: 'R-GOVID',
      effect: 'floor_high',
      trigger: 'Confirmed government-issued identifier',
    },
    {
      id: 'R-FIN',
      effect: 'floor_high',
      trigger: 'Confirmed payment card, bank account, routing, or salary data',
    },
    {
      id: 'R-CRED',
      effect: 'floor_high',
      trigger: 'Apparent password, PIN, API key, or session token',
    },
    {
      id: 'R-HEALTH',
      effect: 'floor_high',
      trigger: 'Medical record ID or health info linked to an identifiable person',
    },
    {
      id: 'R-ID-LINK',
      effect: 'floor_medium',
      trigger: 'Name together with a direct contact or institutional identifier',
    },
  ],
  decision_policy: {
    summary:
      'Uses mean probability across both DistilBERT students when they disagree, then applies evidence-based protective floor rules (which can raise but never lower the risk level).',
  },
  limitations: [
    'Teacher labels contain substantial disagreement (~35% inter-teacher agreement on shared training items).',
    'The 250-sample human evaluation set is class-imbalanced (149 LOW / 56 MEDIUM / 45 HIGH), giving wide confidence intervals on HIGH recall.',
    'Nemotron training data uses inline [value]tag markup whereas real inputs are normally untagged (partially mitigated via untagged augmentation).',
    'DistilBERT softmax scores are uncalibrated outputs, not calibrated probabilities of correctness.',
    'Designed for English text; identifier-dense English text can also trigger false non-English warnings.',
    'Automated redaction does not guarantee anonymity, privacy, or legal compliance.',
  ],
  privacy: [
    'Submitted text is processed in memory and not intentionally persisted by the application.',
    'No external LLM API receives user text at inference time.',
    'Hosting-provider infrastructure retention has not been independently verified; use synthetic text only.',
  ],
};

const DATASETS = [
  {
    name: 'nvidia/Nemotron-PII',
    role: 'Tagged synthetic PII distillation corpus',
    size: '4,500 sampled rows',
  },
  {
    name: 'Enron Email Dataset',
    role: 'Enterprise email correspondence corpus',
    size: '4,000 sampled rows',
  },
  {
    name: 'WNUT-17',
    role: 'Noisy social media posts',
    size: '1,500 sampled rows',
  },
  {
    name: 'Human Privacy Survey',
    role: 'Human-annotated evaluation set (149 LOW / 56 MEDIUM / 45 HIGH)',
    size: '250 items',
  },
];

const TEACHERS_INFO = [
  {
    key: 'gptoss_student' as const,
    teacher: 'GPT-OSS-120B (Teacher)',
    details:
      'DistilBERT student trained on GPT-OSS-120B teacher labels across held-out splits with untagged Nemotron augmentation.',
  },
  {
    key: 'mistral_student' as const,
    teacher: 'Mistral-7B (Teacher)',
    details:
      'DistilBERT student trained on Mistral-7B teacher labels across held-out splits with untagged Nemotron augmentation.',
  },
];

function formatPolicyValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (
    typeof val === 'string' ||
    typeof val === 'number' ||
    typeof val === 'boolean'
  ) {
    return String(val);
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    if (typeof obj.name === 'string') {
      const weights =
        obj.weights && typeof obj.weights === 'object'
          ? Object.entries(obj.weights as Record<string, unknown>)
              .map(([k, w]) => `${k.replace('_student', '')}: ${w}`)
              .join(', ')
          : '';
      const criterion =
        typeof obj.selected_on === 'string'
          ? ` (selected on ${obj.selected_on})`
          : '';
      return `${obj.name}${weights ? ` [${weights}]` : ''}${criterion}`;
    }
    return Object.entries(obj)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(', ');
  }
  return String(val);
}

interface MethodologySectionProps {
  enabled?: boolean;
}

export const MethodologySection: React.FC<MethodologySectionProps> = ({
  enabled = true,
}) => {
  const { health } = useTrustLens();
  const [apiData, setApiData] =
    useState<MethodologyResponse>(FALLBACK_METHODOLOGY);
  const [source, setSource] = useState<'api' | 'verified_static'>(
    'verified_static',
  );
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const settledRef = React.useRef(false);

  const loadMethodology = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setApiNotice(null);
    try {
      const res = await fetchMethodology(signal);
      settledRef.current = true;
      if (res && Array.isArray(res.pipeline)) {
        setApiData(res);
        setSource('api');
      }
    } catch (err) {
      if (err instanceof TrustLensApiError && err.info.isAborted) return;
      settledRef.current = true;
      setSource('verified_static');
      setApiNotice(
        'GET /api/methodology is currently unavailable; showing bundled project summary.',
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled || settledRef.current) return;
    const controller = new AbortController();
    void loadMethodology(controller.signal);
    return () => controller.abort();
  }, [enabled, loadMethodology]);

  if (!enabled) return null;

  const policy = apiData.decision_policy ?? {};
  const policyLines: Array<{ label: string; text: string }> = [];
  if (policy.model_combination) {
    policyLines.push({
      label: 'Model combination',
      text: formatPolicyValue(policy.model_combination),
    });
  }
  if (typeof policy.floors === 'string') {
    policyLines.push({ label: 'Protective floors', text: policy.floors });
  }
  if (typeof policy.context_note === 'string') {
    policyLines.push({
      label: 'Context note handling',
      text: policy.context_note,
    });
  }
  if (typeof policy.not_official === 'string') {
    policyLines.push({
      label: 'Regulatory scope',
      text: policy.not_official,
    });
  }
  if (policyLines.length === 0 && typeof policy.summary === 'string') {
    policyLines.push({ label: 'Policy', text: policy.summary });
  }

  return (
    <div
      className="d-flex flex-column gap-3"
      data-testid="methodology-content"
    >
      {apiNotice && (
        <div className="alert alert-secondary mb-0 py-2 px-3 small d-flex justify-content-between align-items-center flex-wrap gap-2">
          <span>{apiNotice}</span>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
            onClick={() => void loadMethodology()}
            disabled={loading}
          >
            <IconRefresh size={14} />
            Retry
          </button>
        </div>
      )}

      {/* Research Problem & Contributions */}
      <div className="border rounded p-3 bg-white">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
          <div>
            <h3 className="fs-4 fw-bold mb-1">
              Research Problem &amp; TrustLens Architecture
            </h3>
            <div className="text-secondary small">
              Dharmikkumar Mistry (202511039) · Dhairya Patel (202511054) ·
              Dhirubhai Ambani University
            </div>
          </div>
          <span className="badge bg-blue-lt text-blue">
            {source === 'api'
              ? 'Source: GET /api/methodology'
              : 'Bundled Summary'}
          </span>
        </div>

        <p className="text-body small mb-3">
          People often paste emails, health notes, or records into external tools
          without noticing sensitive personal identifiers. Extending prior
          LLM-as-a-Judge distillation research, TrustLens pairs two distilled
          DistilBERT classifiers with local PII span detection, deterministic
          NIST SP 800-122 §3.2 floor rules, model-disagreement review flags, and
          inline redaction with reassessment.
        </p>

        {/* Compact 4-stage architecture flow */}
        <div
          className="tl-arch-grid small mb-3"
          aria-label="TrustLens assessment pipeline diagram"
        >
          <div className="tl-arch-node">
            <div className="fw-semibold text-primary mb-1">
              1. Input &amp; Context
            </div>
            <div className="text-secondary">
              Validate ≤10k chars; isolate context notes &amp; prompt-injection
              phrases as plain data.
            </div>
          </div>
          <div className="tl-arch-node">
            <div className="fw-semibold text-primary mb-1">
              2. Students + PII Scan
            </div>
            <div className="text-secondary">
              Run GPT-OSS &amp; Mistral DistilBERT students + Presidio/spaCy
              &amp; checksums (UTF-16 offsets).
            </div>
          </div>
          <div className="tl-arch-node">
            <div className="fw-semibold text-primary mb-1">
              3. Policy &amp; Safeguards
            </div>
            <div className="text-secondary">
              Mean probability on disagreement; NIST-informed rules can raise
              (never lower) risk and flag review.
            </div>
          </div>
          <div className="tl-arch-node">
            <div className="fw-semibold text-primary mb-1">
              4. Redact &amp; Reassess
            </div>
            <div className="text-secondary">
              Mask or edit spans, compare original vs. edited text with the same
              models and context.
            </div>
          </div>
        </div>

        <div className="row g-3 small">
          <div className="col-md-6">
            <div className="border rounded p-2 bg-light h-100">
              <div className="fw-semibold mb-1">Prior Research Foundation</div>
              <ul className="mb-0 ps-3 text-secondary">
                <li>
                  LLM-as-a-Judge annotations from GPT-OSS-120B and Mistral-7B
                  across 10,000 samples.
                </li>
                <li>
                  DistilBERT distillation evaluated on a 250-item human privacy
                  rating survey.
                </li>
              </ul>
            </div>
          </div>
          <div className="col-md-6">
            <div className="border rounded p-2 bg-light h-100">
              <div className="fw-semibold mb-1">TrustLens Additions</div>
              <ul className="mb-0 ps-3 text-secondary">
                <li>
                  Side-by-side dual students tracking disagreement and mandatory
                  manual review escalation.
                </li>
                <li>
                  Untagged-copy Nemotron augmentation, deterministic NIST-informed
                  floor rules, and inline Redact &amp; Reassess.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Datasets & Models */}
      <div className="border rounded p-3 bg-white">
        <h3 className="fs-4 fw-semibold mb-2">
          Three Datasets, Human Survey &amp; Dual Students
        </h3>
        <div className="table-responsive border rounded mb-3">
          <table className="table table-sm table-vcenter card-table mb-0 small">
            <thead>
              <tr>
                <th>Dataset</th>
                <th>Role</th>
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              {DATASETS.map((ds) => (
                <tr key={ds.name}>
                  <td className="fw-semibold">{ds.name}</td>
                  <td className="text-secondary">{ds.role}</td>
                  <td className="font-monospace text-nowrap">{ds.size}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="row g-3 small mb-2">
          {TEACHERS_INFO.map((item) => {
            const liveModel = health?.models?.[item.key];
            const versionLabel = liveModel?.version
              ? `Active model version: ${liveModel.version}`
              : 'Architecture: DistilBERT (distilbert-base-uncased)';
            return (
              <div className="col-md-6" key={item.key}>
                <div className="border rounded p-2 bg-light h-100">
                  <div className="fw-semibold">{item.teacher}</div>
                  <div className="font-monospace text-primary my-1">
                    {versionLabel}
                  </div>
                  <div className="text-secondary">{item.details}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-top small">
          <span className="fw-semibold me-2">Risk Levels:</span>
          {Object.entries(apiData.labels).map(([k, desc]) => (
            <span key={k} className="me-3 text-secondary">
              <strong className="text-body">{k}:</strong> {desc}
            </span>
          ))}
        </div>
      </div>

      {/* Full Pipeline Table */}
      <div className="border rounded bg-white">
        <div className="p-3 border-bottom">
          <h3 className="fs-4 fw-semibold mb-0">
            End-to-End Pipeline ({apiData.pipeline.length} Stages)
          </h3>
        </div>
        <div className="table-responsive">
          <table className="table table-sm table-vcenter card-table mb-0 small">
            <thead>
              <tr>
                <th className="w-1">Step</th>
                <th>Stage</th>
                <th>Behavior</th>
              </tr>
            </thead>
            <tbody>
              {apiData.pipeline.map((step, idx) => (
                <tr key={idx}>
                  <td className="font-monospace fw-semibold text-secondary">
                    {String(step.stage ?? step.step ?? idx + 1)}
                  </td>
                  <td className="fw-semibold text-nowrap">
                    {String(step.title ?? step.name ?? '')}
                  </td>
                  <td className="text-secondary">
                    {String(step.details ?? step.detail ?? step.description ?? '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* NIST Factors & Rules */}
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="border rounded bg-white h-100">
            <div className="p-3 border-bottom">
              <h3 className="fs-4 fw-semibold mb-0">
                NIST SP 800-122 §3.2 Factors
              </h3>
            </div>
            <div className="table-responsive">
              <table className="table table-sm table-vcenter card-table mb-0 small">
                <tbody>
                  {apiData.nist_factors.map((f, idx) => (
                    <tr key={String(f.id ?? idx)}>
                      <td className="fw-semibold text-nowrap">
                        {String(f.name ?? f.id ?? `Factor ${idx + 1}`)}
                      </td>
                      <td className="text-secondary">
                        {String(f.description ?? f.question ?? '')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="border rounded bg-white p-3 h-100 small">
            <h3 className="fs-4 fw-semibold mb-2">
              Protective Guardrails &amp; Decision Policy
            </h3>
            <ul className="ps-3 mb-3">
              {apiData.rules.map((r, idx) => (
                <li key={String(r.id ?? idx)} className="mb-1">
                  <code>{String(r.id ?? '')}</code>{' '}
                  <span className="badge bg-light text-secondary border me-1">
                    {String(r.effect ?? 'note')}
                  </span>
                  <span className="text-secondary">
                    {String(r.description ?? r.trigger ?? '')}
                  </span>
                </li>
              ))}
            </ul>

            <div className="border-top pt-2">
              <div className="fw-semibold mb-1">Decision Policy Summary</div>
              <ul className="mb-0 ps-3 text-secondary">
                {policyLines.map((line) => (
                  <li key={line.label} className="mb-1">
                    <strong className="text-body">{line.label}:</strong>{' '}
                    {line.text}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Limitations, Data Handling & References */}
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="border rounded bg-white p-3 h-100 small">
            <h3 className="fs-4 fw-semibold mb-2 d-flex align-items-center gap-2">
              <IconAlertTriangle
                size={16}
                className="tl-text-amber"
                aria-hidden="true"
              />
              Research Limitations
            </h3>
            <ul className="mb-0 ps-3 text-secondary">
              {apiData.limitations.map((lim, idx) => (
                <li key={idx} className="mb-1">
                  {lim}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="border rounded bg-white p-3 h-100 small">
            <h3 className="fs-4 fw-semibold mb-2 d-flex align-items-center gap-2">
              <IconLock size={16} className="text-primary" aria-hidden="true" />
              Data Handling &amp; References
            </h3>
            <ul className="ps-3 mb-3 text-secondary">
              {apiData.privacy.map((item, idx) => (
                <li key={idx} className="mb-1">
                  {item}
                </li>
              ))}
            </ul>
            <div className="border-top pt-2 text-secondary">
              <div className="fw-semibold text-body mb-1">References</div>
              <ul className="mb-0 ps-3">
                <li>
                  Original research:{' '}
                  <a
                    href="https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Privacy-Risk-Classification-using-LLM-as-a-Judge
                  </a>
                  .
                </li>
                <li>
                  McCallister, Grance, Scarfone — NIST SP 800-122, Guide to
                  Protecting the Confidentiality of PII (§3.2).
                </li>
                <li>
                  Sanh et al. (2019) — DistilBERT: a distilled version of BERT.
                </li>
                <li>
                  Corpora: nvidia/Nemotron-PII, Enron Email Dataset, WNUT-17,
                  250-item Human Privacy Survey.
                </li>
                <li>
                  UI: Tabler v1.8.1, Tabler Icons React &amp; Chart.js (MIT
                  License).
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
