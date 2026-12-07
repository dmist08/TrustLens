import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HighlightedText } from '../../../frontend/src/components/HighlightedText';
import { ModelPredictionCard } from '../../../frontend/src/components/ModelPredictionCard';
import {
  getExampleCategory,
  groupExamplesByCategory,
  SYNTHETIC_DEMO_EXAMPLES,
} from '../../../frontend/src/data/demoExamples';
import { HomePage } from '../../../frontend/src/pages/HomePage';
import { TrustLensProvider } from '../../../frontend/src/state/TrustLensContext';
import { TrustLensContext } from '../../../frontend/src/state/useTrustLens';
import type { DetectedEntity } from '../../../frontend/src/types/api';

describe('Security, honest state rendering, single-page workflow, and invalidation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders untrusted HTML/XSS strings safely as escaped text and masks values until revealed', () => {
    const malicious = 'Alert <img src=x onerror=alert(1)> email test@example.com';
    const start = malicious.indexOf('test@example.com');
    const entities: DetectedEntity[] = [
      {
        id: 'ent_1',
        type: 'EMAIL_ADDRESS',
        category: 'contact',
        label: 'Email address',
        start,
        end: start + 'test@example.com'.length,
        source: 'presidio',
        detector_score: 0.99,
        status: 'confirmed',
        sensitivity: 'moderate',
        redactable: true,
        placeholder: '[EMAIL_1]',
        validation: null,
        extracted_text: 'test@example.com',
        masked_value: 'te••••••om',
      },
    ];

    const { container } = render(
      <HighlightedText text={malicious} entities={entities} />,
    );

    expect(container.querySelector('img')).toBeNull();
    const surface = screen.getByTestId('highlighted-text-surface');
    expect(surface.textContent).toContain('<img src=x onerror=alert(1)>');

    expect(screen.getByTestId('entity-masked-ent_1')).toHaveTextContent('te••••••om');
    expect(screen.queryByTestId('entity-revealed-ent_1')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Reveal value/i }));
    expect(screen.getByTestId('entity-revealed-ent_1')).toHaveTextContent(
      'test@example.com',
    );
  });

  it('shows explicit unavailable state without fabricating scores and labels raw scores as uncalibrated', () => {
    const { rerender } = render(
      <ModelPredictionCard
        title="GPT-OSS Student"
        teacherNote="Teacher: GPT-OSS-120B"
        prediction={{
          model_id: 'gptoss_student',
          display_name: 'GPT-OSS Student',
          teacher: 'GPT-OSS-120B',
          status: 'unavailable',
          label: null,
          scores: null,
          scores_calibrated: false,
          chunks_evaluated: 0,
          chunk_aggregation: null,
          version: null,
          error: 'Model weights not found',
        }}
      />,
    );

    expect(screen.getByTestId('risk-badge')).toHaveTextContent('UNAVAILABLE');
    expect(screen.getByText(/Model weights not found/i)).toBeInTheDocument();

    rerender(
      <ModelPredictionCard
        title="GPT-OSS Student"
        teacherNote="Teacher: GPT-OSS-120B"
        prediction={{
          model_id: 'gptoss_student',
          display_name: 'GPT-OSS Student',
          teacher: 'GPT-OSS-120B',
          status: 'available',
          label: 'HIGH',
          scores: { LOW: 0.05, MEDIUM: 0.15, HIGH: 0.8 },
          scores_calibrated: false,
          chunks_evaluated: 1,
          chunk_aggregation: 'max_severity',
          version: '1.0',
          error: null,
        }}
      />,
    );

    expect(screen.getByTestId('risk-badge')).toHaveTextContent('HIGH RISK');
    expect(screen.getByText(/uncalibrated softmax/i)).toBeInTheDocument();
  });

  it('keeps all 14 synthetic examples organized into 4 readable categories', () => {
    expect(SYNTHETIC_DEMO_EXAMPLES).toHaveLength(14);
    const groups = groupExamplesByCategory(SYNTHETIC_DEMO_EXAMPLES);
    expect(groups.length).toBe(4);
    const total = groups.reduce((acc, g) => acc + g.items.length, 0);
    expect(total).toBe(14);
    for (const ex of SYNTHETIC_DEMO_EXAMPLES) {
      expect(getExampleCategory(ex)).toBeTruthy();
    }
  });

  it('renders single-page initial view without empty results, Sample Library dialog, or inaccurate privacy claims', () => {
    render(
      <MemoryRouter>
        <TrustLensContext.Provider
          value={{
            health: null,
            healthLoading: false,
            healthWarmingSlow: false,
            healthError: null,
            refreshHealth: async () => {},
            maxTextChars: 10000,
            maxContextNoteChars: 300,
            inputText: '',
            setInputText: () => {},
            context: {
              audience: 'unknown',
              text_type: 'general',
              purpose: 'unknown',
              data_origin: 'unknown',
              context_note: null,
            },
            setContext: () => {},
            activeExample: null,
            loadExample: () => {},
            analysis: null,
            analyzedTextSnapshot: '',
            analyzedContextSnapshot: null,
            analyzing: false,
            analyzeWarmingSlow: false,
            analyzeError: null,
            runAnalysis: async () => {},
            cancelAnalysis: () => {},
            selectedEntityIds: [],
            setSelectedEntityIds: () => {},
            redactionStyle: 'placeholder',
            setRedactionStyle: () => {},
            selectionDirty: false,
            redactedText: '',
            setRedactedTextManual: () => {},
            redactedDirty: false,
            redacting: false,
            redactError: null,
            redactWarnings: [],
            appliedRedactions: [],
            skippedEntityIds: [],
            applySelectedRedaction: async () => {},
            comparison: null,
            comparing: false,
            compareError: null,
            runComparison: async () => {},
            clearComparison: () => {},
            clearWorkspace: () => {},
            examples: SYNTHETIC_DEMO_EXAMPLES,
            examplesSource: 'api',
            examplesLoading: false,
            isDevMockMode: false,
          }}
        >
          <HomePage />
        </TrustLensContext.Provider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'Check the privacy risk of your text' }),
    ).toBeInTheDocument();

    // No Sample Library dialog trigger or empty results panel
    expect(screen.queryByTestId('open-example-library')).toBeNull();
    expect(screen.queryByTestId('example-library-modal')).toBeNull();
    expect(screen.queryByTestId('analyzer-empty-state')).toBeNull();
    expect(screen.queryByTestId('analysis-results')).toBeNull();

    // Single native grouped select contains all 14 samples across 4 optgroups
    const select = screen.getByTestId('quick-example-select');
    expect(select.querySelectorAll('optgroup')).toHaveLength(4);
    expect(select.querySelectorAll('option')).toHaveLength(15);

    // Accurate privacy notice (never claims data never leaves browser)
    const notice = screen.getByTestId('privacy-notice');
    expect(notice).toHaveTextContent('sends submitted text to its hosted backend');
    expect(notice).toHaveTextContent('does not intentionally persist');
    expect(notice).toHaveTextContent('retention has not been independently verified');
    expect(notice.textContent?.toLowerCase()).not.toContain('never leaves the browser');
    expect(notice).toHaveTextContent('Use synthetic text only.');
    // The notice is shown before the user submits: it precedes the Analyze action.
    expect(
      notice.compareDocumentPosition(screen.getByTestId('analyze-button')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Bottom disclosures start collapsed
    expect(screen.getByTestId('toggle-evaluation')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('toggle-methodology')).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps optional context and technical details collapsed by default while keeping critical warnings visible', () => {
    render(
      <MemoryRouter>
        <TrustLensContext.Provider
          value={{
            health: null,
            healthLoading: true,
            healthWarmingSlow: true,
            healthError: null,
            refreshHealth: async () => {},
            maxTextChars: 10000,
            maxContextNoteChars: 300,
            inputText: 'Test input text',
            setInputText: () => {},
            context: {
              audience: 'unknown',
              text_type: 'general',
              purpose: 'unknown',
              data_origin: 'unknown',
              context_note: null,
            },
            setContext: () => {},
            activeExample: null,
            loadExample: () => {},
            analysis: {
              status: 'partial',
              request_id: 'req-warn',
              final_risk: 'HIGH',
              models: {
                gptoss_student: {
                  model_id: 'gptoss_student',
                  display_name: 'GPT-OSS Student',
                  teacher: 'GPT-OSS-120B',
                  status: 'available',
                  label: 'LOW',
                  scores: { LOW: 0.8, MEDIUM: 0.15, HIGH: 0.05 },
                  scores_calibrated: false,
                  chunks_evaluated: 1,
                  chunk_aggregation: null,
                  version: 'v1',
                  error: null,
                },
                mistral_student: {
                  model_id: 'mistral_student',
                  display_name: 'Mistral Student',
                  teacher: 'Mistral-7B',
                  status: 'available',
                  label: 'HIGH',
                  scores: { LOW: 0.05, MEDIUM: 0.15, HIGH: 0.8 },
                  scores_calibrated: false,
                  chunks_evaluated: 1,
                  chunk_aggregation: null,
                  version: 'v1',
                  error: null,
                },
              },
              model_agreement: {
                status: 'disagree',
                labels: { gptoss_student: 'LOW', mistral_student: 'HIGH' },
                combined_label: 'MEDIUM',
                description: 'Models disagree (LOW vs HIGH).',
              },
              entities: [],
              factors: [{ id: 'f1', name: 'Sensitivity', level: 'HIGH', evidence: ['Test'], rule_ids: [] }],
              decision_source: 'protective_rule',
              triggered_rules: [
                { id: 'R-GOVID', name: 'Gov ID', effect: 'floor_high', description: 'SSN detected', entity_ids: [] },
              ],
              explanation: {
                summary: 'High risk detected.',
                model_note: 'Uncalibrated softmax scores.',
                rule_note: 'Raised by R-GOVID.',
                points: [],
              },
              recommendations: [{ id: 'rec1', priority: 'high', text: 'Remove SSN before sharing.', entity_ids: [] }],
              redacted_text: '[REDACTED]',
              review_required: true,
              review_reasons: ['Student disagreement across LOW and HIGH'],
              warnings: [
                { code: 'model_disagreement', message: 'Duplicate model disagreement warning' },
                { code: 'non_english', message: 'Input may contain unsupported text.' },
              ],
              model_versions: { gptoss_student: 'v1', mistral_student: 'v1' },
              latency_ms: { total: 42, models: 30, pii: 10, rules: 2 },
              input_stats: {
                characters: 15,
                utf16_length: 15,
                model_tokens: 5,
                chunks: 1,
                tagged_markup_detected: false,
                likely_english: false,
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
              disclaimer: 'Assessment aid only.',
            },
            analyzedTextSnapshot: 'Test input text',
            analyzedContextSnapshot: null,
            analyzing: false,
            analyzeWarmingSlow: false,
            analyzeError: null,
            runAnalysis: async () => {},
            cancelAnalysis: () => {},
            selectedEntityIds: [],
            setSelectedEntityIds: () => {},
            redactionStyle: 'placeholder',
            setRedactionStyle: () => {},
            selectionDirty: false,
            redactedText: '',
            setRedactedTextManual: () => {},
            redactedDirty: false,
            redacting: false,
            redactError: null,
            redactWarnings: [],
            appliedRedactions: [],
            skippedEntityIds: [],
            applySelectedRedaction: async () => {},
            comparison: null,
            comparing: false,
            compareError: null,
            runComparison: async () => {},
            clearComparison: () => {},
            clearWorkspace: () => {},
            examples: SYNTHETIC_DEMO_EXAMPLES,
            examplesSource: 'api',
            examplesLoading: false,
            isDevMockMode: false,
          }}
        >
          <HomePage />
        </TrustLensContext.Provider>
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('select-audience')).toBeNull();
    expect(screen.queryByTestId('model-card-gptoss')).toBeNull();
    expect(screen.queryByTestId('nist-factors-table')).toBeNull();

    expect(screen.getByTestId('incomplete-analysis-banner')).toBeInTheDocument();
    expect(screen.getByTestId('model-disagreement-banner')).toBeInTheDocument();
    expect(screen.getByTestId('review-required-banner')).toBeInTheDocument();
    expect(screen.getByTestId('backend-warnings-box')).toHaveTextContent(
      'Input may contain unsupported text.',
    );
    // Consolidated disagreement warning is NOT duplicated inside backend-warnings-box
    expect(screen.getByTestId('backend-warnings-box')).not.toHaveTextContent(
      'Duplicate model disagreement warning',
    );

    fireEvent.click(screen.getByTestId('toggle-tech-details'));
    expect(screen.getByTestId('model-card-gptoss')).toBeInTheDocument();
    expect(screen.getByTestId('nist-factors-table')).toBeInTheDocument();
  });

  it('invalidates stale analysis on original text or context change and protects against late responses', async () => {
    let resolveSlowAnalyze!: (res: Response) => void;
    const slowAnalyzePromise = new Promise<Response>((resolve) => {
      resolveSlowAnalyze = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            models: {
              gptoss_student: { status: 'loaded', version: 'v1', teacher: 'GPT-OSS-120B', device: 'cpu', detail: null },
              mistral_student: { status: 'loaded', version: 'v1', teacher: 'Mistral-7B', device: 'cpu', detail: null },
            },
            pii_detector: { status: 'ready', engine: 'presidio' },
            mock_mode: false,
            api_version: '1.0.0',
            limits: { max_text_chars: 10000, max_context_note_chars: 300, max_entity_ids: 500, rate_limit_per_minute: 30 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/examples')) {
        return new Response(JSON.stringify({ examples: SYNTHETIC_DEMO_EXAMPLES }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/analyze')) {
        return slowAnalyzePromise;
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <MemoryRouter>
        <TrustLensProvider>
          <HomePage />
        </TrustLensProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('analyzer-textarea')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('analyzer-textarea'), {
      target: { value: 'Old text before clear' },
    });
    fireEvent.click(screen.getByTestId('analyze-button'));
    expect(screen.getByTestId('analyzer-loading-state')).toBeInTheDocument();

    // User clicks Clear before slow response returns
    fireEvent.click(screen.getByTestId('clear-workspace-button'));
    expect(screen.getByTestId('analyzer-textarea')).toHaveValue('');
    expect(screen.queryByTestId('analyzer-loading-state')).toBeNull();

    // Resolve the stale in-flight request late: results must NOT reappear
    await act(async () => {
      resolveSlowAnalyze(
        new Response(
          JSON.stringify({
            final_risk: 'HIGH',
            models: {
              gptoss_student: { status: 'available', label: 'HIGH', scores: { LOW: 0.1, MEDIUM: 0.2, HIGH: 0.7 } },
              mistral_student: { status: 'available', label: 'HIGH', scores: { LOW: 0.1, MEDIUM: 0.2, HIGH: 0.7 } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    expect(screen.queryByTestId('analysis-results')).toBeNull();
  });

  it('invalidates stale analysis when original text or context changes and preserves manual edits across selection changes', async () => {
    const sampleText = 'Contact Rahul Verma at rahul@example.com';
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
      model_agreement: { status: 'agree', labels: { gptoss_student: 'MEDIUM', mistral_student: 'MEDIUM' }, combined_label: 'MEDIUM', description: 'Agree' },
      entities: [
        {
          id: 'ent_e1',
          type: 'EMAIL_ADDRESS',
          category: 'contact',
          label: 'Email address',
          start: sampleText.indexOf('rahul@example.com'),
          end: sampleText.length,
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
      input_stats: { characters: sampleText.length, utf16_length: sampleText.length, model_tokens: 8, chunks: 1, tagged_markup_detected: false, likely_english: true },
      context: { audience: 'unknown', text_type: 'general', purpose: 'unknown', data_origin: 'unknown', context_note: null },
      offset_encoding: 'utf-16',
      mock: false,
      disclaimer: 'Assessment aid.',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            models: {
              gptoss_student: { status: 'loaded', version: 'v1', teacher: 'GPT-OSS-120B', device: 'cpu', detail: null },
              mistral_student: { status: 'loaded', version: 'v1', teacher: 'Mistral-7B', device: 'cpu', detail: null },
            },
            pii_detector: { status: 'ready', engine: 'presidio' },
            mock_mode: false,
            api_version: '1.0.0',
            limits: { max_text_chars: 10000, max_context_note_chars: 300, max_entity_ids: 500, rate_limit_per_minute: 30 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/examples')) {
        return new Response(JSON.stringify({ examples: SYNTHETIC_DEMO_EXAMPLES }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/analyze')) {
        return new Response(JSON.stringify(analyzePayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/compare')) {
        return new Response(
          JSON.stringify({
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
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <MemoryRouter>
        <TrustLensProvider>
          <HomePage />
        </TrustLensProvider>
      </MemoryRouter>,
    );

    const textarea = screen.getByTestId('analyzer-textarea');
    fireEvent.change(textarea, { target: { value: sampleText } });
    fireEvent.click(screen.getByTestId('analyze-button'));

    await screen.findByTestId('analysis-results');

    // Open inline redaction, edit manually, run reassessment
    fireEvent.click(screen.getByTestId('reveal-redact-button'));
    const redBox = screen.getByTestId('redacted-textarea');
    fireEvent.change(redBox, { target: { value: 'Manual custom draft [EMAIL_1]' } });
    fireEvent.click(screen.getByTestId('compare-button'));
    await screen.findByTestId('comparison-results');

    // Toggling entity checkbox marks selection dirty WITHOUT overwriting manual edit
    fireEvent.click(screen.getByTestId('entity-checkbox-ent_e1'));
    expect(screen.getByTestId('unapplied-selection-banner')).toBeInTheDocument();
    expect(screen.getByTestId('redacted-textarea')).toHaveValue('Manual custom draft [EMAIL_1]');

    // Editing redacted text manually invalidates previous comparison
    fireEvent.change(redBox, { target: { value: 'Edited after compare' } });
    expect(screen.queryByTestId('comparison-results')).toBeNull();
    expect(screen.getByTestId('reassessment-required-banner')).toBeInTheDocument();

    // Changing Optional Context invalidates stale analysis & inline redaction
    fireEvent.click(screen.getByTestId('toggle-advanced-context'));
    fireEvent.change(screen.getByTestId('select-audience'), { target: { value: 'public' } });
    expect(screen.queryByTestId('analysis-results')).toBeNull();
    expect(screen.queryByTestId('redact-section')).toBeNull();

    // Re-run analysis and verify editing original text also invalidates stale analysis
    fireEvent.click(screen.getByTestId('analyze-button'));
    await screen.findByTestId('analysis-results');
    fireEvent.change(textarea, { target: { value: `${sampleText} edited` } });
    expect(screen.queryByTestId('analysis-results')).toBeNull();
  });
});
