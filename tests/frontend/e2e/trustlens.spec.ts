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
      version: 'v1.0-gptoss',
      teacher: 'GPT-OSS-120B',
      device: 'cpu',
      detail: null,
    },
    mistral_student: {
      status: 'loaded',
      version: 'v1.0-mistral',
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
    // Overlapping first name span
    entities.push({
      id: 'ent_first_1',
      type: 'FIRST_NAME',
      category: 'identity',
      label: 'First name',
      start: nameMatch.index,
      end: nameMatch.index + 5,
      source: 'pattern',
      detector_score: 0.82,
      status: 'confirmed',
      sensitivity: 'moderate',
      redactable: true,
      placeholder: '[FIRST_NAME_1]',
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

  return {
    status: 'ok',
    request_id: 'pw-req-1',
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
        chunk_aggregation: 'max_severity',
        version: 'v1.0-gptoss',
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
        chunk_aggregation: 'max_severity',
        version: 'v1.0-mistral',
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
      {
        id: 'identifiability',
        name: 'Identifiability',
        level: 'high',
        evidence: ['Full name paired with direct phone and email contact details'],
        rule_ids: ['R-ID-LINK'],
      },
      {
        id: 'quantity',
        name: 'Quantity of PII',
        level: 'moderate',
        evidence: [`${entities.length} identifier span(s) located`],
        rule_ids: [],
      },
      {
        id: 'sensitivity',
        name: 'Data field sensitivity',
        level: 'moderate',
        evidence: ['Contact and employment fields detected'],
        rule_ids: [],
      },
      {
        id: 'context_of_use',
        name: 'Context of use',
        level: 'moderate',
        evidence: ['Organization internal sharing context'],
        rule_ids: [],
      },
      {
        id: 'obligation',
        name: 'Obligation to protect confidentiality',
        level: 'unknown',
        evidence: ['No explicit statutory category declared'],
        rule_ids: [],
      },
      {
        id: 'access_location',
        name: 'Access and location',
        level: 'moderate',
        evidence: ['Audience: organization'],
        rule_ids: [],
      },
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
      points: [
        { kind: 'model', text: 'GPT-OSS student: MEDIUM; Mistral student: HIGH.' },
        { kind: 'disagreement', text: 'Disagreement escalated for human review.' },
      ],
    },
    recommendations: [
      {
        id: 'rec-1',
        priority: 'high',
        text: 'Redact phone number and email address before broader organizational sharing.',
        entity_ids: ['ent_phone_1', 'ent_email_1'],
      },
    ],
    redacted_text: text.replace(/Rahul Verma/g, '[PERSON_1]').replace(/\+1 555-013-4421/g, '[PHONE_1]'),
    review_required: true,
    review_reasons: ['Student models disagree (MEDIUM vs HIGH)'],
    warnings: [],
    model_versions: {
      gptoss_student: 'v1.0-gptoss',
      mistral_student: 'v1.0-mistral',
      pii_detector: 'presidio-2.2',
      rules: '1.0.0',
    },
    latency_ms: { total: 44.2, models: 31.0, pii: 10.1, rules: 3.1 },
    input_stats: {
      characters: Array.from(text).length,
      utf16_length: text.length,
      model_tokens: 42,
      chunks: 1,
      tagged_markup_detected: false,
      likely_english: true,
    },
    context: {
      audience: 'organization',
      text_type: 'email',
      purpose: 'review',
      data_origin: 'synthetic',
      context_note: null,
    },
    offset_encoding: 'utf-16',
    mock: false,
    disclaimer: 'TrustLens is an assessment aid, not legal advice. Redaction does not guarantee anonymity.',
    ...overrides,
  };
}

const METRICS_PAYLOAD = {
  generated_at: '2026-12-06T12:00:00Z',
  sections: [
    {
      id: 'dataset_summary',
      title: 'Stage 1 Dataset Summary & Teacher Label Distributions',
      provenance: 'historical_recomputed',
      datasets: [
        {
          name: 'Nemotron-PII',
          total_samples: 4500,
          mistral: { LOW: 1092, MEDIUM: 2116, HIGH: 352 },
          gptoss: { LOW: 1210, MEDIUM: 2340, HIGH: 950 },
        },
        {
          name: 'Enron Email',
          total_samples: 4000,
          mistral: { LOW: 1954, MEDIUM: 1023, HIGH: 307 },
          gptoss: { LOW: 2180, MEDIUM: 1320, HIGH: 500 },
        },
        {
          name: 'WNUT-17',
          total_samples: 1500,
          mistral: { LOW: 913, MEDIUM: 584, HIGH: 1 },
          gptoss: { LOW: 1020, MEDIUM: 455, HIGH: 25 },
        },
      ],
    },
    {
      id: 'human_survey',
      title: 'Human Privacy Rating Survey (250 items)',
      provenance: 'historical_recomputed',
      total_items: 250,
      mapping_rule: 'mean < 2 -> LOW, < 3 -> MEDIUM, >= 3 -> HIGH',
      distribution: { LOW: 96, MEDIUM: 81, HIGH: 73 },
    },
    {
      id: 'trustlens_students',
      title: 'Newly Trained TrustLens Student Classifiers',
      provenance: 'incomplete',
      models: [
        {
          name: 'TrustLens DistilBERT (GPT-OSS-120B Student)',
          status: 'pending',
          provenance: 'incomplete',
          split: 'Held-out Split',
          accuracy: null,
          macro_f1: null,
          weighted_f1: null,
        },
        {
          name: 'TrustLens DistilBERT (Mistral-7B Student)',
          status: 'pending',
          provenance: 'incomplete',
          split: 'Held-out Split',
          accuracy: null,
          macro_f1: null,
          weighted_f1: null,
        },
      ],
    },
    {
      id: 'historical_baseline',
      title: 'Historical Notebook DistilBERT vs Survey Baseline',
      provenance: 'historical_recomputed',
      models: [
        {
          name: 'Prior Notebook DistilBERT (no held-out split)',
          status: 'available',
          provenance: 'historical_recomputed',
          split: '250-item Human Survey',
          accuracy: 0.56,
          macro_f1: 0.52,
          weighted_f1: 0.52,
          n: 250,
          per_class: {
            LOW: { precision: 0.63, recall: 0.81, f1: 0.71, support: 96 },
            MEDIUM: { precision: 0.36, recall: 0.2, f1: 0.26, support: 81 },
            HIGH: { precision: 0.55, recall: 0.62, f1: 0.58, support: 73 },
          },
          confusion_matrix: {
            labels: ['LOW', 'MEDIUM', 'HIGH'],
            matrix: [
              [78, 10, 8],
              [35, 16, 30],
              [11, 17, 45],
            ],
          },
        },
      ],
      limitations: ['Prior notebook trained on all 8,342 Mistral rows without held-out split.'],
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
      const ids: string[] = reqBody.entity_ids || [];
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
      const editedPayload = makeAnalyzePayload(editedText, {
        final_risk: 'LOW',
        models: {
          gptoss_student: {
            ...origPayload.models.gptoss_student,
            label: 'LOW',
            scores: { LOW: 0.91, MEDIUM: 0.07, HIGH: 0.02 },
          },
          mistral_student: {
            ...origPayload.models.mistral_student,
            label: 'LOW',
            scores: { LOW: 0.87, MEDIUM: 0.09, HIGH: 0.04 },
          },
        },
        model_agreement: {
          status: 'agree',
          labels: { gptoss_student: 'LOW', mistral_student: 'LOW' },
          combined_label: 'LOW',
          description: 'Both students predicted LOW after redaction.',
        },
        entities: [],
        triggered_rules: [],
        recommendations: [],
        review_required: false,
        review_reasons: [],
        explanation: {
          summary: 'Assessed LOW after direct contact identifiers were redacted.',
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
            original_risk: 'MEDIUM',
            edited_risk: 'LOW',
            change: 'decreased',
            original_entity_count: origPayload.entities.length,
            edited_entity_count: 0,
            remaining_high_sensitivity: 0,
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

test.describe('TrustLens Production Build E2E Verification', () => {
  test('full flow across all 4 routes, Unicode/emoji offsets, redaction, evaluation, methodology, privacy & responsiveness', async ({
    page,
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

    await attachApiMocks(page);

    // 1. Desktop (1280x800) - Route / Privacy Analyzer
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Ensure production build is NOT running dev mock mode
    await expect(page.getByTestId('dev-mock-badge')).toHaveCount(0);
    await expect(page.getByTestId('backend-status-button')).toContainText(
      'Both models loaded',
    );

    // Load example from Sample Library modal
    await page.getByTestId('open-example-library').click();
    await expect(page.getByTestId('example-library-modal')).toBeVisible();
    await page.getByTestId('load-example-ex03_employee_contact').click();

    // Edit text to include Unicode + emoji + multiline to verify UTF-16 highlighting
    const textarea = page.getByTestId('analyzer-textarea');
    const existing = await textarea.inputValue();
    const secretMarker = '👋 Hello!\n' + existing;
    await textarea.fill(secretMarker);

    // Open advanced context and fill context note
    await page.getByTestId('toggle-advanced-context').click();
    await page.getByTestId('input-context-note').fill('Synthetic E2E test');

    // Run analysis (keep Optional Context collapsed first to capture clean README default view)
    await page.getByTestId('toggle-advanced-context').click();
    await page.getByTestId('analyze-button').click();
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    await expect(page.getByTestId('model-disagreement-banner')).toBeVisible();
    await expect(page.getByTestId('model-agreement-badge')).toContainText(
      'Models Disagree',
    );
    await expect(page.getByTestId('review-required-banner')).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'readme-analyzer-desktop.png'),
      fullPage: true,
    });

    // Technical Details starts collapsed; expanding it shows individual student cards & NIST factors
    await expect(page.getByTestId('model-card-gptoss')).toHaveCount(0);
    await page.getByTestId('toggle-tech-details').click();
    await expect(page.getByTestId('model-card-gptoss')).toBeVisible();
    await expect(page.getByTestId('model-card-mistral')).toBeVisible();
    await expect(page.getByTestId('nist-factors-table')).toBeVisible();

    // Check UTF-16 highlighted spans and masked-by-default table + Reveal toggle
    const surface = page.getByTestId('highlighted-text-surface');
    await expect(surface).toContainText('👋 Hello!');
    await expect(surface).toContainText('rahul.verma.home@example.com');
    await expect(page.getByTestId('entity-masked-ent_email_1')).toContainText('••');
    await page.getByRole('button', { name: /Reveal value for EMAIL ADDRESS/i }).click();
    await expect(page.getByTestId('entity-revealed-ent_email_1')).toContainText(
      'rahul.verma.home@example.com',
    );

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-analyzer-desktop.png'),
      fullPage: true,
    });

    // Verify zero sensitive persistence in localStorage, sessionStorage, cookies, URL, or console
    const persistenceCheck = await page.evaluate(() => ({
      localLen: window.localStorage.length,
      sessionLen: window.sessionStorage.length,
      cookies: document.cookie,
      href: window.location.href,
    }));
    expect(persistenceCheck.localLen).toBe(0);
    expect(persistenceCheck.sessionLen).toBe(0);
    expect(persistenceCheck.cookies).toBe('');
    expect(persistenceCheck.href).not.toContain('rahul');
    for (const logLine of consoleTextLogs) {
      expect(logLine).not.toContain('EMP-204917');
      expect(logLine).not.toContain('rahul.verma.home');
    }

    // 2. Navigate to Redact & Compare (/redact) while maintaining state
    await page.getByTestId('go-to-redact-button').click();
    await expect(page).toHaveURL(/\/redact$/);
    await expect(page.getByTestId('redaction-disclaimer')).toBeVisible();

    await page.getByTestId('deselect-all-entities').click();
    await page.getByTestId('select-all-entities').click();
    await page.getByTestId('apply-redaction-button').click();
    await expect(page.getByTestId('reassessment-required-banner')).toBeVisible();

    // Manual edit also maintains reassessment-required indicator
    const redEditor = page.getByTestId('redacted-textarea');
    const currentRedacted = await redEditor.inputValue();
    await redEditor.fill(currentRedacted + '\nReviewed.');
    await expect(page.getByTestId('reassessment-required-banner')).toBeVisible();

    // Run Reanalyze / Compare
    await page.getByTestId('compare-button').click();
    await expect(page.getByTestId('comparison-results')).toBeVisible();
    await expect(page.getByTestId('risk-change-direction')).toContainText(
      'Risk Decreased',
    );
    await expect(page.getByTestId('compare-original-risk')).toContainText('MEDIUM');
    await expect(page.getByTestId('compare-redacted-risk')).toContainText('LOW');

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-redact-compare-desktop.png'),
      fullPage: true,
    });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'readme-redact-compare-desktop.png'),
      fullPage: true,
    });

    // Clear Workspace resets input, analysis and redaction state across routes
    await page.getByTestId('return-to-analyzer-button').click();
    await page.getByTestId('clear-workspace-button').click();
    await expect(page.getByTestId('analyzer-textarea')).toHaveValue('');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
    await page.getByRole('link', { name: 'Redact & Compare' }).click();
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();

    // 3. Model Evaluation (/evaluation) + deep link refresh check
    await page.getByRole('link', { name: 'Model Evaluation' }).click();
    await expect(page).toHaveURL(/\/evaluation$/);
    await expect(page.getByTestId('evaluation-content')).toBeVisible();
    await expect(page.getByTestId('historical-results-section')).toBeVisible();
    await expect(page.getByText('Evaluation pending').first()).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-evaluation-desktop.png'),
      fullPage: true,
    });

    // Test direct page reload on deep link /evaluation
    await page.reload();
    await expect(page.getByTestId('evaluation-content')).toBeVisible();

    // 4. About & Methodology (/methodology)
    await page.getByRole('link', { name: 'About & Methodology' }).click();
    await expect(page).toHaveURL(/\/methodology$/);
    await expect(page.getByTestId('methodology-content')).toBeVisible();
    await expect(page.getByText('Dharmikkumar Mistry').first()).toBeVisible();
    await expect(page.getByText('202511054').first()).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '04-methodology-desktop.png'),
      fullPage: true,
    });

    // Direct deep link check to /redact when empty
    await page.goto('/redact');
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();

    // 5. Tablet (768x1024) & Mobile (390x844) responsiveness check
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/');
    const tabletOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(tabletOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(mobileOverflow).toBe(false);

    // Mobile navbar toggle works
    const toggler = page.getByRole('button', { name: /navigation menu/i });
    await toggler.click();
    await expect(page.getByRole('link', { name: 'Redact & Compare' })).toBeVisible();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '05-analyzer-mobile.png'),
      fullPage: true,
    });

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('handles backend error, retry, and partial model unavailability honestly', async ({
    page,
  }) => {
    let failFirst = true;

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
      if (url.endsWith('/api/analyze')) {
        if (failFirst) {
          failFirst = false;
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
        const payload = makeAnalyzePayload(reqBody.text || '', {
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
        });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(payload),
        });
      }
      return route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.getByTestId('backend-status-button')).toContainText(
      'Partial model availability',
    );

    await page.getByTestId('analyzer-textarea').fill('Simple low-risk message.');
    await page.getByTestId('analyze-button').click();

    await expect(page.getByTestId('analyze-error-alert')).toContainText(
      'Simulated backend error',
    );

    await page.getByRole('button', { name: 'Retry' }).click();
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
