import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_DEMO_EXAMPLES } from '../../../frontend/src/data/demoExamples';
import { HomePage } from '../../../frontend/src/pages/HomePage';
import { TrustLensProvider } from '../../../frontend/src/state/TrustLensContext';

/**
 * Regression tests for in-flight request races (stale responses and busy flags).
 *
 * The fetch stub deliberately IGNORES abort signals: a "late" response really
 * arrives after the UI has moved on, so only the per-operation sequence guards
 * stand between it and the newer state.
 */

const SAMPLE = 'Contact Rahul Verma at rahul@example.com';

const analyzePayload = {
  status: 'ok',
  request_id: 'r1',
  final_risk: 'MEDIUM',
  models: {
    gptoss_student: {
      status: 'available',
      label: 'MEDIUM',
      scores: { LOW: 0.1, MEDIUM: 0.8, HIGH: 0.1 },
      scores_calibrated: false,
      chunks_evaluated: 1,
    },
    mistral_student: {
      status: 'available',
      label: 'MEDIUM',
      scores: { LOW: 0.1, MEDIUM: 0.8, HIGH: 0.1 },
      scores_calibrated: false,
      chunks_evaluated: 1,
    },
  },
  model_agreement: {
    status: 'agree',
    labels: { gptoss_student: 'MEDIUM', mistral_student: 'MEDIUM' },
    combined_label: 'MEDIUM',
    description: 'Agree',
  },
  entities: [
    {
      id: 'ent_e1',
      type: 'EMAIL_ADDRESS',
      category: 'contact',
      label: 'Email address',
      start: SAMPLE.indexOf('rahul@example.com'),
      end: SAMPLE.length,
      source: 'presidio',
      detector_score: 0.99,
      status: 'confirmed',
      sensitivity: 'moderate',
      redactable: true,
      placeholder: '[EMAIL_1]',
      validation: null,
    },
  ],
  factors: [],
  decision_source: 'models_agree',
  triggered_rules: [],
  explanation: { summary: 'Medium risk.', model_note: '', rule_note: null, points: [] },
  recommendations: [],
  redacted_text: 'Contact Rahul Verma at [EMAIL_1]',
  review_required: false,
  review_reasons: [],
  warnings: [],
  model_versions: {},
  latency_ms: { total: 10, models: 5, pii: 4, rules: 1 },
  input_stats: {
    characters: SAMPLE.length,
    utf16_length: SAMPLE.length,
    model_tokens: 8,
    chunks: 1,
    tagged_markup_detected: false,
    likely_english: true,
  },
  context: {
    audience: 'unknown',
    text_type: 'general',
    purpose: 'unknown',
    data_origin: 'unknown',
    context_note: null,
  },
  offset_encoding: 'utf-16',
  mock: false,
  disclaimer: 'Assessment aid.',
};

const comparePayload = {
  request_id: 'cmp-1',
  original: analyzePayload,
  edited: { ...analyzePayload, final_risk: 'LOW', entities: [] },
  delta: {
    original_risk: 'MEDIUM',
    edited_risk: 'LOW',
    change: 'decreased',
    original_entity_count: 1,
    edited_entity_count: 0,
    remaining_high_sensitivity: 0,
    same_model_versions: true,
  },
  disclaimer: 'Redaction does not guarantee anonymity.',
};

function redactPayload(text: string) {
  return {
    request_id: 'red-1',
    redacted_text: text,
    applied: [],
    skipped_entity_ids: [],
    reassessment: null,
    warnings: [],
    disclaimer: 'Redaction does not guarantee anonymity.',
    offset_encoding: 'utf-16',
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const healthPayload = {
  status: 'ready',
  models: {
    gptoss_student: { status: 'loaded', version: 'v1', teacher: 'GPT-OSS-120B', device: 'cpu', detail: null },
    mistral_student: { status: 'loaded', version: 'v1', teacher: 'Mistral-7B', device: 'cpu', detail: null },
  },
  pii_detector: { status: 'ready', engine: 'presidio' },
  mock_mode: false,
  api_version: '1.0.0',
  limits: { max_text_chars: 10000, max_context_note_chars: 300, max_entity_ids: 500, rate_limit_per_minute: 30 },
};

type Deferred = { resolve: (r: Response) => void; promise: Promise<Response> };

function deferred(): Deferred {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  return { resolve, promise };
}

/**
 * Installs a fetch stub. Each endpoint either answers immediately or, when its
 * queue holds a Deferred, waits for the test to resolve it (ignoring abort).
 */
function installFetch(queues: {
  analyze?: Deferred[];
  redact?: Deferred[];
  compare?: Deferred[];
}) {
  // Copy the queues: the tests keep their own handles to resolve later.
  const q = {
    analyze: [...(queues.analyze ?? [])],
    redact: [...(queues.redact ?? [])],
    compare: [...(queues.compare ?? [])],
  };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/health')) return json(healthPayload);
    if (url.endsWith('/api/examples')) return json({ examples: SYNTHETIC_DEMO_EXAMPLES });
    if (url.endsWith('/api/analyze')) {
      const d = q.analyze.shift();
      return d ? d.promise : json(analyzePayload);
    }
    if (url.endsWith('/api/redact')) {
      const d = q.redact.shift();
      return d ? d.promise : json(redactPayload('Contact Rahul Verma at [EMAIL_1]'));
    }
    if (url.endsWith('/api/compare')) {
      const d = q.compare.shift();
      return d ? d.promise : json(comparePayload);
    }
    return new Response('{}', { status: 404 });
  });
}

