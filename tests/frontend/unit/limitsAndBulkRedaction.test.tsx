import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HighlightedText } from '../../../frontend/src/components/HighlightedText';
import { SYNTHETIC_DEMO_EXAMPLES } from '../../../frontend/src/data/demoExamples';
import { HomePage } from '../../../frontend/src/pages/HomePage';
import { TrustLensProvider } from '../../../frontend/src/state/TrustLensContext';
import type { DetectedEntity } from '../../../frontend/src/types/api';
import {
  buildRedactionEntityIds,
  subsetTooLargeMessage,
} from '../../../frontend/src/utils/redactionRequest';
import {
  codePointLength,
  contextNoteLength,
  normalizeContextNote,
} from '../../../frontend/src/utils/textLength';

/**
 * F-02 (Unicode code-point limits) and F-03 (bulk redaction above 500 entities).
 * Controlled fixtures only: fetch is stubbed; no model inference happens here.
 */

const EMOJI = '😀'; // astral: 1 code point, 2 UTF-16 units
const COMBINING = 'é'; // 2 code points (Python len == 2), renders as one glyph
const GUJARATI = 'ગુજરાતી'; // 7 code points, all BMP
const HINDI = 'नमस्ते';

/** Text of exactly `n` code points that contains three astral emoji. */
function textWithEmoji(n: number): string {
  const head = `${EMOJI} Synthetic ${COMBINING} ${GUJARATI} ${HINDI} ${EMOJI} `;
  const tail = ` ${EMOJI}`;
  const fill = n - codePointLength(head) - codePointLength(tail);
  return head + 'a'.repeat(fill) + tail;
}

// ------------------------------------------------------------------ fetch stub
type Captured = { url: string; body: Record<string, unknown> };

function makeAnalyzePayload(text: string, entities: DetectedEntity[] = []) {
  return {
    status: 'ok',
    request_id: 'r1',
    final_risk: entities.length ? 'MEDIUM' : 'LOW',
    models: {
      gptoss_student: { status: 'available', label: 'LOW', scores: { LOW: 0.8, MEDIUM: 0.1, HIGH: 0.1 }, scores_calibrated: false, chunks_evaluated: 1 },
      mistral_student: { status: 'available', label: 'LOW', scores: { LOW: 0.8, MEDIUM: 0.1, HIGH: 0.1 }, scores_calibrated: false, chunks_evaluated: 1 },
    },
    model_agreement: { status: 'agree', labels: { gptoss_student: 'LOW', mistral_student: 'LOW' }, combined_label: 'LOW', description: 'Agree' },
    entities,
    factors: [],
    decision_source: 'models_agree',
    triggered_rules: [],
    explanation: { summary: 'Fixture.', model_note: '', rule_note: null, points: [] },
    recommendations: [],
    redacted_text: text,
    review_required: false,
    review_reasons: [],
    warnings: [],
    model_versions: {},
    latency_ms: { total: 1, models: 1, pii: 1, rules: 1 },
    input_stats: { characters: codePointLength(text), utf16_length: text.length, model_tokens: 8, chunks: 1, tagged_markup_detected: false, likely_english: true },
    context: { audience: 'unknown', text_type: 'general', purpose: 'unknown', data_origin: 'unknown', context_note: null },
    offset_encoding: 'utf-16',
    mock: false,
    disclaimer: 'Assessment aid.',
  };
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function installFetch(opts: {
  entities?: DetectedEntity[];
  redact?: (body: Record<string, unknown>) => unknown;
  redactGate?: Promise<void>;
}) {
  const captured: Captured[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.endsWith('/api/health')) return json(healthPayload);
    if (url.endsWith('/api/examples')) return json({ examples: SYNTHETIC_DEMO_EXAMPLES });
    captured.push({ url, body });
    if (url.endsWith('/api/analyze')) return json(makeAnalyzePayload(String(body.text), opts.entities ?? []));
    if (url.endsWith('/api/redact')) {
      if (opts.redactGate) await opts.redactGate;
      return json(opts.redact ? opts.redact(body) : { request_id: 'x', redacted_text: String(body.text), applied: [], skipped_entity_ids: [], reassessment: null, warnings: [], disclaimer: 'd', offset_encoding: 'utf-16' });
    }
    if (url.endsWith('/api/compare')) {
      const a = makeAnalyzePayload(String(body.original_text));
      return json({ request_id: 'c', original: a, edited: a, delta: { original_risk: 'LOW', edited_risk: 'LOW', change: 'unchanged', original_entity_count: 0, edited_entity_count: 0, remaining_high_sensitivity: 0, same_model_versions: true }, disclaimer: 'd' });
    }
    return new Response('{}', { status: 404 });
  });
  return captured;
}

