import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, '..', 'screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const HEALTH_READY = {
  status: 'ready',
  models: {
    gptoss_student: {
      status: 'loaded',
      version: 'gptoss_aug-v1',
      teacher: 'GPT-OSS-120B',
      device: 'cpu',
      detail: null,
    },
    mistral_student: {
      status: 'loaded',
      version: 'mistral_aug-v1',
      teacher: 'Mistral-7B',
      device: 'cpu',
      detail: null,
    },
  },
  pii_detector: { status: 'ready', engine: 'presidio+spacy+custom' },
  mock_mode: false,
  api_version: '1.0.0',
  limits: {
    max_text_chars: 10000,
    max_context_note_chars: 300,
    max_entity_ids: 500,
    rate_limit_per_minute: 30,
  },
};

function makeAnalyzePayload(text: string, overrides: Record<string, unknown> = {}) {
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const phoneMatch = text.match(/\+1 555-013-4421/);
  const nameMatch = text.match(/Rahul Verma/);
  const mrnMatch = text.match(/00482913/);

  const entities = [];
  if (nameMatch && nameMatch.index !== undefined) {
    entities.push({
      id: 'ent_name_1',
      type: 'PERSON',
      category: 'identity',
      label: 'Person name',
      start: nameMatch.index,
      end: nameMatch.index + nameMatch[0].length,
      source: 'presidio',
      detector_score: 0.88,
      status: 'confirmed',
      sensitivity: 'moderate',
      redactable: true,
      placeholder: '[PERSON_1]',
      validation: null,
    });
  }
  if (phoneMatch && phoneMatch.index !== undefined) {
    entities.push({
      id: 'ent_phone_1',
      type: 'PHONE_NUMBER',
      category: 'contact',
      label: 'Phone number',
      start: phoneMatch.index,
      end: phoneMatch.index + phoneMatch[0].length,
      source: 'presidio',
      detector_score: 0.84,
      status: 'confirmed',
      sensitivity: 'moderate',
      redactable: true,
      placeholder: '[PHONE_1]',
      validation: null,
    });
  }
  if (emailMatch && emailMatch.index !== undefined) {
    entities.push({
      id: 'ent_email_1',
      type: 'EMAIL_ADDRESS',
      category: 'contact',
      label: 'Email address',
      start: emailMatch.index,
      end: emailMatch.index + emailMatch[0].length,
      source: 'presidio',
      detector_score: 0.99,
      status: 'confirmed',
      sensitivity: 'moderate',
      redactable: true,
      placeholder: '[EMAIL_1]',
      validation: null,
    });
  }
  if (mrnMatch && mrnMatch.index !== undefined) {
    entities.push({
      id: 'ent_mrn_1',
      type: 'MEDICAL_RECORD_NUMBER',
      category: 'health',
      label: 'Medical record number',
      start: mrnMatch.index,
      end: mrnMatch.index + mrnMatch[0].length,
      source: 'context',
      detector_score: 0.92,
      status: 'confirmed',
      sensitivity: 'high',
      redactable: true,
      placeholder: '[MRN_1]',
      validation: 'context_keyword',
    });
  }

  const isLowPlain =
    entities.length === 0 && /retrospective|build times|gardening/i.test(text);
  const isHighMedical = /MRN:\s*00482913|diabetes/i.test(text);

  if (isLowPlain) {
    return {
      status: 'ok',
      request_id: 'pw-req-low',
      final_risk: 'LOW',
      models: {
        gptoss_student: {
          model_id: 'gptoss_student',
          display_name: 'DistilBERT (GPT-OSS-120B labels)',
          teacher: 'GPT-OSS-120B',
          status: 'available',
          label: 'LOW',
          scores: { LOW: 0.91, MEDIUM: 0.07, HIGH: 0.02 },
          scores_calibrated: false,
          chunks_evaluated: 1,
          chunk_aggregation: null,
          version: 'gptoss_aug-v1',
          error: null,
        },
        mistral_student: {
          model_id: 'mistral_student',
          display_name: 'DistilBERT (Mistral-7B labels)',
          teacher: 'Mistral-7B',
          status: 'available',
          label: 'LOW',
          scores: { LOW: 0.89, MEDIUM: 0.08, HIGH: 0.03 },
          scores_calibrated: false,
          chunks_evaluated: 1,
          chunk_aggregation: null,
          version: 'mistral_aug-v1',
          error: null,
        },
      },
      model_agreement: {
        status: 'agree',
        labels: { gptoss_student: 'LOW', mistral_student: 'LOW' },
        combined_label: 'LOW',
        description: 'Both student models predicted LOW.',
      },
      entities: [],
      factors: [
        { id: 'identifiability', name: 'Identifiability', level: 'low', evidence: ['No identifiable individuals detected'], rule_ids: [] },
      ],
      decision_source: 'models_agree',
      triggered_rules: [],
      explanation: {
        summary: 'Assessed LOW: both student models agree and no protective rule required a higher level.',
        model_note: 'DistilBERT outputs are uncalibrated statistical predictions.',
        rule_note: null,
        points: [{ kind: 'entity', text: 'No confirmed personal identifiers were detected.' }],
      },
      recommendations: [
        { id: 'rec-none', priority: 'low', text: 'No specific action identified. Re-check if the text or intended audience changes.', entity_ids: [] },
      ],
      redacted_text: text,
      review_required: false,
      review_reasons: [],
      warnings: [
        {
          code: 'low_not_guaranteed_safe',
          message: 'LOW means no strong privacy-risk indicators were found. It does not guarantee the text is safe to share: detection can miss information, and audience and purpose matter.',
        },
      ],
      model_versions: { gptoss_student: 'gptoss_aug-v1', mistral_student: 'mistral_aug-v1' },
      latency_ms: { total: 36.4, models: 28.0, pii: 6.2, rules: 2.2 },
      input_stats: {
        characters: Array.from(text).length,
        utf16_length: text.length,
        model_tokens: 28,
        chunks: 1,
        tagged_markup_detected: false,
        likely_english: true,
      },
      context: { audience: 'internal_team', text_type: 'general', purpose: 'review', data_origin: 'synthetic', context_note: null },
      offset_encoding: 'utf-16',
      mock: false,
      disclaimer: 'TrustLens is an assessment aid, not legal advice. Redaction does not guarantee anonymity.',
      ...overrides,
    };
  }

  if (isHighMedical) {
    return {
      status: 'ok',
      request_id: 'pw-req-high',
      final_risk: 'HIGH',
      models: {
        gptoss_student: {
          model_id: 'gptoss_student',
          display_name: 'DistilBERT (GPT-OSS-120B labels)',
          teacher: 'GPT-OSS-120B',
          status: 'available',
          label: 'MEDIUM',
          scores: { LOW: 0.14, MEDIUM: 0.62, HIGH: 0.24 },
          scores_calibrated: false,
          chunks_evaluated: 1,
          chunk_aggregation: null,
          version: 'gptoss_aug-v1',
          error: null,
        },
        mistral_student: {
          model_id: 'mistral_student',
          display_name: 'DistilBERT (Mistral-7B labels)',
          teacher: 'Mistral-7B',
          status: 'available',
          label: 'HIGH',
          scores: { LOW: 0.04, MEDIUM: 0.21, HIGH: 0.75 },
          scores_calibrated: false,
          chunks_evaluated: 1,
          chunk_aggregation: null,
          version: 'mistral_aug-v1',
          error: null,
        },
      },
      model_agreement: {
        status: 'disagree',
        labels: { gptoss_student: 'MEDIUM', mistral_student: 'HIGH' },
        combined_label: 'MEDIUM',
        description: 'GPT-OSS student predicted MEDIUM while Mistral student predicted HIGH.',
      },
      entities,
      factors: [
        { id: 'identifiability', name: 'Identifiability', level: 'high', evidence: ['Medical record number detected'], rule_ids: ['R-HEALTH'] },
        { id: 'sensitivity', name: 'Data field sensitivity', level: 'high', evidence: ['Health condition linked to identifier'], rule_ids: ['R-HEALTH'] },
      ],
      decision_source: 'protective_rule',
      triggered_rules: [
        {
          id: 'R-HEALTH',
          name: 'Identifiable health information',
          effect: 'floor_high',
          description: 'Health information linked to an identifiable person or medical record ID.',
          entity_ids: entities.map((e) => e.id),
        },
      ],
      explanation: {
        summary: 'Assessed HIGH: protective rule R-HEALTH raised risk from model-only MEDIUM due to identifiable medical record details.',
        model_note: 'DistilBERT outputs are uncalibrated statistical predictions.',
        rule_note: 'Protective rule R-HEALTH (Identifiable health information) raised final risk to HIGH.',
        points: [{ kind: 'entity', text: `${entities.length} confirmed item(s) detected.` }],
      },
      recommendations: [
        { id: 'rec-health', priority: 'high', text: 'Separate health details from names, dates of birth, and medical record numbers before sharing.', entity_ids: entities.map((e) => e.id) },
      ],
      redacted_text: text.replace(/00482913/g, '[MRN_1]'),
      review_required: true,
      review_reasons: ['Student models disagree (MEDIUM vs HIGH)'],
      warnings: [
        { code: 'model_disagreement', message: 'Duplicate disagreement text that must be consolidated.' },
      ],
      model_versions: { gptoss_student: 'gptoss_aug-v1', mistral_student: 'mistral_aug-v1', pii_detector: 'presidio-2.2', rules: '1.0.0' },
      latency_ms: { total: 49.1, models: 34.0, pii: 12.1, rules: 3.0 },
      input_stats: {
        characters: Array.from(text).length,
        utf16_length: text.length,
        model_tokens: 46,
        chunks: 1,
        tagged_markup_detected: false,
        likely_english: true,
      },
      context: { audience: 'internal_team', text_type: 'medical', purpose: 'ai_processing', data_origin: 'synthetic', context_note: null },
      offset_encoding: 'utf-16',
      mock: false,
      disclaimer: 'TrustLens is an assessment aid, not legal advice. Redaction does not guarantee anonymity.',
      ...overrides,
    };
  }

  return {
    status: 'ok',
    request_id: 'pw-req-med',
    final_risk: 'MEDIUM',
    models: {
      gptoss_student: {
        model_id: 'gptoss_student',
        display_name: 'DistilBERT (GPT-OSS-120B labels)',
        teacher: 'GPT-OSS-120B',
        status: 'available',
        label: 'MEDIUM',
        scores: { LOW: 0.11, MEDIUM: 0.68, HIGH: 0.21 },
        scores_calibrated: false,
        chunks_evaluated: 1,
        chunk_aggregation: null,
        version: 'gptoss_aug-v1',
        error: null,
      },
      mistral_student: {
        model_id: 'mistral_student',
        display_name: 'DistilBERT (Mistral-7B labels)',
        teacher: 'Mistral-7B',
        status: 'available',
        label: 'HIGH',
        scores: { LOW: 0.06, MEDIUM: 0.38, HIGH: 0.56 },
        scores_calibrated: false,
        chunks_evaluated: 1,
        chunk_aggregation: null,
        version: 'mistral_aug-v1',
        error: null,
      },
    },
    model_agreement: {
      status: 'disagree',
      labels: { gptoss_student: 'MEDIUM', mistral_student: 'HIGH' },
      combined_label: 'MEDIUM',
      description: 'GPT-OSS student predicted MEDIUM while Mistral student predicted HIGH.',
    },
    entities,
    factors: [
      { id: 'identifiability', name: 'Identifiability', level: 'high', evidence: ['Full name paired with direct phone and email contact details'], rule_ids: ['R-ID-LINK'] },
      { id: 'quantity', name: 'Quantity of PII', level: 'moderate', evidence: [`${entities.length} identifier span(s) located`], rule_ids: [] },
    ],
    decision_source: 'disagreement_policy',
    triggered_rules: [
      {
        id: 'R-ID-LINK',
        name: 'Multiple linkable identifiers',
        effect: 'floor_medium',
        description: 'Name appears together with multiple direct contact identifiers.',
        entity_ids: entities.map((e) => e.id),
      },
    ],
    explanation: {
      summary: 'Assessed MEDIUM risk due to linkable personal contact details and model disagreement.',
      model_note: 'DistilBERT outputs are uncalibrated statistical predictions.',
      rule_note: 'Protective rule R-ID-LINK sets a minimum of MEDIUM.',
      points: [{ kind: 'entity', text: `${entities.length} confirmed identifier(s) detected.` }],
    },
    recommendations: [
      { id: 'rec-1', priority: 'high', text: 'Redact phone number and email address before broader sharing.', entity_ids: ['ent_phone_1', 'ent_email_1'] },
    ],
    redacted_text: text
      .replace(/Rahul Verma/g, '[PERSON_1]')
      .replace(/\+1 555-013-4421/g, '[PHONE_1]')
      .replace(/rahul\.verma\.home@example\.com/g, '[EMAIL_1]'),
    review_required: true,
    review_reasons: ['Student models disagree (MEDIUM vs HIGH)'],
    warnings: [],
    model_versions: { gptoss_student: 'gptoss_aug-v1', mistral_student: 'mistral_aug-v1', pii_detector: 'presidio-2.2', rules: '1.0.0' },
    latency_ms: { total: 44.2, models: 31.0, pii: 10.1, rules: 3.1 },
    input_stats: {
      characters: Array.from(text).length,
      utf16_length: text.length,
      model_tokens: 42,
      chunks: 1,
      tagged_markup_detected: false,
      likely_english: true,
    },
    context: { audience: 'organization', text_type: 'email', purpose: 'review', data_origin: 'synthetic', context_note: null },
    offset_encoding: 'utf-16',
    mock: false,
    disclaimer: 'TrustLens is an assessment aid, not legal advice. Redaction does not guarantee anonymity.',
    ...overrides,
  };
}

