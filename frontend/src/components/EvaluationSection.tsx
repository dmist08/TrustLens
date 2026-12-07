import React, { useCallback, useEffect, useState } from 'react';
import {
  IconAlertCircle,
  IconChevronDown,
  IconChevronRight,
  IconHistory,
  IconRefresh,
  IconScale,
} from '@tabler/icons-react';
import { fetchMetrics, TrustLensApiError } from '../api/client';
import type {
  ClassMetrics,
  ConfusionMatrixData,
  MetricBlock,
  MetricsResponse,
  MetricsSection,
  RiskLevel,
} from '../types/api';
import { formatPercent, getProvenanceBadge } from '../utils/formatting';
import { BarComparisonChart } from './BarComparisonChart';

const CLASSES: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH'];

const SYSTEM_LABELS: Record<string, string> = {
  trustlens_final: 'TrustLens Final (Models + Rules)',
  combined_policy: 'Combined Student Policy (mean_probability)',
  mistral_student: 'Mistral-7B DistilBERT Student',
  gptoss_student: 'GPT-OSS-120B DistilBERT Student',
  rules_only_baseline: 'Rules-Only Baseline',
  teacher_gptoss: 'GPT-OSS-120B Teacher',
  teacher_mistral: 'Mistral-7B Teacher',
  student_gptoss: 'Historical GPT-OSS Student',
  student_mistral: 'Historical Mistral Student',
};

const MEASURED_SYSTEM_ORDER = [
  'trustlens_final',
  'combined_policy',
  'mistral_student',
  'gptoss_student',
  'rules_only_baseline',
];

const MEASURED_SECTION_PRIORITY: Record<string, number> = {
  human_eval_systems: 1,
  validation_systems: 2,
  policy_selection: 3,
  policy_review: 4,
  measured_students: 5,
  functional_suite: 99,
};

const ProvenanceTag: React.FC<{ provenance: string }> = ({ provenance }) => {
  const badge = getProvenanceBadge(provenance);
  return <span className={`badge ${badge.className}`}>{badge.label}</span>;
};

interface NormalizedSystemRow {
  key: string;
  name: string;
  split: string;
  provenance: string;
  status: string;
  accuracy: number | null;
  macroF1: number | null;
  weightedF1: number | null;
  highRecall: number | null;
  highFalseNegatives: number | null;
  highPredictedLow: number | null;
  n: number | null;
  perClass: Partial<Record<RiskLevel, ClassMetrics>> | null;
  confusionMatrix: ConfusionMatrixData | null;
  extraNote: string | null;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function numOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function deriveClassCounts(
  row: NormalizedSystemRow | undefined,
): { total: number; counts: Record<RiskLevel, number> } | null {
  if (!row) return null;

  if (row.perClass) {
    const low = row.perClass.LOW?.support ?? null;
    const med = row.perClass.MEDIUM?.support ?? null;
    const high = row.perClass.HIGH?.support ?? null;
    if (low !== null && med !== null && high !== null) {
      return {
        total: low + med + high,
        counts: { LOW: low, MEDIUM: med, HIGH: high },
      };
    }
  }

  const cm = row.confusionMatrix;
  if (cm && Array.isArray(cm.labels) && Array.isArray(cm.matrix)) {
    const counts: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 0, HIGH: 0 };
    let total = 0;
    cm.labels.forEach((lbl, rIdx) => {
      const rowVals = cm.matrix[rIdx];
      if (!Array.isArray(rowVals)) return;
      const sum = rowVals.reduce(
        (acc, v) => acc + (typeof v === 'number' ? v : 0),
        0,
      );
      if (lbl === 'LOW' || lbl === 'MEDIUM' || lbl === 'HIGH') {
        counts[lbl] = sum;
        total += sum;
      }
    });
    if (total > 0) return { total, counts };
  }

  return null;
}

function getConfusionCell(
  cm: ConfusionMatrixData | null,
  trueLabel: RiskLevel,
  predLabel: RiskLevel,
): number | null {
  if (!cm) return null;
  const rIdx = cm.labels.indexOf(trueLabel);
  const cIdx = cm.labels.indexOf(predLabel);
  if (rIdx < 0 || cIdx < 0) return null;
  const val = cm.matrix[rIdx]?.[cIdx];
  return typeof val === 'number' ? val : null;
}

