import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvaluationPage } from '../../../frontend/src/pages/EvaluationPage';

describe('EvaluationPage provenance separation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never labels historical_paper or historical_recomputed metrics as Measured (TrustLens)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          generated_at: '2026-12-06T12:00:00Z',
          sections: [
            {
              id: 'measured_students',
              title: 'New TrustLens Students',
              provenance: 'measured',
              models: [
                {
                  name: 'GPT-OSS-120B DistilBERT Student',
                  status: 'available',
                  provenance: 'measured',
                  split: 'Held-out test',
                  accuracy: 0.84,
                  macro_f1: 0.81,
                  weighted_f1: 0.83,
                  n: 1200,
                },
              ],
            },
            {
              id: 'paper_table_ii',
              title: 'Base Paper Table II Reference',
              provenance: 'historical_paper',
              models: [
                {
                  name: 'Base Paper DistilBERT',
                  status: 'available',
                  provenance: 'historical_paper',
                  split: 'Paper Survey Set',
                  accuracy: 0.61,
                  macro_f1: 0.54,
                  weighted_f1: 0.58,
                  n: 250,
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<EvaluationPage />);

    const historicalSection = await screen.findByTestId('historical-results-section');
    expect(historicalSection).toHaveTextContent('Base Paper Table II Reference');
    expect(historicalSection).toHaveTextContent('Historical Paper');
    expect(historicalSection).not.toHaveTextContent('Measured (TrustLens)');

    const currentSection = screen.getByTestId('metrics-section-measured_students');
    expect(currentSection).toHaveTextContent('GPT-OSS-120B DistilBERT Student');
    expect(currentSection).toHaveTextContent('Measured (TrustLens)');
    expect(currentSection).not.toHaveTextContent('Base Paper DistilBERT');
  });

  it('renders real metrics_summary.json systems/runs sections and keeps historical systems separate', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          generated_at: '2026-12-06T13:35:00Z',
          sections: [
            {
              id: 'human_eval_systems',
              title: 'Systems on the 250 human-annotated samples',
              provenance: 'measured',
              systems: {
                trustlens_final: {
                  n: 250,
                  accuracy: 0.6,
                  macro_f1: 0.4839,
                  weighted_f1: 0.6017,
                  per_class: {
                    HIGH: { precision: 0.2679, recall: 0.3333, f1: 0.297, support: 45 },
                  },
                  high_false_negatives: 30,
                  rule_raised_count: 1,
                },
              },
            },
            {
              id: 'historical_paper',
              title: 'Paper-reported results (human evaluation, n=250)',
              provenance: 'historical_paper',
              systems: {
                teacher_gptoss: {
                  accuracy: 0.664,
                  macro_f1: 0.503,
                  weighted_f1: 0.612,
                  per_class_recall: { LOW: 0.92, MEDIUM: 0.12, HIGH: 0.49 },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<EvaluationPage />);

    const humanSection = await screen.findByTestId('metrics-section-human_eval_systems');
    expect(humanSection).toHaveTextContent('TrustLens Final (Models + Rules)');
    expect(humanSection).toHaveTextContent('60.0%');
    expect(humanSection).toHaveTextContent('33.3%');

    const historicalSection = screen.getByTestId('historical-results-section');
    expect(historicalSection).toHaveTextContent('GPT-OSS-120B Teacher');
    expect(historicalSection).toHaveTextContent('66.4%');
    expect(historicalSection).not.toHaveTextContent('Measured (TrustLens)');
  });

  it('shows explicit Evaluation pending when numbers are missing rather than fabricating metrics', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          generated_at: null,
          sections: [
            {
              id: 'trustlens_students',
              title: 'TrustLens Student Evaluation',
              provenance: 'incomplete',
              models: [
                {
                  name: 'Mistral-7B DistilBERT Student',
                  status: 'pending',
                  provenance: 'incomplete',
                  split: 'Held-out split',
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<EvaluationPage />);

    const section = await screen.findByTestId('metrics-section-trustlens_students');
    expect(section).toHaveTextContent('Evaluation Pending');
    expect(section).toHaveTextContent('Evaluation pending');
  });
});