const METRICS_PAYLOAD = {
  generated_at: '2026-12-06T13:35:47Z',
  sections: [
    {
      id: 'historical_paper',
      title: 'Paper-reported results (human evaluation, n=250)',
      provenance: 'historical_paper',
      systems: {
        teacher_gptoss: { accuracy: 0.664, macro_f1: 0.503, weighted_f1: 0.612, per_class_recall: { LOW: 0.92, MEDIUM: 0.12, HIGH: 0.49 } },
        student_mistral: { accuracy: 0.564, macro_f1: 0.475, weighted_f1: 0.581, per_class_recall: { LOW: 0.68, MEDIUM: 0.27, HIGH: 0.53 } },
      },
    },
    {
      id: 'measured_students',
      title: 'Newly trained DistilBERT students',
      provenance: 'measured',
      runs: {
        gptoss_aug: { version: 'gptoss_aug-v1', teacher: 'gptoss', train_rows: 12337, human_eval: { accuracy: 0.512, macro_f1: 0.3686, per_class: { HIGH: { recall: 0.0444 } } }, latency_cpu_ms: { tokens_256_ms_median: 151.9 } },
        mistral_aug: { version: 'mistral_aug-v1', teacher: 'mistral', train_rows: 10180, human_eval: { accuracy: 0.588, macro_f1: 0.4903, per_class: { HIGH: { recall: 0.4444 } } }, latency_cpu_ms: { tokens_256_ms_median: 146.2 } },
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
            LOW: { precision: 0.8074, recall: 0.7315, f1: 0.7676, support: 149 },
            MEDIUM: { precision: 0.36, recall: 0.3214, f1: 0.3396, support: 56 },
            HIGH: { precision: 0.3077, recall: 0.4444, f1: 0.3636, support: 45 },
          },
          high_false_negatives: 25,
        },
      },
    },
    {
      id: 'functional_suite',
      title: 'Synthetic functional suite (45 rubric-labelled cases; not an accuracy estimate on real text)',
      provenance: 'synthetic_functional',
      n: 45,
      systems: {
        trustlens_final: { accuracy: 0.8, macro_f1: 0.8007, weighted_f1: 0.8007, HIGH_recall: 0.8, high_false_negatives: 3, n: 45 },
      },
    },
  ],
};