function extractSystemsFromDict(
  rawSystems: unknown,
  provenance: string,
  defaultSplit: string,
  preferredOrder?: string[],
): NormalizedSystemRow[] {
  const dict = asRecord(rawSystems);
  if (!dict) return [];
  const keys = preferredOrder
    ? [
        ...preferredOrder.filter((k) => k in dict),
        ...Object.keys(dict).filter((k) => !preferredOrder.includes(k)),
      ]
    : Object.keys(dict);

  return keys.map((key) => {
    const item = asRecord(dict[key]) ?? {};
    const perClass = asRecord(item.per_class) as
      | Partial<Record<RiskLevel, ClassMetrics>>
      | null;
    const perClassRecall = asRecord(item.per_class_recall);
    const highRecall =
      numOrNull(perClass?.HIGH?.recall) ??
      numOrNull(perClassRecall?.HIGH) ??
      numOrNull(item.HIGH_recall);

    const cmRaw = asRecord(item.confusion_matrix);
    const confusionMatrix: ConfusionMatrixData | null =
      cmRaw && Array.isArray(cmRaw.labels) && Array.isArray(cmRaw.matrix)
        ? {
            labels: cmRaw.labels as RiskLevel[],
            matrix: cmRaw.matrix as number[][],
          }
        : null;

    const details: string[] = [];
    if (typeof item.model_agreement_rate === 'number') {
      details.push(
        `Agreement: ${formatPercent(item.model_agreement_rate)} (acc ${formatPercent(numOrNull(item.accuracy_when_agree))} agree / ${formatPercent(numOrNull(item.accuracy_when_disagree))} disagree)`,
      );
    }
    if (typeof item.rule_raised_count === 'number') {
      details.push(`Rules raised risk: ${item.rule_raised_count} text(s)`);
    }
    if (item.matches_paper_within_0_005 === true) {
      details.push('Matches paper table within 0.005');
    }

    return {
      key,
      name: SYSTEM_LABELS[key] ?? key,
      split: defaultSplit,
      provenance,
      status: 'available',
      accuracy: numOrNull(item.accuracy),
      macroF1: numOrNull(item.macro_f1),
      weightedF1: numOrNull(item.weighted_f1),
      highRecall,
      highFalseNegatives: numOrNull(item.high_false_negatives),
      highPredictedLow: numOrNull(item.high_predicted_low),
      n: numOrNull(item.n),
      perClass,
      confusionMatrix,
      extraNote: details.length > 0 ? details.join(' · ') : null,
    };
  });
}

function normalizeLegacyBlocks(
  models: MetricBlock[],
  fallbackProvenance: string,
): NormalizedSystemRow[] {
  return models.map((m, idx) => {
    const prov = m.provenance ?? fallbackProvenance;
    const pending =
      m.status === 'pending' ||
      prov === 'incomplete' ||
      (m.accuracy == null && m.macro_f1 == null);
    return {
      key: m.model_id ?? m.name ?? `model_${idx}`,
      name: m.name ?? m.model_id ?? `Model ${idx + 1}`,
      split: m.split ?? '—',
      provenance: prov,
      status: pending ? 'pending' : 'available',
      accuracy: m.accuracy ?? null,
      macroF1: m.macro_f1 ?? null,
      weightedF1: m.weighted_f1 ?? null,
      highRecall: m.per_class?.HIGH?.recall ?? null,
      highFalseNegatives: m.high_false_negatives ?? null,
      highPredictedLow: null,
      n: m.n ?? null,
      perClass: m.per_class ?? null,
      confusionMatrix: m.confusion_matrix ?? null,
      extraNote: m.notes ?? null,
    };
  });
}