async function renderAndAnalyze() {
  render(
    <MemoryRouter>
      <TrustLensProvider>
        <HomePage />
      </TrustLensProvider>
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: SAMPLE } });
  fireEvent.click(screen.getByTestId('analyze-button'));
  await screen.findByTestId('analysis-results');
  fireEvent.click(screen.getByTestId('reveal-redact-button'));
  await screen.findByTestId('redacted-textarea');
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('In-flight request races', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a late /api/redact response cannot overwrite a newer manual edit', async () => {
    const redact = [deferred()];
    installFetch({ redact });
    await renderAndAnalyze();

    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Applying...');

    // User edits the redacted text while the redaction request is in flight.
    fireEvent.change(screen.getByTestId('redacted-textarea'), {
      target: { value: 'My newer manual edit' },
    });

    // The manual edit supersedes the redaction: controls are usable at once.
    expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Apply Redaction');
    expect(screen.getByTestId('apply-redaction-button')).not.toBeDisabled();

    // The stale response arrives afterwards and must be ignored.
    await act(async () => {
      redact[0].resolve(json(redactPayload('STALE SERVER REDACTION')));
    });
    await flush();

    expect(screen.getByTestId('redacted-textarea')).toHaveValue('My newer manual edit');
    expect(screen.getByTestId('compare-button')).not.toBeDisabled();
  });

  it('Apply Redaction still applies its result when nothing supersedes it', async () => {
    const redact = [deferred()];
    installFetch({ redact });
    await renderAndAnalyze();

    fireEvent.change(screen.getByTestId('redacted-textarea'), {
      target: { value: 'Manual draft before applying' },
    });
    fireEvent.click(screen.getByTestId('apply-redaction-button'));

    // Reassess would compare text that is about to be replaced: blocked meanwhile.
    expect(screen.getByTestId('compare-button')).toBeDisabled();

    await act(async () => {
      redact[0].resolve(json(redactPayload('Contact Rahul Verma at [EMAIL_1] (server)')));
    });

    await waitFor(() => {
      expect(screen.getByTestId('redacted-textarea')).toHaveValue(
        'Contact Rahul Verma at [EMAIL_1] (server)',
      );
    });
    expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Apply Redaction');
    expect(screen.getByTestId('compare-button')).not.toBeDisabled();
  });

  it('re-analysis during in-flight redaction and comparison resets their busy states', async () => {
    const redact = [deferred()];
    const compare = [deferred()];
    const analyze = [deferred()];
    installFetch({ redact, compare });
    await renderAndAnalyze();

    // Start a comparison, then a redaction (which supersedes the comparison).
    fireEvent.click(screen.getByTestId('compare-button'));
    expect(screen.getByTestId('compare-button')).toHaveTextContent('Reassessing...');
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Applying...');

    // Start a new analysis while the redaction is still pending.
    installFetch({ analyze });
    fireEvent.click(screen.getByTestId('analyze-button'));
    await act(async () => {
      analyze[0].resolve(json(analyzePayload));
    });
    await screen.findByTestId('analysis-results');

    // Late responses from the superseded operations arrive and are ignored.
    await act(async () => {
      redact[0].resolve(json(redactPayload('STALE REDACTION')));
      compare[0].resolve(json(comparePayload));
    });
    await flush();

    if (!screen.queryByTestId('redacted-textarea')) {
      fireEvent.click(screen.getByTestId('reveal-redact-button'));
    }
    const apply = await screen.findByTestId('apply-redaction-button');
    expect(apply).toHaveTextContent('Apply Redaction');
    expect(apply).not.toBeDisabled();
    expect(screen.getByTestId('compare-button')).toHaveTextContent('Reassess');
    expect(screen.getByTestId('compare-button')).not.toBeDisabled();
    expect(screen.getByTestId('redacted-textarea')).not.toHaveValue('STALE REDACTION');
    expect(screen.queryByTestId('comparison-results')).toBeNull();
  });

  it('cancel and retry leave the analysis controls usable and ignore the cancelled response', async () => {
    const analyze = [deferred()];
    installFetch({ analyze });
    render(
      <MemoryRouter>
        <TrustLensProvider>
          <HomePage />
        </TrustLensProvider>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: SAMPLE } });
    fireEvent.click(screen.getByTestId('analyze-button'));
    fireEvent.click(await screen.findByTestId('cancel-analysis-button'));

    expect(screen.getByTestId('analyze-button')).not.toBeDisabled();

    // The cancelled request answers late: it must not populate results.
    await act(async () => {
      analyze[0].resolve(json(analyzePayload));
    });
    await flush();
    expect(screen.queryByTestId('analysis-results')).toBeNull();

    // Retry succeeds normally.
    fireEvent.click(screen.getByTestId('analyze-button'));
    await screen.findByTestId('analysis-results');
    expect(screen.getByTestId('analyze-button')).not.toBeDisabled();
  });

  it('Clear during an in-flight redaction returns every control to idle', async () => {
    const redact = [deferred()];
    installFetch({ redact });
    await renderAndAnalyze();

    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    const clear = screen.getByTestId('clear-workspace-button');
    fireEvent.click(clear);

    await act(async () => {
      redact[0].resolve(json(redactPayload('STALE REDACTION')));
    });
    await flush();

    expect(screen.queryByTestId('analysis-results')).toBeNull();
    expect(screen.queryByTestId('redacted-textarea')).toBeNull();
    expect(screen.getByTestId('analyzer-textarea')).toHaveValue('');
  });
});