async function attachApiMocks(page: Page) {
  await page.route('**/api/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.endsWith('/api/health')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(HEALTH_READY),
      });
    }

    if (url.endsWith('/api/examples')) {
      return route.fulfill({ status: 404, body: 'Not found' });
    }

    if (url.endsWith('/api/analyze') && method === 'POST') {
      const reqBody = JSON.parse(route.request().postData() || '{}');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeAnalyzePayload(reqBody.text || '')),
      });
    }

    if (url.endsWith('/api/redact') && method === 'POST') {
      const reqBody = JSON.parse(route.request().postData() || '{}');
      const text: string = reqBody.text || '';
      // API contract: entity_ids null = every redactable entity detected in this text (bulk form).
      const ids: string[] =
        reqBody.entity_ids === null
          ? (makeAnalyzePayload(text).entities as Array<{ id: string; redactable: boolean }>)
              .filter((e) => e.redactable)
              .map((e) => e.id)
          : reqBody.entity_ids || [];
      let redacted = text;
      if (ids.includes('ent_email_1')) {
        redacted = redacted.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_1]');
      }
      if (ids.includes('ent_phone_1')) {
        redacted = redacted.replace(/\+1 555-013-4421/g, '[PHONE_1]');
      }
      if (ids.includes('ent_name_1')) {
        redacted = redacted.replace(/Rahul Verma/g, '[PERSON_1]');
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          request_id: 'pw-redact-1',
          redacted_text: redacted,
          applied: ids.map((id) => ({
            entity_id: id,
            type: 'PII',
            placeholder: '[REDACTED]',
            original_start: 0,
            original_end: 1,
            redacted_start: 0,
            redacted_end: 1,
          })),
          skipped_entity_ids: [],
          reassessment: null,
          warnings: [],
          disclaimer: 'Redaction does not guarantee anonymity.',
          offset_encoding: 'utf-16',
        }),
      });
    }

    if (url.endsWith('/api/compare') && method === 'POST') {
      const reqBody = JSON.parse(route.request().postData() || '{}');
      const origPayload = makeAnalyzePayload(reqBody.original_text || '');
      const editedText: string = reqBody.edited_text || '';
      const hasAddedSecret = /SSN|123-45-6789/i.test(editedText);
      const stillHasPhone = /\+1 555-013-4421/.test(editedText);

      const editedRisk = hasAddedSecret
        ? 'HIGH'
        : stillHasPhone
          ? 'MEDIUM'
          : 'LOW';
      const change =
        editedRisk === 'HIGH'
          ? 'increased'
          : editedRisk === 'MEDIUM'
            ? 'unchanged'
            : 'decreased';

      const editedPayload = makeAnalyzePayload(editedText, {
        final_risk: editedRisk,
        entities: [],
        recommendations:
          editedRisk === 'LOW'
            ? []
            : [
                {
                  id: 'rec-edited-1',
                  priority: editedRisk === 'HIGH' ? 'high' : 'medium',
                  text: 'Review remaining sensitive context or identifiers before sharing.',
                  entity_ids: [],
                },
              ],
        review_required: editedRisk !== 'LOW',
        review_reasons: editedRisk !== 'LOW' ? ['Sensitive data remains'] : [],
        explanation: {
          summary: `Assessed ${editedRisk} on edited text.`,
          model_note: 'Uncalibrated softmax scores.',
          rule_note: null,
          points: [],
        },
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          request_id: 'pw-compare-1',
          original: origPayload,
          edited: editedPayload,
          delta: {
            original_risk: origPayload.final_risk,
            edited_risk: editedRisk,
            change,
            original_entity_count: origPayload.entities.length,
            edited_entity_count: 0,
            remaining_high_sensitivity: editedRisk === 'HIGH' ? 1 : 0,
            same_model_versions: true,
          },
          disclaimer: 'Redaction does not guarantee anonymity.',
        }),
      });
    }

    if (url.endsWith('/api/metrics')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(METRICS_PAYLOAD),
      });
    }

    if (url.endsWith('/api/methodology')) {
      return route.fulfill({ status: 404, body: 'Not found' });
    }

    return route.continue();
  });
}