function renderPage() {
  render(
    <MemoryRouter>
      <TrustLensProvider>
        <HomePage />
      </TrustLensProvider>
    </MemoryRouter>,
  );
}

// ------------------------------------------------------------------ dense entity fixture
/** `n` synthetic email entities after an emoji prefix; offsets are UTF-16 code units. */
function denseFixture(n: number, nonRedactable = 0) {
  let text = `${EMOJI} Directory export: `;
  const entities: DetectedEntity[] = [];
  for (let i = 0; i < n + nonRedactable; i += 1) {
    const value = i < n ? `u${i}@ex.io` : `[EMAIL_${i}]`;
    const start = text.length;
    text += value;
    entities.push({
      id: `ent_${String(i).padStart(4, '0')}`,
      type: 'EMAIL_ADDRESS', category: 'contact', label: 'Email address', source: 'presidio', detector_score: 0.99,
      status: i < n ? 'confirmed' : 'masked', sensitivity: 'moderate', redactable: i < n,
      placeholder: `[EMAIL_${i + 1}]`, validation: null, extracted_text: value, masked_value: '••••',
      start, end: text.length,
    } as DetectedEntity);
    text += i % 7 === 6 ? '\n' : '; ';
  }
  const full = `${text}End ${EMOJI}.`;
  // must stay within the 10,000 code-point text limit, like the audit fixture (501 spans in 8,517 code points)
  expect(codePointLength(full)).toBeLessThanOrEqual(10_000);
  return { text: full, entities };
}

/** Server-side redaction emulation for the stub: replaces selected (or all) redactable spans. */
function emulateRedact(text: string, entities: DetectedEntity[]) {
  return (body: Record<string, unknown>) => {
    const ids = body.entity_ids === null ? null : new Set(body.entity_ids as string[]);
    const chosen = entities.filter((e) => e.redactable && (ids === null || ids.has(e.id)));
    let out = '';
    let cursor = 0;
    const applied = [];
    for (const e of chosen) {
      out += text.slice(cursor, e.start);
      const rs = out.length;
      out += e.placeholder;
      applied.push({ entity_id: e.id, type: e.type, placeholder: e.placeholder, original_start: e.start, original_end: e.end, redacted_start: rs, redacted_end: out.length });
      cursor = e.end;
    }
    out += text.slice(cursor);
    return { request_id: 'red', redacted_text: out, applied, skipped_entity_ids: [], reassessment: null, warnings: [], disclaimer: 'd', offset_encoding: 'utf-16' };
  };
}

async function analyzeAndOpenRedact(text: string) {
  fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('analyze-button'));
  // Dense fixtures (500+ highlighted spans) take longer than the default 1 s to render in jsdom.
  await waitFor(
    () => {
      const err = screen.queryByTestId('analyze-error-alert');
      if (err) throw new Error(`analysis failed: ${err.textContent}`);
      expect(screen.getByTestId('analysis-results')).toBeInTheDocument();
    },
    { timeout: 20_000 },
  );
  fireEvent.click(screen.getByTestId('reveal-redact-button'));
  await screen.findByTestId('redact-section', {}, { timeout: 20_000 });
}

