import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvaluationSection } from '../../../frontend/src/components/EvaluationSection';

describe('EvaluationSection provenance, ordering, and derived human-benchmark summary', () => {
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

    render(<EvaluationSection />);

    const historicalSection = await screen.findByTestId('historical-results-section');
    expect(historicalSection).toHaveTextContent('Base Paper Table II Reference');
    expect(historicalSection).toHaveTextContent('Historical Paper');
    expect(historicalSection).not.toHaveTextContent('Measured (TrustLens)');

    const currentSection = screen.getByTestId('metrics-section-measured_students');
    expect(currentSection).toHaveTextContent('GPT-OSS-120B DistilBERT Student');
    expect(currentSection).toHaveTextContent('Measured (TrustLens)');
    expect(currentSection).not.toHaveTextContent('Base Paper DistilBERT');
  });

  it('leads with human_eval_systems before training experiments and derives confusion counts dynamically', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          generated_at: '2026-12-06T13:35:00Z',
          sections: [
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
            {
              id: 'measured_students',
              title: 'Newly trained DistilBERT students',
              provenance: 'measured',
              runs: {
                gptoss_aug: { teacher: 'gptoss', train_rows: 12337 },
              },
            },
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
                    LOW: { precision: 0.7785, recall: 0.7785, f1: 0.7785, support: 149 },
                    MEDIUM: { precision: 0.4222, recall: 0.3393, f1: 0.3762, support: 56 },
                    HIGH: { precision: 0.2679, recall: 0.3333, f1: 0.297, support: 45 },
                  },
                  confusion_matrix: {
                    labels: ['LOW', 'MEDIUM', 'HIGH'],
                    matrix: [
                      [116, 9, 24],
                      [20, 19, 17],
                      [13, 17, 15],
                    ],
                  },
                  high_false_negatives: 30,
                  high_predicted_low: 13,
                  rule_raised_count: 1,
                },
                mistral_student: {
                  n: 250,
                  accuracy: 0.588,
                  macro_f1: 0.4903,
                  weighted_f1: 0.599,
                  per_class: {
                    HIGH: { precision: 0.3077, recall: 0.4444, f1: 0.3636, support: 45 },
                  },
                },
              },
            },
            {
              id: 'functional_suite',
              title: 'Synthetic functional suite (45 cases)',
              provenance: 'synthetic_functional',
              systems: {
                trustlens_final: {
                  accuracy: 0.8,
                  macro_f1: 0.8007,
                  HIGH_recall: 0.8,
                  n: 45,
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<EvaluationSection />);

    const humanSection = await screen.findByTestId('metrics-section-human_eval_systems');
    const trainingSection = screen.getByTestId('metrics-section-measured_students');
    const functionalSection = screen.getByTestId('metrics-section-functional_suite');

    // Lead with Human Benchmark BEFORE training experiments and functional suite
    expect(
      humanSection.compareDocumentPosition(trainingSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      trainingSection.compareDocumentPosition(functionalSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(humanSection).toHaveTextContent('149 LOW');
    expect(humanSection).toHaveTextContent('56 MEDIUM');
    expect(humanSection).toHaveTextContent('45 HIGH');
    expect(humanSection).toHaveTextContent('detected 15 of 45 HIGH');
    expect(humanSection).toHaveTextContent('missed 30 (including 13 classified LOW)');
    expect(humanSection).toHaveTextContent('60.0%');
    expect(humanSection).toHaveTextContent('33.3%');
    expect(humanSection).toHaveTextContent('44.4%');

    // Functional suite stays clearly separated as synthetic
    expect(functionalSection).toHaveTextContent('Synthetic Functional Check');
    expect(functionalSection).toHaveTextContent('Do not interpret this suite as real-text accuracy');

    const historicalSection = screen.getByTestId('historical-results-section');
    expect(historicalSection).toHaveTextContent('GPT-OSS-120B Teacher');
    expect(historicalSection).not.toHaveTextContent('Measured (TrustLens)');
  });

  it('shows explicit error state with Retry when /api/metrics fails and Evaluation pending when incomplete', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Metrics service offline' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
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

    render(<EvaluationSection />);

    const errorAlert = await screen.findByTestId('evaluation-error');
    expect(errorAlert).toHaveTextContent('Metrics service offline');

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    const section = await screen.findByTestId('metrics-section-trustlens_students');
    expect(section).toHaveTextContent('Evaluation Pending');
    expect(section).toHaveTextContent('Evaluation pending');
  });
});