test.describe('TrustLens Single-Page Build E2E Verification', () => {
  test('complete single-page workflow, viewports, keyboard focus, LOW/HIGH/reassessment states, disclosures, legacy routes & screenshots', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const consoleTextLogs: string[] = [];

    page.on('console', (msg) => {
      const text = msg.text();
      consoleTextLogs.push(text);
      if (msg.type() === 'error' && !text.includes('404')) {
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await attachApiMocks(page);

    // 1. Initial Desktop Views (1440x900, 1363x936, 1280x720) — zero sidebar/dialog/empty results
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page.getByTestId('dev-mock-badge')).toHaveCount(0);
    await expect(page.getByTestId('backend-status-button')).toContainText(
      'Ready (2 models)',
    );
    await expect(
      page.getByRole('heading', { name: 'Check the privacy risk of your text' }),
    ).toBeVisible();
    await expect(page.getByTestId('open-example-library')).toHaveCount(0);
    await expect(page.getByTestId('example-library-modal')).toHaveCount(0);
    await expect(page.getByTestId('analyzer-empty-state')).toHaveCount(0);
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);

    // Accurate privacy notice & compact footer with DAU attribution + GitHub
    await expect(page.getByTestId('privacy-notice')).toContainText(
      'sends submitted text to its hosted backend',
    );
    // Notice is visible above the Analyze action (read before submitting).
    {
      const noticeBox = await page.getByTestId('privacy-notice').boundingBox();
      const analyzeBox = await page.getByTestId('analyze-button').boundingBox();
      expect(noticeBox && analyzeBox && noticeBox.y < analyzeBox.y).toBeTruthy();
    }
    await expect(page.locator('footer')).toContainText('Dhirubhai Ambani University');
    await expect(page.locator('footer')).toContainText('https://github.com/dmist08/TrustLens');

    // Check desktop widths 1440x900, 1363x936, 1280x720 for clean layout & zero horizontal overflow
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1363, height: 936 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-initial-desktop-intercepted.png'),
      fullPage: true,
    });

    // Keyboard navigation & visible focus checks
    await page.getByTestId('quick-example-select').focus();
    await expect(page.getByTestId('quick-example-select')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('analyzer-textarea')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('toggle-advanced-context')).toBeFocused();
    await page.getByTestId('quick-example-select').focus();
    await expect(page.getByTestId('quick-example-select')).toBeFocused();
    await page.getByTestId('quick-example-select').click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-grouped-sample-dropdown-intercepted.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');

    // Check all 14 samples across 4 optgroups exist in native select
    const optionCount = await page
      .locator('#quick-example-select option')
      .count();
    const optgroupCount = await page
      .locator('#quick-example-select optgroup')
      .count();
    expect(optgroupCount).toBe(4);
    expect(optionCount).toBe(15);

    // 2. Empty input & over-limit check (10,000 limit)
    await expect(page.getByTestId('analyze-button')).toBeDisabled();
    await page.getByTestId('analyzer-textarea').fill('A'.repeat(10_005));
    await expect(page.getByTestId('char-limit-error')).toBeVisible();
    await expect(page.getByTestId('analyze-button')).toBeDisabled();

    // 3. LOW-risk analysis flow via grouped sample dropdown
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex01_general_no_pii');
    await expect(page.getByTestId('select-audience')).toHaveCount(0);
    await page.getByTestId('toggle-advanced-context').click();
    await expect(page.getByTestId('select-audience')).toHaveValue('internal_team');
    await page.getByTestId('toggle-advanced-context').click();

    await page.getByTestId('analyze-button').click();
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    await expect(page.getByTestId('risk-badge').first()).toContainText('LOW RISK');
    await expect(page.getByTestId('backend-warnings-box')).toContainText(
      'does not guarantee',
    );
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '04-low-risk-analysis-intercepted.png'),
      fullPage: true,
    });

    // 4. HIGH-risk analysis flow: selecting new sample invalidates prior LOW results
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex05_medical_identifiable');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);

    await page.getByTestId('analyze-button').click();
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    await expect(page.getByTestId('risk-badge').first()).toContainText('HIGH RISK');
    await expect(page.getByTestId('model-disagreement-banner')).toBeVisible();
    await expect(page.getByTestId('review-required-banner')).toBeVisible();
    await expect(page.getByTestId('backend-warnings-box')).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '05-high-risk-analysis-intercepted.png'),
      fullPage: true,
    });

    // Expand Technical Details
    await expect(page.getByTestId('model-card-gptoss')).toHaveCount(0);
    await page.getByTestId('toggle-tech-details').click();
    await expect(page.getByTestId('model-card-gptoss')).toBeVisible();
    await expect(page.getByTestId('model-card-mistral')).toBeVisible();
    await expect(page.getByTestId('model-card-gptoss')).toContainText(
      'uncalibrated softmax',
    );
    await expect(page.getByTestId('triggered-rules-section')).toContainText(
      'R-HEALTH',
    );
    await expect(page.getByTestId('nist-factors-table')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '06-technical-details-expanded-intercepted.png'),
      fullPage: true,
    });

    // 5. Unicode + emoji UTF-16 highlighting, masked entity Reveal, and Inline Redact & Reassess
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex03_employee_contact');
    const existing = await page.getByTestId('analyzer-textarea').inputValue();
    await page.getByTestId('analyzer-textarea').fill('👋 Hello!\n' + existing);
    await page.getByTestId('analyze-button').click();
    await expect(page.getByTestId('analysis-results')).toBeVisible();

    const surface = page.getByTestId('highlighted-text-surface');
    await expect(surface).toContainText('👋 Hello!');
    await expect(surface).toContainText('rahul.verma.home@example.com');
    await expect(page.getByTestId('entity-masked-ent_email_1')).toContainText('••');
    await page
      .getByRole('button', { name: /Reveal value for EMAIL ADDRESS/i })
      .click();
    await expect(
      page.getByTestId('entity-revealed-ent_email_1'),
    ).toContainText('rahul.verma.home@example.com');

    // Reveal inline redaction on SAME page (URL stays /)
    await page.getByTestId('reveal-redact-button').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('redact-section')).toBeVisible();
    await expect(page.getByTestId('redaction-disclaimer')).toBeVisible();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '07-inline-redaction-workspace-intercepted.png'),
      fullPage: true,
    });

    // Toggling entity checkbox does not overwrite manual text and shows unapplied banner
    const redEditor = page.getByTestId('redacted-textarea');
    await redEditor.fill('Custom manual text +1 555-013-4421');
    await page.getByTestId('entity-checkbox-ent_phone_1').click();
    await expect(page.getByTestId('unapplied-selection-banner')).toBeVisible();
    await expect(redEditor).toHaveValue('Custom manual text +1 555-013-4421');

    // Reassess -> UNCHANGED (still has phone)
    await page.getByTestId('compare-button').click();
    await expect(page.getByTestId('risk-change-direction')).toContainText(
      'Risk Unchanged',
    );

    // Reassess -> INCREASED (add SSN)
    await redEditor.fill('Added SSN 123-45-6789');
    await expect(page.getByTestId('comparison-results')).toHaveCount(0);
    await page.getByTestId('compare-button').click();
    await expect(page.getByTestId('risk-change-direction')).toContainText(
      'Risk Increased',
    );

    // Apply full redaction, Copy button, then Reassess -> DECREASED
    await page.getByTestId('select-all-entities').click();
    await page.getByTestId('apply-redaction-button').click();
    await expect(page.getByTestId('reassessment-required-banner')).toBeVisible();
    await page.getByTestId('copy-redacted-button').click();
    await expect(page.getByTestId('copy-redacted-button')).toContainText('Copied');
    await page.getByTestId('compare-button').click();
    await expect(page.getByTestId('comparison-results')).toBeVisible();
    await expect(page.getByTestId('risk-change-direction')).toContainText(
      'Risk Decreased',
    );

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '08-completed-reassessment-intercepted.png'),
      fullPage: true,
    });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'readme-analyzer-desktop.png'),
      fullPage: true,
    });

    // 6. Collapsible Model Evaluation & How TrustLens Works
    await page.getByTestId('toggle-evaluation').click();
    await expect(page.getByTestId('evaluation-content')).toBeVisible();
    const evalText = await page.getByTestId('evaluation-content').innerText();
    expect(evalText).toContain('149 LOW');
    expect(evalText).toContain('detected 15 of 45 HIGH');
    await expect(page.getByTestId('historical-results-section')).not.toContainText(
      'Measured (TrustLens)',
    );
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '09-model-evaluation-expanded-intercepted.png'),
      fullPage: true,
    });

    await page.getByTestId('toggle-methodology').click();
    await expect(page.getByTestId('methodology-content')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '10-how-trustlens-works-expanded-intercepted.png'),
      fullPage: true,
    });

    // 7. Mobile (390x844 & 320x568) analysis & redaction screenshots + overflow check
    for (const vp of [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('toggle-evaluation').click();
    await page.getByTestId('toggle-methodology').click();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '11-mobile-analysis-redaction-intercepted.png'),
      fullPage: true,
    });

    // Clear resets everything cleanly
    await page.getByTestId('clear-workspace-button').click();
    await expect(page.getByTestId('analyzer-textarea')).toHaveValue('');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
    await expect(page.getByTestId('redact-section')).toHaveCount(0);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-initial-mobile-intercepted.png'),
      fullPage: true,
    });

    // 8. Legacy route compatibility & browser Back / refresh
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.goto('/evaluation');
    await expect(page.getByTestId('evaluation-content')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('evaluation-content')).toBeVisible();

    await page.goto('/methodology');
    await expect(page.getByTestId('methodology-content')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/evaluation$/);
    await expect(page.getByTestId('evaluation-content')).toBeVisible();

    await page.goto('/redact');
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();

    // Verify zero sensitive persistence in localStorage, sessionStorage, cookies, URL, or console
    const persistence = await page.evaluate(() => ({
      localLen: window.localStorage.length,
      sessionLen: window.sessionStorage.length,
      cookies: document.cookie,
      href: window.location.href,
    }));
    expect(persistence.localLen).toBe(0);
    expect(persistence.sessionLen).toBe(0);
    expect(persistence.cookies).toBe('');
    expect(persistence.href).not.toContain('rahul');
    for (const logLine of consoleTextLogs) {
      expect(logLine).not.toContain('EMP-204917');
      expect(logLine).not.toContain('rahul.verma.home');
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('handles missing /api/metrics, backend error with retry, and partial model unavailability without blocking main analyzer', async ({
    page,
  }) => {
    let failFirstAnalyze = true;

    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/api/health')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...HEALTH_READY,
            status: 'partial',
            models: {
              ...HEALTH_READY.models,
              mistral_student: {
                status: 'not_loaded',
                version: null,
                teacher: 'Mistral-7B',
                device: null,
                detail: 'Weights missing',
              },
            },
          }),
        });
      }
      if (url.endsWith('/api/examples')) {
        return route.fulfill({ status: 404, body: 'Not found' });
      }
      if (url.endsWith('/api/metrics')) {
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Metrics unavailable' } }),
        });
      }
      if (url.endsWith('/api/analyze')) {
        if (failFirstAnalyze) {
          failFirstAnalyze = false;
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                code: 'internal_error',
                message: 'Simulated backend error',
                details: [],
                request_id: 'err-1',
              },
            }),
          });
        }
        const reqBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeAnalyzePayload(reqBody.text || '', {
              status: 'partial',
              final_risk: 'LOW',
              models: {
                gptoss_student: {
                  ...makeAnalyzePayload('').models.gptoss_student,
                  label: 'LOW',
                },
                mistral_student: {
                  model_id: 'mistral_student',
                  display_name: 'DistilBERT (Mistral-7B labels)',
                  teacher: 'Mistral-7B',
                  status: 'unavailable',
                  label: null,
                  scores: null,
                  scores_calibrated: false,
                  chunks_evaluated: 0,
                  chunk_aggregation: null,
                  version: null,
                  error: 'Model weights not loaded',
                },
              },
              model_agreement: {
                status: 'single_model',
                labels: { gptoss_student: 'LOW', mistral_student: null },
                combined_label: 'LOW',
                description: 'Only GPT-OSS student is available.',
              },
            }),
          ),
        });
      }
      return route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.getByTestId('backend-status-button')).toContainText(
      'Partial model availability',
    );

    // Expanding broken evaluation section reports honest error without breaking analyzer
    await page.getByTestId('toggle-evaluation').click();
    await expect(page.getByTestId('evaluation-error')).toContainText(
      'Metrics unavailable',
    );

    await page.getByTestId('analyzer-textarea').fill('Simple low-risk message.');
    await page.getByTestId('analyze-button').click();

    await expect(page.getByTestId('analyze-error-alert')).toContainText(
      'Simulated backend error',
    );

    await page.getByRole('button', { name: 'Retry' }).first().click();
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    await expect(page.getByTestId('incomplete-analysis-banner')).toBeVisible();
    await page.getByTestId('toggle-tech-details').click();
    await expect(page.getByTestId('model-card-mistral')).toContainText(
      'UNAVAILABLE',
    );
    await expect(page.getByTestId('model-card-mistral')).toContainText(
      'Model weights not loaded',
    );
  });

  test('rejects invalid HTTP 200 HTML/malformed responses without fabricating fallback risk', async ({
    page,
  }) => {
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/api/health')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(HEALTH_READY),
        });
      }
      if (url.endsWith('/api/examples')) {
        return route.fulfill({ status: 404, body: 'Not found' });
      }
      if (url.endsWith('/api/analyze')) {
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html><body>Unexpected SPA HTML fallback</body></html>',
        });
      }
      return route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await page.getByTestId('analyzer-textarea').fill('Valid input text');
    await page.getByTestId('analyze-button').click();

    await expect(page.getByTestId('analyze-error-alert')).toContainText(
      /non-JSON|invalid_response/i,
    );
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
  });
});