function redactCalls(captured: Captured[]) {
  return captured.filter((c) => c.url.endsWith('/api/redact'));
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ================================================================== F-02
describe('F-02 code-point length utilities', () => {
  it('counts code points like Python len()', () => {
    expect(codePointLength('abc')).toBe(3);
    expect(codePointLength(EMOJI)).toBe(1);
    expect(EMOJI.length).toBe(2);
    expect(codePointLength(COMBINING)).toBe(2);
    expect(codePointLength(GUJARATI)).toBe(7);
    expect(codePointLength(HINDI)).toBe(6);
    expect(codePointLength('👩🏽‍💻')).toBe(4); // ZWJ sequence: 4 code points in Python as well
    expect(codePointLength(textWithEmoji(10_000))).toBe(10_000);
    expect(textWithEmoji(10_000).length).toBe(10_003);
  });

  it('normalizes notes by trimming only, never truncating', () => {
    const note = `  ${EMOJI.repeat(301)}  `;
    expect(normalizeContextNote(note)).toBe(EMOJI.repeat(301));
    expect(contextNoteLength(note)).toBe(301);
    expect(normalizeContextNote('   ')).toBeNull();
  });
});

describe('F-02 original text limit (code points)', () => {
  it.each([
    [9_999, true],
    [10_000, true],
    [10_001, false],
  ])('%i code points with astral emoji -> analyze enabled: %s', async (n, enabled) => {
    const captured = installFetch({});
    renderPage();
    const text = textWithEmoji(n);
    fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: text } });
    expect(screen.getByTestId('char-counter')).toHaveTextContent(`${n.toLocaleString()} / 10,000`);
    expect(screen.getByTestId('analyzer-textarea')).toHaveValue(text); // never truncated
    const button = screen.getByTestId('analyze-button');
    if (!enabled) {
      expect(button).toBeDisabled();
      expect(screen.getByTestId('char-limit-error')).toBeInTheDocument();
      return;
    }
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    await screen.findByTestId('analysis-results');
    const sent = captured.find((c) => c.url.endsWith('/api/analyze'))!;
    expect(sent.body.text).toBe(text);
  });

  it('accepts 10,000 code points of Gujarati with combining marks and mixed scripts', async () => {
    const unit = `${GUJARATI} ${COMBINING}${HINDI} `; // mixed script incl. combining sequence
    const reps = Math.floor(10_000 / codePointLength(unit));
    let text = unit.repeat(reps);
    text += 'x'.repeat(10_000 - codePointLength(text));
    expect(codePointLength(text)).toBe(10_000);
    const captured = installFetch({});
    renderPage();
    fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: text } });
    expect(screen.getByTestId('analyze-button')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('analyze-button'));
    await screen.findByTestId('analysis-results');
    expect(captured.find((c) => c.url.endsWith('/api/analyze'))!.body.text).toBe(text);
  });
});

describe('F-02 context note limit (code points)', () => {
  it.each([
    [299, true],
    [300, true],
    [301, false],
  ])('%i code-point note -> submit allowed: %s; sent untruncated', async (n, ok) => {
    const captured = installFetch({});
    renderPage();
    fireEvent.change(screen.getByTestId('analyzer-textarea'), { target: { value: 'Synthetic note test.' } });
    fireEvent.click(screen.getByTestId('toggle-advanced-context'));
    const note = EMOJI.repeat(3) + `${GUJARATI}`.repeat(Math.floor((n - 3) / 7)) + 'n'.repeat((n - 3) % 7);
    expect(codePointLength(note)).toBe(n);
    fireEvent.change(screen.getByTestId('input-context-note'), { target: { value: note } });
    expect(screen.getByTestId('input-context-note')).toHaveValue(note); // no maxLength cut-off
    expect(screen.getByTestId('input-context-note')).not.toHaveAttribute('maxlength');
    expect(screen.getByTestId('context-note-counter')).toHaveTextContent(`${n} / 300`);
    if (!ok) {
      expect(screen.getByTestId('analyze-button')).toBeDisabled();
      expect(screen.getByTestId('context-note-limit-error')).toBeInTheDocument();
      // the error stays visible when Optional Context is collapsed
      fireEvent.click(screen.getByTestId('toggle-advanced-context'));
      expect(screen.getByTestId('context-note-limit-error')).toBeInTheDocument();
      expect(captured.filter((c) => c.url.endsWith('/api/analyze'))).toHaveLength(0);
      return;
    }
    fireEvent.click(screen.getByTestId('analyze-button'));
    await screen.findByTestId('analysis-results');
    expect(captured.find((c) => c.url.endsWith('/api/analyze'))!.body.context_note).toBe(note);
  });
});