const SystemComparisonTable: React.FC<{
  rows: NormalizedSystemRow[];
  showSplit?: boolean;
  testId: string;
}> = ({ rows, showSplit = false, testId }) => {
  if (rows.length === 0) return null;

  return (
    <div className="table-responsive border rounded bg-white" data-testid={testId}>
      <table className="table table-sm table-vcenter card-table mb-0">
        <thead>
          <tr>
            <th>System / Model</th>
            {showSplit && <th>Split</th>}
            <th>Source</th>
            <th className="text-end">Accuracy</th>
            <th className="text-end">Macro-F1</th>
            <th className="text-end">Weighted-F1</th>
            <th className="text-end">HIGH Recall</th>
            <th className="text-end">HIGH FN</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const pending =
              r.status === 'pending' || r.provenance === 'incomplete';
            return (
              <tr key={r.key}>
                <td>
                  <div className="fw-semibold">{r.name}</div>
                  {r.extraNote && (
                    <div className="small text-secondary">{r.extraNote}</div>
                  )}
                </td>
                {showSplit && (
                  <td className="small text-secondary">{r.split}</td>
                )}
                <td>
                  <ProvenanceTag provenance={r.provenance} />
                </td>
                <td className="text-end font-monospace">
                  {pending
                    ? 'Evaluation pending'
                    : r.accuracy !== null
                      ? formatPercent(r.accuracy)
                      : 'Not reported'}
                </td>
                <td className="text-end font-monospace">
                  {pending
                    ? 'Evaluation pending'
                    : r.macroF1 !== null
                      ? formatPercent(r.macroF1)
                      : 'Not reported'}
                </td>
                <td className="text-end font-monospace">
                  {pending
                    ? 'Evaluation pending'
                    : r.weightedF1 !== null
                      ? formatPercent(r.weightedF1)
                      : 'Not reported'}
                </td>
                <td className="text-end font-monospace">
                  {pending
                    ? 'Evaluation pending'
                    : r.highRecall !== null
                      ? formatPercent(r.highRecall)
                      : 'Not reported'}
                </td>
                <td className="text-end font-monospace">
                  {r.highFalseNegatives ?? '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

const ConfusionCard: React.FC<{ row: NormalizedSystemRow }> = ({ row }) => {
  if (!row.perClass && !row.confusionMatrix) return null;

  return (
    <div className="border rounded bg-white p-3 h-100">
      <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
        <div>
          <div className="fw-semibold">{row.name}</div>
          <div className="small text-secondary">
            {row.n ? `n = ${row.n}` : row.split}
            {row.highFalseNegatives !== null
              ? ` · HIGH missed: ${row.highFalseNegatives}`
              : ''}
          </div>
        </div>
        <ProvenanceTag provenance={row.provenance} />
      </div>

      {row.perClass && (
        <div className="table-responsive mb-2">
          <table className="table table-sm table-bordered mb-0 small">
            <thead>
              <tr>
                <th>Class</th>
                <th className="text-end">Prec.</th>
                <th className="text-end">Recall</th>
                <th className="text-end">F1</th>
                <th className="text-end">n</th>
              </tr>
            </thead>
            <tbody>
              {CLASSES.map((cls) => {
                const c = row.perClass?.[cls];
                return (
                  <tr key={cls}>
                    <td className="fw-semibold">{cls}</td>
                    <td className="text-end font-monospace">
                      {c ? formatPercent(c.precision) : '—'}
                    </td>
                    <td className="text-end font-monospace">
                      {c ? formatPercent(c.recall) : '—'}
                    </td>
                    <td className="text-end font-monospace">
                      {c ? formatPercent(c.f1) : '—'}
                    </td>
                    <td className="text-end font-monospace">
                      {c?.support ?? '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {row.confusionMatrix && (
        <div>
          <div className="small fw-semibold mb-1">
            Confusion Matrix (rows = true, cols = pred)
          </div>
          <div className="table-responsive">
            <table className="table table-sm table-bordered tl-cm-table mb-0 small">
              <thead>
                <tr>
                  <th className="bg-light">T \ P</th>
                  {row.confusionMatrix.labels.map((lbl) => (
                    <th key={lbl} className="bg-light">
                      {lbl}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {row.confusionMatrix.matrix.map((vals, rIdx) => (
                  <tr key={rIdx}>
                    <th className="bg-light">
                      {row.confusionMatrix?.labels[rIdx] ?? rIdx}
                    </th>
                    {vals.map((val, cIdx) => (
                      <td
                        key={cIdx}
                        className={rIdx === cIdx ? 'bg-blue-lt fw-bold' : ''}
                      >
                        {val}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

interface EvaluationSectionProps {
  enabled?: boolean;
}

export const EvaluationSection: React.FC<EvaluationSectionProps> = ({
  enabled = true,
}) => {
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [policyCandidatesOpen, setPolicyCandidatesOpen] = useState(false);
  const [trainingDetailsOpen, setTrainingDetailsOpen] = useState(false);
  const settledRef = React.useRef(false);

  const loadMetrics = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMetrics(signal);
      settledRef.current = true;
      setMetrics(data);
    } catch (err) {
      if (err instanceof TrustLensApiError && err.info.isAborted) return;
      settledRef.current = true;
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to retrieve evaluation metrics from GET /api/metrics.',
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
    void loadMetrics(controller.signal);
    return () => controller.abort();
  }, [enabled, loadMetrics]);

  if (!enabled) return null;

  if (loading && !metrics) {
    return (
      <div className="py-4 text-center" data-testid="evaluation-loading">
        <div className="spinner-border text-primary mb-2" role="status" />
        <div className="small text-secondary">
          Loading evaluation metrics from GET /api/metrics...
        </div>
      </div>
    );
  }

  if (error || !metrics) {
    return (
      <div
        className="alert alert-danger mb-0"
        role="alert"
        data-testid="evaluation-error"
      >
        <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
          <div>
            <h3 className="alert-title fs-4 mb-1">
              Evaluation Metrics Unavailable
            </h3>
            <div className="small">
              {error ||
                'GET /api/metrics did not return evaluation data. TrustLens does not fabricate placeholder metrics.'}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
            onClick={() => void loadMetrics()}
          >
            <IconRefresh size={14} />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const sections = metrics.sections ?? [];
  const isHistoricalSection = (s: MetricsSection) =>
    s.provenance === 'historical_paper' ||
    s.provenance === 'historical_recomputed' ||
    s.id.toLowerCase().includes('historical');

  // Lead with the human-rated benchmark (`human_eval_systems`), followed by validation,
  // training experiments, functional checks, and separated historical baselines.
  const measuredSections = sections
    .filter((s) => !isHistoricalSection(s))
    .sort((a, b) => {
      const pa = MEASURED_SECTION_PRIORITY[a.id] ?? 50;
      const pb = MEASURED_SECTION_PRIORITY[b.id] ?? 50;
      return pa - pb;
    });
  const historicalSections = sections.filter((s) => isHistoricalSection(s));

  const formatNotes = (raw: unknown): string | null => {
    if (typeof raw === 'string') return raw;
    if (Array.isArray(raw)) {
      return raw.filter((x) => typeof x === 'string').join(' · ');
    }
    return null;
  };

  const renderSection = (sec: MetricsSection, historical: boolean) => {
    const rec = sec as Record<string, unknown>;
    const prov = sec.provenance ?? 'incomplete';
    const isHumanEval = sec.id === 'human_eval_systems';
    const isFunctionalSuite = sec.id === 'functional_suite' || prov === 'synthetic_functional';

    const preferredOrder = historical ? undefined : MEASURED_SYSTEM_ORDER;
    const systemRows = extractSystemsFromDict(
      rec.systems,
      prov,
      typeof rec.n === 'number' ? `n = ${rec.n}` : 'Evaluated split',
      preferredOrder,
    );

    const legacyModels = Array.isArray(sec.models)
      ? sec.models
      : sec.metrics
        ? [sec.metrics]
        : [];
    const legacyRows = normalizeLegacyBlocks(legacyModels, prov);
    const allRows = systemRows.length > 0 ? systemRows : legacyRows;

    const chartableRows = allRows.filter(
      (r) =>
        r.accuracy !== null &&
        r.highRecall !== null &&
        r.provenance !== 'incomplete',
    );
    const confusionRows = allRows.filter(
      (r) =>
        (r.perClass || r.confusionMatrix) &&
        (!historical ||
          r.key === 'teacher_gptoss' ||
          r.key === 'student_gptoss' ||
          r.key === 'student_mistral' ||
          legacyRows.length > 0),
    );

    // Dynamically derive Human Benchmark summary counts & outcomes from returned data
    const finalRow = allRows.find((r) => r.key === 'trustlens_final');
    const mistralRow = allRows.find((r) => r.key === 'mistral_student');
    const classCounts = isHumanEval ? deriveClassCounts(finalRow) : null;
    const highDetected = getConfusionCell(
      finalRow?.confusionMatrix ?? null,
      'HIGH',
      'HIGH',
    );
    const highAsLow =
      finalRow?.highPredictedLow ??
      getConfusionCell(finalRow?.confusionMatrix ?? null, 'HIGH', 'LOW');

    const runsDict = asRecord(rec.runs);
    const candidatesDict = asRecord(rec.candidates);
    const selectedPolicy =
      typeof rec.selected === 'string' ? rec.selected : null;
    const datasets = Array.isArray(sec.datasets) ? sec.datasets : [];
    const limitations = Array.isArray(sec.limitations) ? sec.limitations : [];
    const noteLine =
      formatNotes(sec.notes) ??
      (typeof rec.note === 'string' ? rec.note : null);

    const subtitle =
      sec.description ||
      (typeof rec.label_mapping === 'string'
        ? `Label mapping: ${rec.label_mapping}`
        : null) ||
      (typeof rec.caveat === 'string' ? rec.caveat : null);

    return (
      <div
        key={sec.id}
        className={`border rounded p-3 bg-white d-flex flex-column gap-3 ${
          isHumanEval
            ? 'border-primary'
            : historical
              ? 'border-secondary'
              : ''
        }`}
        data-testid={`metrics-section-${sec.id}`}
      >
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
          <div>
            <h3 className="fs-4 fw-semibold mb-0 d-flex align-items-center gap-2">
              {historical ? (
                <IconHistory
                  size={17}
                  className="text-secondary"
                  aria-hidden="true"
                />
              ) : (
                <IconScale
                  size={17}
                  className="text-primary"
                  aria-hidden="true"
                />
              )}
              <span>
                {isHumanEval
                  ? 'Primary Benchmark: 250 Human-Rated Samples'
                  : sec.title}
              </span>
            </h3>
            {subtitle && (
              <div className="small text-secondary mt-1">{subtitle}</div>
            )}
          </div>
          <ProvenanceTag provenance={prov} />
        </div>

        {isHumanEval && finalRow && classCounts && (
          <div className="alert alert-info py-2 px-3 small mb-0">
            <strong>Benchmark distribution (n={classCounts.total}):</strong>{' '}
            {classCounts.counts.LOW} LOW · {classCounts.counts.MEDIUM} MEDIUM ·{' '}
            {classCounts.counts.HIGH} HIGH.{' '}
            {highDetected !== null && finalRow.highFalseNegatives !== null && (
              <>
                TrustLens Final detected {highDetected} of{' '}
                {classCounts.counts.HIGH} HIGH cases and missed{' '}
                {finalRow.highFalseNegatives}
                {highAsLow !== null
                  ? ` (including ${highAsLow} classified LOW)`
                  : ''}
                ; Accuracy {formatPercent(finalRow.accuracy)}, Macro-F1{' '}
                {formatPercent(finalRow.macroF1)}, HIGH recall{' '}
                {formatPercent(finalRow.highRecall)}.
              </>
            )}{' '}
            {mistralRow && (
              <>
                Mistral student alone: Accuracy{' '}
                {formatPercent(mistralRow.accuracy)}, Macro-F1{' '}
                {formatPercent(mistralRow.macroF1)}, HIGH recall{' '}
                {formatPercent(mistralRow.highRecall)}.
              </>
            )}
          </div>
        )}

        {isFunctionalSuite && (
          <div className="alert alert-warning py-2 px-3 small mb-0">
            <strong>Separate Synthetic Functional Suite:</strong> Rubric-labelled
            synthetic diagnostic cases. Do not interpret this suite as real-text
            accuracy or merge it with the 250-sample human benchmark.
          </div>
        )}

        {historical && (
          <div className="alert alert-secondary py-2 px-3 small mb-0">
            <strong>Historical Baseline Separation:</strong> Prior paper figures
            or repository CSVs, not newly measured TrustLens models.
          </div>
        )}

        {allRows.length > 0 && (
          <SystemComparisonTable
            rows={allRows}
            showSplit={legacyRows.length > 0}
            testId={
              historical ? `historical-table-${sec.id}` : `models-table-${sec.id}`
            }
          />
        )}

        {isHumanEval && chartableRows.length > 0 && (
          <div className="border rounded p-3 bg-light">
            <div className="fw-semibold small mb-2">
              Human-Rated Benchmark Comparison (%)
            </div>
            <BarComparisonChart
              title="Human-rated benchmark comparison"
              labels={chartableRows.map((r) =>
                r.name
                  .replace(' DistilBERT Student', '')
                  .replace(' (Models + Rules)', '')
                  .replace('Combined Student Policy (mean_probability)', 'Combined Policy'),
              )}
              yAxisMax={100}
              valueSuffix="%"
              height={200}
              datasets={[
                {
                  label: 'Accuracy',
                  data: chartableRows.map((r) =>
                    Number(((r.accuracy ?? 0) * 100).toFixed(1)),
                  ),
                  backgroundColor: '#0054a6',
                },
                {
                  label: 'Macro-F1',
                  data: chartableRows.map((r) =>
                    Number(((r.macroF1 ?? 0) * 100).toFixed(1)),
                  ),
                  backgroundColor: '#2fb344',
                },
                {
                  label: 'HIGH Recall',
                  data: chartableRows.map((r) =>
                    Number(((r.highRecall ?? 0) * 100).toFixed(1)),
                  ),
                  backgroundColor: '#d63939',
                },
              ]}
            />
          </div>
        )}

        {confusionRows.length > 0 && (
          <div>
            <h4 className="fs-5 fw-semibold mb-2">
              Per-Class Metrics &amp; Confusion Matrices
            </h4>
            <div className="row g-3">
              {confusionRows.map((row) => (
                <div className="col-lg-6" key={row.key}>
                  <ConfusionCard row={row} />
                </div>
              ))}
            </div>
          </div>
        )}

        {runsDict && (
          <div>
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <div className="small text-secondary">
                Six DistilBERT training runs (<code>repro</code>,{' '}
                <code>val</code>, <code>aug</code> across both teachers).
              </div>
              <button
                type="button"
                className="btn btn-sm btn-link p-0 text-decoration-none d-inline-flex align-items-center gap-1"
                onClick={() => setTrainingDetailsOpen((o) => !o)}
              >
                {trainingDetailsOpen ? (
                  <IconChevronDown size={14} />
                ) : (
                  <IconChevronRight size={14} />
                )}
                {trainingDetailsOpen
                  ? 'Hide Training Run Table'
                  : `Show All ${Object.keys(runsDict).length} Training Experiments`}
              </button>
            </div>
            {(trainingDetailsOpen || Object.keys(runsDict).length <= 2) && (
              <div className="table-responsive border rounded">
                <table className="table table-sm table-vcenter card-table mb-0 small">
                  <thead>
                    <tr>
                      <th>Training Run</th>
                      <th>Teacher</th>
                      <th className="text-end">Train Rows</th>
                      <th className="text-end">Human Acc</th>
                      <th className="text-end">Human Macro-F1</th>
                      <th className="text-end">Human HIGH Recall</th>
                      <th className="text-end">Untagged Val Acc</th>
                      <th className="text-end">CPU Median (256 tok)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(runsDict).map(([runId, rawRun]) => {
                      const run = asRecord(rawRun) ?? {};
                      const he = asRecord(run.human_eval);
                      const hePerClass = asRecord(he?.per_class);
                      const heHigh = asRecord(hePerClass?.HIGH);
                      const untagged = asRecord(run.val_untagged_view);
                      const latCpu = asRecord(run.latency_cpu_ms);
                      const isDeployed =
                        runId === 'gptoss_aug' || runId === 'mistral_aug';
                      return (
                        <tr key={runId}>
                          <td>
                            <span className="fw-semibold font-monospace">
                              {runId}
                            </span>
                            {isDeployed && (
                              <span className="badge tl-badge-low-lt ms-2">
                                Selected
                              </span>
                            )}
                          </td>
                          <td className="text-uppercase small">
                            {String(run.teacher ?? '—')}
                          </td>
                          <td className="text-end font-monospace">
                            {numOrNull(run.train_rows)?.toLocaleString() ?? '—'}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(he?.accuracy))}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(he?.macro_f1))}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(heHigh?.recall))}
                          </td>
                          <td className="text-end font-monospace">
                            {untagged
                              ? formatPercent(numOrNull(untagged.accuracy))
                              : '—'}
                          </td>
                          <td className="text-end font-monospace">
                            {latCpu && numOrNull(latCpu.tokens_256_ms_median) !== null
                              ? `${numOrNull(latCpu.tokens_256_ms_median)} ms`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {candidatesDict && (
          <div>
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <div className="small">
                <strong>Selected Policy:</strong>{' '}
                <code>{selectedPolicy ?? 'mean_probability'}</code> (chosen on
                validation teacher-consensus rows, n = {String(rec.n ?? '—')})
              </div>
              <button
                type="button"
                className="btn btn-sm btn-link p-0 text-decoration-none d-inline-flex align-items-center gap-1"
                onClick={() => setPolicyCandidatesOpen((o) => !o)}
              >
                {policyCandidatesOpen ? (
                  <IconChevronDown size={14} />
                ) : (
                  <IconChevronRight size={14} />
                )}
                Candidate Policies ({Object.keys(candidatesDict).length})
              </button>
            </div>
            {policyCandidatesOpen && (
              <div className="table-responsive border rounded">
                <table className="table table-sm card-table mb-0 small">
                  <thead>
                    <tr>
                      <th>Candidate Policy</th>
                      <th className="text-end">Accuracy</th>
                      <th className="text-end">Macro-F1</th>
                      <th className="text-end">HIGH Recall</th>
                      <th className="text-end">HIGH FN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(candidatesDict).map(([pName, pVal]) => {
                      const p = asRecord(pVal) ?? {};
                      return (
                        <tr key={pName}>
                          <td className="font-monospace">
                            {pName}
                            {pName === selectedPolicy && (
                              <span className="badge bg-blue-lt text-blue ms-2">
                                Selected
                              </span>
                            )}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(p.accuracy))}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(p.macro_f1))}
                          </td>
                          <td className="text-end font-monospace">
                            {formatPercent(numOrNull(p.HIGH_recall))}
                          </td>
                          <td className="text-end font-monospace">
                            {numOrNull(p.high_false_negatives) ?? '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {datasets.length > 0 && (
          <div className="table-responsive border rounded">
            <table className="table table-sm table-vcenter card-table mb-0 small">
              <thead>
                <tr>
                  <th>Dataset</th>
                  <th className="text-end">Samples</th>
                  <th>GPT-OSS-120B (L / M / H)</th>
                  <th>Mistral-7B (L / M / H)</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((ds, idx) => (
                  <tr key={ds.name ?? ds.dataset ?? idx}>
                    <td className="fw-semibold">{ds.name ?? ds.dataset}</td>
                    <td className="text-end font-monospace">
                      {(ds.total_samples ?? ds.n ?? 0).toLocaleString()}
                    </td>
                    <td className="font-monospace">
                      {ds.gptoss
                        ? `${ds.gptoss.LOW ?? 0} / ${ds.gptoss.MEDIUM ?? 0} / ${ds.gptoss.HIGH ?? 0}`
                        : '—'}
                    </td>
                    <td className="font-monospace">
                      {ds.mistral
                        ? `${ds.mistral.LOW ?? 0} / ${ds.mistral.MEDIUM ?? 0} / ${ds.mistral.HIGH ?? 0}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sec.distribution && (
          <div className="small text-secondary">
            Distribution (n={sec.total_items ?? '—'}): LOW{' '}
            {sec.distribution.LOW ?? 0}, MEDIUM {sec.distribution.MEDIUM ?? 0},
            HIGH {sec.distribution.HIGH ?? 0}
          </div>
        )}

        {noteLine && <div className="small text-secondary">{noteLine}</div>}

        {limitations.length > 0 && (
          <ul className="mb-0 ps-3 small text-secondary">
            {limitations.map((lim, i) => (
              <li key={i}>{lim}</li>
            ))}
          </ul>
        )}

        {allRows.length === 0 &&
          !runsDict &&
          !candidatesDict &&
          datasets.length === 0 &&
          !sec.distribution && (
            <div className="small text-secondary">
              Evaluation pending for this section.
            </div>
          )}
      </div>
    );
  };

  return (
    <div className="d-flex flex-column gap-3" data-testid="evaluation-content">
      {metrics.generated_at && (
        <div className="small text-secondary font-monospace">
          Evaluation generated: {metrics.generated_at}
        </div>
      )}

      {measuredSections.length === 0 ? (
        <div className="border rounded p-3 bg-white small text-secondary">
          No measured evaluation sections returned by GET /api/metrics.
        </div>
      ) : (
        measuredSections.map((sec) => renderSection(sec, false))
      )}

      {(() => {
        const heSec = measuredSections.find((s) => s.id === 'human_eval_systems') as
          | Record<string, unknown>
          | undefined;
        const valSec = measuredSections.find((s) => s.id === 'validation_systems') as
          | Record<string, unknown>
          | undefined;
        const msSec = measuredSections.find((s) => s.id === 'measured_students') as
          | Record<string, unknown>
          | undefined;

        const heSys = asRecord(heSec?.systems);
        const tfHe = asRecord(heSys?.trustlens_final);
        const cpHe = asRecord(heSys?.combined_policy);
        const tfPerClass = asRecord(tfHe?.per_class);
        const tfHigh = asRecord(tfPerClass?.HIGH);

        const valSys = asRecord(valSec?.systems);
        const cpVal = asRecord(valSys?.combined_policy);

        const runs = asRecord(msSec?.runs);
        const gVal = asRecord(asRecord(runs?.gptoss_val)?.val_untagged_view);
        const gAug = asRecord(asRecord(runs?.gptoss_aug)?.val_untagged_view);

        if (!heSec && !valSec && !msSec) return null;

        return (
          <div className="border rounded p-3 bg-light">
            <h3 className="fs-4 fw-semibold mb-2 d-flex align-items-center gap-2">
              <IconAlertCircle
                size={17}
                className="tl-text-amber"
                aria-hidden="true"
              />
              Key Findings &amp; Limitations
            </h3>
            <ul className="mb-0 ps-3 small text-secondary">
              {cpVal && (
                <li className="mb-1">
                  <strong className="text-body">
                    Validation Teacher Consensus (n = {String(valSec?.n ?? '—')}
                    ):
                  </strong>{' '}
                  Combining both students via <code>mean_probability</code>{' '}
                  reached {formatPercent(numOrNull(cpVal.accuracy))} accuracy and{' '}
                  {formatPercent(numOrNull(cpVal.macro_f1))} macro-F1.
                </li>
              )}
              {tfHe && (
                <li className="mb-1">
                  <strong className="text-body">
                    Human-Rated Benchmark (n = {String(tfHe.n ?? '—')}):
                  </strong>{' '}
                  TrustLens Final reached {formatPercent(numOrNull(tfHigh?.recall))}{' '}
                  HIGH recall ({String(tfHe.high_false_negatives ?? '—')} HIGH
                  false negatives)
                  {cpHe && typeof cpHe.model_agreement_rate === 'number'
                    ? `. Model agreement was ${formatPercent(cpHe.model_agreement_rate)} (accuracy ${formatPercent(numOrNull(cpHe.accuracy_when_agree))} agree vs. ${formatPercent(numOrNull(cpHe.accuracy_when_disagree))} disagree).`
                    : '.'}
                </li>
              )}
              {gVal && gAug && (
                <li className="mb-0">
                  <strong className="text-body">
                    Tag Artifact Mitigation:
                  </strong>{' '}
                  Adding untagged Nemotron copies raised GPT-OSS student
                  untagged validation accuracy from{' '}
                  {formatPercent(numOrNull(gVal.accuracy))} to{' '}
                  {formatPercent(numOrNull(gAug.accuracy))} and HIGH recall from{' '}
                  {formatPercent(numOrNull(gVal.HIGH_recall))} to{' '}
                  {formatPercent(numOrNull(gAug.HIGH_recall))}.
                </li>
              )}
            </ul>
          </div>
        );
      })()}

      {historicalSections.length > 0 && (
        <section
          className="d-flex flex-column gap-3 mt-1"
          aria-label="Historical baseline results"
          data-testid="historical-results-section"
        >
          {historicalSections.map((sec) => renderSection(sec, true))}
        </section>
      )}
    </div>
  );
};
