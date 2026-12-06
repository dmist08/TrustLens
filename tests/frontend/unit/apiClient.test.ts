import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeText,
  compareTexts,
  fetchHealth,
  fetchMethodology,
  fetchMetrics,
  IS_DEV_MOCK_MODE,
  normalizeAnalyzeResponse,
  redactText,
  TrustLensApiError,
} from '../../../frontend/src/api/client';

describe('API client contract conformance & invalid response hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps IS_DEV_MOCK_MODE disabled by default unless VITE_USE_MOCKS=true in dev', () => {
    expect(IS_DEV_MOCK_MODE).toBe(false);
  });

  it('sends strict AnalyzeRequest with null context_note when blank', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'partial',
          request_id: 'req-1',
          final_risk: 'LOW',
          models: {
            gptoss_student: {
              model_id: 'gptoss_student',
              display_name: 'DistilBERT (GPT-OSS-120B labels)',
              teacher: 'GPT-OSS-120B',
              status: 'unavailable',
              label: null,
              scores: null,
              scores_calibrated: false,
              chunks_evaluated: 0,
              version: null,
              error: 'Model not loaded',
            },
            mistral_student: {
              model_id: 'mistral_student',
              display_name: 'DistilBERT (Mistral-7B labels)',
              teacher: 'Mistral-7B',
              status: 'available',
              label: 'LOW',
              scores: { LOW: 0.88, MEDIUM: 0.09, HIGH: 0.03 },
              scores_calibrated: false,
              chunks_evaluated: 1,
              version: '1.0',
              error: null,
            },
          },
          model_agreement: {
            status: 'single_model',
            labels: { gptoss_student: null, mistral_student: 'LOW' },
            combined_label: 'LOW',
            description: 'Only Mistral student available.',
          },
          entities: [],
          factors: [],
          decision_source: 'single_model',
          triggered_rules: [],
          explanation: {
            summary: 'LOW risk',
            model_note: 'Uncalibrated softmax scores.',
            rule_note: null,
            points: [],
          },
          recommendations: [],
          redacted_text: 'Hello',
          review_required: true,
          review_reasons: ['Single model only'],
          warnings: [{ code: 'model_unavailable', message: 'GPT-OSS unavailable' }],
          model_versions: { gptoss_student: null, mistral_student: '1.0' },
          latency_ms: { total: 25, models: 20, pii: 3, rules: 2 },
          input_stats: {
            characters: 5,
            utf16_length: 5,
            model_tokens: 3,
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
          disclaimer: 'Assessment aid only.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await analyzeText({
      text: 'Hello',
      audience: 'unknown',
      text_type: 'general',
      purpose: 'unknown',
      data_origin: 'unknown',
      context_note: '   ',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({
      text: 'Hello',
      audience: 'unknown',
      text_type: 'general',
      purpose: 'unknown',
      data_origin: 'unknown',
      context_note: null,
    });

    expect(res.models.gptoss_student.status).toBe('unavailable');
    expect(res.models.gptoss_student.label).toBeNull();
    expect(res.models.mistral_student.label).toBe('LOW');
    expect(res.review_required).toBe(true);
  });

  it('sends strict RedactRequest and CompareRequest keys matching OpenAPI v1.0.0', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/api/redact')) {
        return new Response(
          JSON.stringify({
            request_id: 'r1',
            redacted_text: 'Hi [PERSON_1]',
            applied: [],
            skipped_entity_ids: [],
            reassessment: null,
            warnings: [],
            disclaimer: 'Notice',
            offset_encoding: 'utf-16',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          request_id: 'c1',
          original: normalizeAnalyzeResponse(
            {
              final_risk: 'HIGH',
              models: { gptoss_student: {}, mistral_student: {} },
            },
            'Hi Alice',
          ),
          edited: normalizeAnalyzeResponse(
            {
              final_risk: 'LOW',
              models: { gptoss_student: {}, mistral_student: {} },
            },
            'Hi [PERSON_1]',
          ),
          delta: {
            original_risk: 'HIGH',
            edited_risk: 'LOW',
            change: 'decreased',
            original_entity_count: 1,
            edited_entity_count: 0,
            remaining_high_sensitivity: 0,
            same_model_versions: true,
          },
          disclaimer: 'Notice',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await redactText({
      text: 'Hi Alice',
      entity_ids: ['ent_1'],
      style: 'placeholder',
      reassess: false,
      audience: 'private',
      text_type: 'general',
      purpose: 'review',
      data_origin: 'synthetic',
      context_note: null,
    });

    const redactBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(Object.keys(redactBody).sort()).toEqual([
      'audience',
      'context_note',
      'data_origin',
      'entity_ids',
      'purpose',
      'reassess',
      'style',
      'text',
      'text_type',
    ]);

    await compareTexts({
      original_text: 'Hi Alice',
      edited_text: 'Hi [PERSON_1]',
      audience: 'private',
      text_type: 'general',
      purpose: 'review',
      data_origin: 'synthetic',
      context_note: null,
    });

    const compareBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
    expect(Object.keys(compareBody).sort()).toEqual([
      'audience',
      'context_note',
      'data_origin',
      'edited_text',
      'original_text',
      'purpose',
      'text_type',
    ]);
  });

  it('parses structured backend ErrorResponse envelope', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'text_too_long',
            message: 'Text exceeds 10000 characters',
            details: [{ field: 'text', message: 'Max length is 10000' }],
            request_id: 'err-99',
          },
        }),
        { status: 413, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      analyzeText({
        text: 'abc',
        audience: 'unknown',
        text_type: 'general',
        purpose: 'unknown',
        data_origin: 'unknown',
        context_note: null,
      }),
    ).rejects.toMatchObject({
      info: {
        statusCode: 413,
        code: 'text_too_long',
        message: 'Text exceeds 10000 characters',
        requestId: 'err-99',
      },
    } satisfies Partial<TrustLensApiError>);
  });

  it('rejects invalid HTTP 200 responses (HTML SPA fallback, malformed JSON, missing final_risk, bad metrics/methodology)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    await expect(fetchHealth()).rejects.toMatchObject({
      info: { code: 'invalid_response' },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{not valid json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(fetchMetrics()).rejects.toMatchObject({
      info: { code: 'invalid_response' },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(
      analyzeText({
        text: 'abc',
        audience: 'unknown',
        text_type: 'general',
        purpose: 'unknown',
        data_origin: 'unknown',
        context_note: null,
      }),
    ).rejects.toMatchObject({
      info: { code: 'invalid_response' },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ pipeline: [], labels: null, nist_factors: null }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    const meth = await fetchMethodology();
    expect(meth.labels).toEqual({});
    expect(meth.nist_factors).toEqual([]);
    expect(meth.limitations).toEqual([]);
  });
});