describe('F-02 edited text limit (code points)', () => {
  it.each([
    [9_999, true],
    [10_000, true],
    [10_001, false],
  ])('%i code-point edited text -> reassess enabled: %s', async (n, enabled) => {
    const captured = installFetch({});
    renderPage();
    await analyzeAndOpenRedact('Synthetic original text.');
    const edited = textWithEmoji(n);
    fireEvent.change(screen.getByTestId('redacted-textarea'), { target: { value: edited } });
    expect(screen.getByTestId('redacted-char-counter')).toHaveTextContent(`${n.toLocaleString()} /`);
    expect(screen.getByTestId('redacted-textarea')).toHaveValue(edited);
    const button = screen.getByTestId('compare-button');
    if (!enabled) {
      expect(button).toBeDisabled();
      expect(screen.getByTestId('redacted-limit-error')).toBeInTheDocument();
      return;
    }
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    await screen.findByTestId('comparison-results');
    expect(captured.find((c) => c.url.endsWith('/api/compare'))!.body.edited_text).toBe(edited);
  });
});

describe('F-02 highlighting keeps UTF-16 offsets after emoji', () => {
  it('highlights exactly the entity that follows astral characters', () => {
    const text = `${EMOJI}${EMOJI} ${COMBINING} contact: jo@example.org thanks`;
    const start = text.indexOf('jo@example.org'); // UTF-16 index (emoji count 2 each)
    expect(start).toBe(codePointLength(text.slice(0, start)) + 2);
    const ent = {
      id: 'ent_1', type: 'EMAIL_ADDRESS', category: 'contact', label: 'Email', source: 'presidio', detector_score: 0.9,
      status: 'confirmed', sensitivity: 'moderate', redactable: true, placeholder: '[EMAIL_1]', validation: null,
      extracted_text: 'jo@example.org', masked_value: '••••', start, end: start + 'jo@example.org'.length,
    } as DetectedEntity;
    render(<HighlightedText text={text} entities={[ent]} />);
    const surface = screen.getByTestId('highlighted-text-surface');
    const marks = surface.querySelectorAll('mark');
    expect(marks.length).toBe(1);
    expect(marks[0].textContent).toContain('jo@example.org');
    expect(screen.queryByTestId('invalid-offset-warning')).toBeNull();
  });
});

// ================================================================== F-03
describe('F-03 redaction request semantics (pure)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i}`);

  it('uses null when every redactable entity is selected, regardless of count', () => {
    expect(buildRedactionEntityIds(ids(500), ids(500), 500)).toEqual({ ok: true, entityIds: null, selectedCount: 500 });
    expect(buildRedactionEntityIds(ids(501), ids(501), 500)).toEqual({ ok: true, entityIds: null, selectedCount: 501 });
    expect(buildRedactionEntityIds([...ids(501)].reverse(), ids(501), 500).ok).toBe(true);
  });

  it('keeps an explicit empty list for Deselect All', () => {
    expect(buildRedactionEntityIds([], ids(501), 500)).toEqual({ ok: true, entityIds: [], selectedCount: 0 });
  });

  it('sends explicit IDs for a subset within the limit, without truncation', () => {
    const r = buildRedactionEntityIds(ids(500), ids(501), 500);
    expect(r.ok && r.entityIds).toEqual(ids(500));
  });

  it('refuses a partial subset above the limit instead of truncating', () => {
    const r = buildRedactionEntityIds(ids(501), ids(600), 500);
    expect(r).toEqual({ ok: false, reason: 'subset_too_large', selectedCount: 501, maxEntityIds: 500 });
    expect(subsetTooLargeMessage(501, 500)).toContain('at most 500');
  });

  it('distinguishes the redactable set from array length and dedupes', () => {
    // same length as the redactable set but a different member -> explicit list
    expect(buildRedactionEntityIds(['e0', 'x'], ['e0', 'e1'], 500)).toEqual({ ok: true, entityIds: ['e0', 'x'], selectedCount: 2 });
    // duplicates do not fake "all selected"
    expect(buildRedactionEntityIds(['e0', 'e0'], ['e0', 'e1'], 500)).toEqual({ ok: true, entityIds: ['e0'], selectedCount: 1 });
  });
});

