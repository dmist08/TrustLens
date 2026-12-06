import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HighlightedText } from '../../../frontend/src/components/HighlightedText';
import { ModelPredictionCard } from '../../../frontend/src/components/ModelPredictionCard';
import {
  getExampleCategory,
  groupExamplesByCategory,
  SYNTHETIC_DEMO_EXAMPLES,
} from '../../../frontend/src/data/demoExamples';
import { AnalyzerPage } from '../../../frontend/src/pages/AnalyzerPage';
import { TrustLensContext } from '../../../frontend/src/state/useTrustLens';
import type { DetectedEntity } from '../../../frontend/src/types/api';

describe('Security and honest state rendering in components', () => {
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

  it('keeps all 14 synthetic examples organized into readable categories', () => {
    expect(SYNTHETIC_DEMO_EXAMPLES).toHaveLength(14);
    const groups = groupExamplesByCategory(SYNTHETIC_DEMO_EXAMPLES);
    expect(groups.length).toBe(4);
    const total = groups.reduce((acc, g) => acc + g.items.length, 0);
    expect(total).toBe(14);
    for (const ex of SYNTHETIC_DEMO_EXAMPLES) {
      expect(getExampleCategory(ex)).toBeTruthy();
    }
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
              factors: [{ id: 'f1', name: 'Sensitivity', level: 'HIGH', evidence: ['Test'] }],
              decision_source: 'rule_floor',
              triggered_rules: [
                { id: 'R-GOVID', name: 'Gov ID', effect: 'floor_high', description: 'SSN detected' },
              ],
              explanation: {
                summary: 'High risk detected.',
                model_note: 'Uncalibrated softmax scores.',
                rule_note: 'Raised by R-GOVID.',
                points: [],
              },
              recommendations: [{ id: 'rec1', priority: 'high', text: 'Remove SSN before sharing.' }],
              redacted_text: '[REDACTED]',
              review_required: true,
              review_reasons: ['Student disagreement across LOW and HIGH'],
              warnings: [{ code: 'non_english_input', message: 'Input may contain unsupported text.' }],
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
            analyzing: false,
            analyzeWarmingSlow: false,
            analyzeError: null,
            runAnalysis: async () => {},
            cancelAnalysis: () => {},
            selectedEntityIds: [],
            setSelectedEntityIds: () => {},
            redactionStyle: 'placeholder',
            setRedactionStyle: () => {},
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
          <AnalyzerPage />
        </TrustLensContext.Provider>
      </MemoryRouter>,
    );

    // Optional Context and Technical Details start collapsed
    expect(screen.queryByTestId('select-audience')).toBeNull();
    expect(screen.queryByTestId('model-card-gptoss')).toBeNull();
    expect(screen.queryByTestId('nist-factors-table')).toBeNull();

    // Critical warnings stay immediately visible outside collapsed panels
    expect(screen.getByTestId('incomplete-analysis-banner')).toBeInTheDocument();
    expect(screen.getByTestId('model-disagreement-banner')).toBeInTheDocument();
    expect(screen.getByTestId('review-required-banner')).toBeInTheDocument();
    expect(screen.getByTestId('backend-warnings-box')).toHaveTextContent(
      'Input may contain unsupported text.',
    );

    // Expanding Technical Details reveals individual models, rules, and NIST factors
    fireEvent.click(screen.getByTestId('toggle-tech-details'));
    expect(screen.getByTestId('model-card-gptoss')).toBeInTheDocument();
    expect(screen.getByTestId('nist-factors-table')).toBeInTheDocument();
  });
});