// Dense fixtures render 500+ highlighted spans and table rows; jsdom needs more than the 5 s default.
describe('F-03 Apply Redaction in the page', { timeout: 60_000 }, () => {
  it('all 501 detected spans selected -> one bulk request with entity_ids null; surrounding text preserved', async () => {
    const { text, entities } = denseFixture(501);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    expect(screen.queryByTestId('selection-limit-message')).toBeNull();
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Apply Redaction'), { timeout: 20_000 });
    const calls = redactCalls(captured);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.entity_ids).toBeNull();
    expect(calls[0].body.text).toBe(text);
    const out = (screen.getByTestId('redacted-textarea') as HTMLTextAreaElement).value;
    expect(out.startsWith(`${EMOJI} Directory export: [EMAIL_1]; `)).toBe(true);
    expect(out.endsWith(`End ${EMOJI}.`)).toBe(true);
    expect(out).not.toContain('@ex.io');
    expect(screen.queryByText(/Redaction failed/)).toBeNull();
    expect(screen.getByText(/Replaced 501 selected span/)).toBeInTheDocument();
  });

  it('exactly 500 of 500 selected -> bulk null', async () => {
    const small = denseFixture(500);
    const captured = installFetch({ entities: small.entities, redact: emulateRedact(small.text, small.entities) });
    renderPage();
    await analyzeAndOpenRedact(small.text);
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body.entity_ids).toBeNull();
  });

  it('500-ID subset of a 501-entity fixture is sent explicitly and untruncated', async () => {
    const { text, entities } = denseFixture(501);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.click(screen.getByTestId('entity-checkbox-ent_0250'));
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    const sent = redactCalls(captured)[0].body.entity_ids as string[];
    expect(sent).toHaveLength(500);
    expect(sent).not.toContain('ent_0250');
    await waitFor(() => expect((screen.getByTestId('redacted-textarea') as HTMLTextAreaElement).value).toContain('u250@ex.io'), { timeout: 20_000 });
  });

  it('a partial subset above 500 is blocked before submission with an actionable message', async () => {
    const { text, entities } = denseFixture(600);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.click(screen.getByTestId('entity-checkbox-ent_0000'));
    expect(screen.getByTestId('selection-limit-message')).toHaveTextContent('599 items are selected');
    expect(screen.getByTestId('apply-redaction-button')).toBeDisabled();
    expect(redactCalls(captured)).toHaveLength(0);
    // Select All restores the bulk path
    fireEvent.click(screen.getByTestId('select-all-entities'));
    expect(screen.queryByTestId('selection-limit-message')).toBeNull();
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body.entity_ids).toBeNull();
  });

  it('Deselect All sends an explicit empty list', async () => {
    const { text, entities } = denseFixture(501);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.click(screen.getByTestId('deselect-all-entities'));
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body.entity_ids).toEqual([]);
    await waitFor(() => expect(screen.getByTestId('redacted-textarea')).toHaveValue(text), { timeout: 20_000 });
  });

  it('mixed redactable and non-redactable detections: all redactable selected -> bulk null', async () => {
    const { text, entities } = denseFixture(501, 5);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body.entity_ids).toBeNull();
    await waitFor(() => expect((screen.getByTestId('redacted-textarea') as HTMLTextAreaElement).value).toContain('[EMAIL_502]'), { timeout: 20_000 });
  });

  it('replacement style is preserved on the bulk path', async () => {
    const { text, entities } = denseFixture(501);
    const captured = installFetch({ entities, redact: emulateRedact(text, entities) });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.change(screen.getByLabelText('Redaction replacement style'), { target: { value: 'mask' } });
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    await waitFor(() => expect(redactCalls(captured)).toHaveLength(1), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body).toMatchObject({ entity_ids: null, style: 'mask' });
  });

  it('selection change while a bulk request is pending: result applies, selection is marked unapplied', async () => {
    const { text, entities } = denseFixture(501);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const captured = installFetch({ entities, redact: emulateRedact(text, entities), redactGate: gate });
    renderPage();
    await analyzeAndOpenRedact(text);
    fireEvent.click(screen.getByTestId('apply-redaction-button'));
    expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Applying...');
    fireEvent.click(screen.getByTestId('entity-checkbox-ent_0003'));
    await act(async () => {
      release();
    });
    await waitFor(() => expect(screen.getByTestId('apply-redaction-button')).toHaveTextContent('Apply Redaction'), { timeout: 20_000 });
    expect(redactCalls(captured)[0].body.entity_ids).toBeNull();
    expect((screen.getByTestId('redacted-textarea') as HTMLTextAreaElement).value).not.toContain('@ex.io');
    expect(screen.getByTestId('unapplied-selection-banner')).toBeInTheDocument();
  });
});
