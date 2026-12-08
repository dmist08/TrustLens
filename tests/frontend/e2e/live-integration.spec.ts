import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * LIVE INTEGRATION SUITE (NO API MOCKING / NO page.route INTERCEPTION).
 * Exercises the production React SPA served alongside the genuine FastAPI backend
 * configured via TRUSTLENS_LIVE_BACKEND_URL (or BACKEND_URL).
 */

const VALID_RISKS = ['LOW', 'MEDIUM', 'HIGH'] as const;
const SCREENSHOT_DIR = path.resolve(import.meta.dirname, '..', 'screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

/**
 * STRICT PRODUCTION MODE (TRUSTLENS_LIVE_STRICT=1, used for release gating).
 * Without it the suite also accepts `partial` / `unavailable` (rules-only)
 * backends so local fallback behaviour stays covered. With it, a rules-only or
 * partially loaded deployment FAILS: health must be ready, both students loaded
 * on CPU with the checkpoint IDs pinned in evaluation/deployed_models.json,
 * mock mode off, and a real analysis must return available predictions from
 * both models.
 */
const STRICT = process.env.TRUSTLENS_LIVE_STRICT === '1';
const MODEL_KEYS = ['gptoss_student', 'mistral_student'] as const;
const DEPLOYED_MODELS = JSON.parse(
  fs.readFileSync(
    path.resolve(import.meta.dirname, '..', '..', '..', 'evaluation', 'deployed_models.json'),
    'utf-8',
  ),
) as Record<(typeof MODEL_KEYS)[number], { version: string }>;
const EXPECTED_VERSIONS = Object.fromEntries(
  MODEL_KEYS.map((k) => [k, DEPLOYED_MODELS[k].version]),
) as Record<(typeof MODEL_KEYS)[number], string>;

test.describe('TrustLens Live Backend Integration (Unmocked)', () => {
  test('0. strict production gate: both models ready with expected checkpoints and genuine predictions', async ({
    page,
    request,
  }) => {
    test.skip(!STRICT, 'Release gate runs only with TRUSTLENS_LIVE_STRICT=1');

    const healthRes = await request.get('/api/health', { timeout: 180_000 });
    expect(healthRes.status()).toBe(200);
    const health = await healthRes.json();
    expect(health.status).toBe('ready');
    expect(health.mock_mode).toBe(false);
    for (const k of MODEL_KEYS) {
      expect(health.models[k].status).toBe('loaded');
      expect(health.models[k].device).toBe('cpu');
      expect(health.models[k].version).toBe(EXPECTED_VERSIONS[k]);
    }

    // Genuine inference through the browser UI (synthetic text only).
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('backend-status-button')).toContainText('Ready (2 models)');
    await expect(page.getByTestId('dev-mock-badge')).toHaveCount(0);
    await page
      .getByTestId('analyzer-textarea')
      .fill('Synthetic release check: contact Jordan Example at jordan.example@example.org.');
    const analyzePromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const resp = await analyzePromise;
    expect(resp.status()).toBe(200);
    const json = await resp.json();
    expect(json.mock).toBe(false);
    expect(VALID_RISKS).toContain(json.final_risk);
    for (const k of MODEL_KEYS) {
      expect(json.models[k].status).toBe('available');
      expect(VALID_RISKS).toContain(json.models[k].label);
      expect(json.model_versions[k]).toBe(EXPECTED_VERSIONS[k]);
    }
    expect(json.decision_source).not.toBe('rules_only');
    await expect(page.getByTestId('analysis-results')).toBeVisible();
  });

  test('1. live health, model availability, zero mock fallback, and SPA deep-link compatibility', async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Verify genuine GET /api/health
    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()['content-type']).toContain('application/json');
    const health = await healthRes.json();

    expect(['ready', 'partial', 'unavailable']).toContain(health.status);
    if (STRICT) expect(health.status).toBe('ready');
    expect(health.mock_mode).toBe(false);
    expect(health.models).toHaveProperty('gptoss_student');
    expect(health.models).toHaveProperty('mistral_student');

    // Load live SPA root served by FastAPI
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Production builds must never run dev mock mode or server mock mode
    await expect(page.getByTestId('dev-mock-badge')).toHaveCount(0);

    // Header indicator must faithfully reflect /api/health model availability
    const statusBtn = page.getByTestId('backend-status-button');
    if (health.status === 'ready') {
      await expect(statusBtn).toContainText('Ready (2 models)');
    } else if (health.status === 'partial') {
      await expect(statusBtn).toContainText('Partial model availability');
    } else {
      await expect(statusBtn).toContainText('rules-only');
    }

    // Legacy deep-link routes + browser reload served through FastAPI SPA fallback
    await page.goto('/redact');
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();

    await page.goto('/evaluation');
    await expect(page.getByTestId('evaluation-content')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('evaluation-content')).toBeVisible();

    await page.goto('/methodology');
    await expect(page.getByTestId('methodology-content')).toBeVisible();

    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Check the privacy risk of your text' }),
    ).toBeVisible();

    // Unknown /api/* routes must return JSON error (not SPA HTML)
    const missingApi = await request.get('/api/nonexistent-endpoint');
    expect(missingApi.status()).toBeGreaterThanOrEqual(400);
    expect(missingApi.headers()['content-type'] ?? '').toContain('application/json');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('2. live examples, classification, highlighting, inline selective redaction, and reassessment', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });

    const healthPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/health'),
    );
    const examplesPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/examples'),
    );
    await page.goto('/');

    const healthResp = await healthPromise;
    expect(healthResp.status()).toBe(200);
    const healthJson = await healthResp.json();
    const tag = healthJson.status === 'ready' ? 'live-models' : 'local-rules';

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-01-initial-desktop-${tag}.png`),
      fullPage: true,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-02-initial-mobile-${tag}.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    const examplesResp = await examplesPromise;
    expect(examplesResp.status()).toBe(200);
    const examplesJson = await examplesResp.json();
    expect(Array.isArray(examplesJson.examples)).toBe(true);
    expect(examplesJson.examples.length).toBeGreaterThanOrEqual(14);

    // LOW-risk real inference check (`ex01_general_no_pii`)
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex01_general_no_pii');
    const lowPromise = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const lowResp = await lowPromise;
    expect(lowResp.status()).toBe(200);
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-04-low-risk-${tag}.png`),
      fullPage: true,
    });

    // HIGH-risk real inference check (`ex05_medical_identifiable`)
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex05_medical_identifiable');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
    const highPromise = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const highResp = await highPromise;
    expect(highResp.status()).toBe(200);
    await expect(page.getByTestId('risk-badge').first()).toContainText('HIGH RISK');
    await page.getByTestId('toggle-tech-details').click();
    await expect(page.getByTestId('model-card-gptoss')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-05-high-risk-tech-${tag}.png`),
      fullPage: true,
    });

    // F-04: no document-level horizontal overflow on narrow phones with Technical Details open.
    // 305 px = a 320 px phone minus a classic 15 px scrollbar (headless uses overlay scrollbars).
    for (const width of [305, 320, 390]) {
      await page.setViewportSize({ width, height: 568 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // Load identifiable contact/employee example via single grouped native dropdown
    await page
      .getByTestId('quick-example-select')
      .selectOption('ex03_employee_contact');

    // Submit genuine POST /api/analyze request
    const analyzePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const analyzeResp = await analyzePromise;
    expect(analyzeResp.status()).toBe(200);
    const analyzeJson = await analyzeResp.json();

    expect(analyzeJson.mock).toBe(false);
    expect(VALID_RISKS).toContain(analyzeJson.final_risk);
    await expect(page.getByTestId('mock-response-banner')).toHaveCount(0);
    await expect(page.getByTestId('analysis-results')).toBeVisible();

    // Technical Details starts collapsed; expand to verify both student cards match real backend status
    await expect(page.getByTestId('model-card-gptoss')).toHaveCount(0);
    await page.getByTestId('toggle-tech-details').click();

    const gptCard = page.getByTestId('model-card-gptoss');
    const mistralCard = page.getByTestId('model-card-mistral');
    if (healthJson.models.gptoss_student.status === 'loaded') {
      expect(analyzeJson.models.gptoss_student.status).toBe('available');
      await expect(gptCard).toContainText(analyzeJson.models.gptoss_student.label);
    } else {
      await expect(gptCard).toContainText('UNAVAILABLE');
    }
    if (healthJson.models.mistral_student.status === 'loaded') {
      expect(analyzeJson.models.mistral_student.status).toBe('available');
      await expect(mistralCard).toContainText(
        analyzeJson.models.mistral_student.label,
      );
    } else {
      await expect(mistralCard).toContainText('UNAVAILABLE');
    }

    // Verify UTF-16 entity highlighting matches exact backend offsets
    expect(analyzeJson.entities.length).toBeGreaterThan(0);
    const surface = page.getByTestId('highlighted-text-surface');
    const inputText = await page.getByTestId('analyzer-textarea').inputValue();
    for (const ent of analyzeJson.entities) {
      const exactSlice = inputText.slice(ent.start, ent.end);
      expect(exactSlice.length).toBeGreaterThan(0);
      await expect(surface).toContainText(exactSlice);
    }

    // Entity table masks sensitive values by default and reveals explicitly
    const firstEnt = analyzeJson.entities[0];
    await expect(page.getByTestId(`entity-masked-${firstEnt.id}`)).toBeVisible();
    await page
      .getByTestId('entity-table')
      .getByRole('button', { name: /Reveal value/i })
      .first()
      .click();
    await expect(
      page.getByTestId(`entity-revealed-${firstEnt.id}`),
    ).toContainText(inputText.slice(firstEnt.start, firstEnt.end));

    // Reveal inline redaction on same page (/), apply selective redaction via POST /api/redact
    await page.getByTestId('reveal-redact-button').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('redact-section')).toBeVisible();

    const redactPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/redact') && r.request().method() === 'POST',
    );
    await page.getByTestId('apply-redaction-button').click();
    const redactResp = await redactPromise;
    expect(redactResp.status()).toBe(200);
    const redactJson = await redactResp.json();

    await expect(page.getByTestId('redacted-textarea')).toHaveValue(
      redactJson.redacted_text,
    );
    await expect(page.getByTestId('reassessment-required-banner')).toBeVisible();

    // Edit redacted text manually and run genuine POST /api/compare
    await page
      .getByTestId('redacted-textarea')
      .fill(`${redactJson.redacted_text}\nReviewed for disclosure.`);
    const comparePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/compare') && r.request().method() === 'POST',
    );
    await page.getByTestId('compare-button').click();
    const compareResp = await comparePromise;
    expect(compareResp.status()).toBe(200);
    const compareJson = await compareResp.json();

    await expect(page.getByTestId('comparison-results')).toBeVisible();
    await expect(page.getByTestId('compare-original-risk')).toContainText(
      compareJson.delta.original_risk,
    );
    await expect(page.getByTestId('compare-redacted-risk')).toContainText(
      compareJson.delta.edited_risk,
    );

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-analyzer-reassess-${tag}.png`),
      fullPage: true,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-11-mobile-reassess-${tag}.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    // Clear Workspace resets input, analysis and inline redaction completely
    await page.getByTestId('clear-workspace-button').click();
    await expect(page.getByTestId('analyzer-textarea')).toHaveValue('');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
    await expect(page.getByTestId('redact-section')).toHaveCount(0);

    // Check zero sensitive browser persistence
    const persistence = await page.evaluate(() => ({
      localLen: window.localStorage.length,
      sessionLen: window.sessionStorage.length,
      cookies: document.cookie,
    }));
    expect(persistence).toEqual({ localLen: 0, sessionLen: 0, cookies: '' });
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('3. live Unicode + emoji offsets, empty input handling, and backend error status codes', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Empty & whitespace input keeps submit disabled
    await expect(page.getByTestId('analyze-button')).toBeDisabled();
    await page.getByTestId('analyzer-textarea').fill('   \n  ');
    await expect(page.getByTestId('analyze-button')).toBeDisabled();

    // Unicode + emoji + multiline genuine analysis verifies UTF-16 offset parity
    const unicodeInput =
      '👋 Verification notice for José Müller\nContact: jose.muller@example.org\nNotes: naïve café 👩🏽‍💻';
    await page.getByTestId('analyzer-textarea').fill(unicodeInput);
    const analyzePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const resp = await analyzePromise;
    expect(resp.status()).toBe(200);
    const json = await resp.json();

    const surface = page.getByTestId('highlighted-text-surface');
    await expect(surface).toContainText('👋 Verification notice for José Müller');
    for (const ent of json.entities) {
      expect(ent.start).toBeGreaterThanOrEqual(0);
      expect(ent.end).toBeLessThanOrEqual(unicodeInput.length);
      const sliced = unicodeInput.slice(ent.start, ent.end);
      await expect(surface).toContainText(sliced);
    }

    // Genuine backend validation & limit errors
    const emptyErr = await request.post('/api/analyze', { data: { text: '' } });
    expect(emptyErr.status()).toBe(422);

    const extraFieldErr = await request.post('/api/analyze', {
      data: { text: 'hello world', unexpected_key: true },
    });
    expect(extraFieldErr.status()).toBe(422);

    const tooLongErr = await request.post('/api/analyze', {
      data: { text: 'A'.repeat(10_005) },
    });
    expect(tooLongErr.status()).toBe(413);
    const tooLongBody = await tooLongErr.json();
    expect(tooLongBody.error?.code).toBe('text_too_long');

    const badEntityErr = await request.post('/api/redact', {
      data: {
        text: 'Email test@example.org',
        entity_ids: ['ent_does_not_exist'],
      },
    });
    expect(badEntityErr.status()).toBe(422);
    const badEntityBody = await badEntityErr.json();
    expect(badEntityBody.error?.code).toBe('unknown_entity_ids');
  });

  test('4. live /api/metrics ordering & provenance separation, and live /api/methodology', async ({
    page,
    request,
  }) => {
    const hRes = await request.get('/api/health');
    const hJson = await hRes.json();
    const tag = hJson.status === 'ready' ? 'live-models' : 'local-rules';

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const metricsPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/metrics'),
    );
    await page.getByTestId('toggle-evaluation').click();
    const metricsResp = await metricsPromise;
    expect(metricsResp.status()).toBe(200);
    const metricsJson = await metricsResp.json();
    expect(Array.isArray(metricsJson.sections)).toBe(true);

    await expect(page.getByTestId('evaluation-content')).toBeVisible();
    await expect(page.getByTestId('evaluation-content')).not.toContainText(
      'Evaluation pending for this section',
    );
    if (
      metricsJson.sections.some(
        (s: { id: string }) => s.id === 'human_eval_systems',
      )
    ) {
      await expect(
        page.getByTestId('metrics-section-human_eval_systems'),
      ).toContainText('149 LOW');
      await expect(
        page.getByTestId('metrics-section-human_eval_systems'),
      ).toContainText('detected 15 of 45 HIGH');
    }

    // Ensure historical metrics never appear labeled as Measured (TrustLens)
    const historicalCount = await page
      .getByTestId('historical-results-section')
      .count();
    if (historicalCount > 0) {
      const histText = await page
        .getByTestId('historical-results-section')
        .innerText();
      expect(histText).not.toContain('Measured (TrustLens)');
      expect(histText).toMatch(/Historical (Paper|Recomputed)/);
    }

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-09-evaluation-${tag}.png`),
      fullPage: true,
    });

    await page.getByTestId('toggle-evaluation').click();

    const methPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/methodology'),
    );
    await page.getByTestId('toggle-methodology').click();
    const methResp = await methPromise;
    expect(methResp.status()).toBe(200);
    await expect(page.getByTestId('methodology-content')).toContainText(
      'Source: GET /api/methodology',
    );

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `live-10-methodology-${tag}.png`),
      fullPage: true,
    });
  });

  test('5. release corrections: causal rule note, code-point limits, bulk medical redaction and reassessment', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // F-01: identifiable medical record. Only rules that actually raised the level are causal.
    await page.getByTestId('quick-example-select').selectOption('ex05_medical_identifiable');
    const medPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const med = await (await medPromise).json();
    await expect(page.getByTestId('analysis-results')).toBeVisible();
    const ruleIds = med.triggered_rules.map((r: { id: string }) => r.id);
    expect(ruleIds).toContain('R-HEALTH');
    expect(ruleIds).toContain('R-ID-LINK'); // still listed in Technical Details data
    if (med.decision_source === 'protective_rule' && med.model_agreement.combined_label === 'MEDIUM') {
      const cause = String(med.explanation.rule_note).split(' Also applicable')[0];
      expect(cause).toContain('R-HEALTH (');
      expect(cause).not.toContain('R-ID-LINK');
      await expect(page.getByTestId('analysis-results')).toContainText(
        'Also applicable but not raising the level further: R-ID-LINK',
      );
    }

    // F-03: all redactable entities selected -> one bulk request (entity_ids null), then reassess.
    await page.getByTestId('reveal-redact-button').click();
    const redPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/redact') && r.request().method() === 'POST',
    );
    await page.getByTestId('apply-redaction-button').click();
    const redResp = await redPromise;
    expect(redResp.status()).toBe(200);
    expect(JSON.parse(redResp.request().postData() ?? '{}').entity_ids).toBeNull();
    const redJson = await redResp.json();
    expect(redJson.applied.length).toBe(
      med.entities.filter((e: { redactable: boolean }) => e.redactable).length,
    );
    await expect(page.getByTestId('redacted-textarea')).not.toHaveValue(/Daniel Okafor/);
    const cmpPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/compare') && r.request().method() === 'POST',
    );
    await page.getByTestId('compare-button').click();
    expect((await cmpPromise).status()).toBe(200);
    await expect(page.getByTestId('comparison-results')).toBeVisible();

    // F-02: a valid 10,000-code-point text with three astral emoji (10,003 UTF-16 units) is accepted.
    const head = 'Synthetic limit check 😀 for Jordan Example 😀 ';
    const tail = ' end 😀';
    const count = (s: string) => Array.from(s).length;
    // ordinary prose (about 4 model windows), like the verifier's maximum-length probe
    const sentence = 'The quarterly planning review covers routine scheduling items for the team. ';
    const body = sentence.repeat(Math.ceil(10_000 / sentence.length)).slice(0, 10_000 - count(head) - count(tail));
    const text = head + body + tail;
    expect(count(text)).toBe(10_000);
    expect(text.length).toBe(10_003);
    await page.getByTestId('analyzer-textarea').fill(text);
    await expect(page.getByTestId('char-counter')).toContainText('10,000 / 10,000');
    await expect(page.getByTestId('analyze-button')).toBeEnabled();
    const longPromise = page.waitForResponse(
      (r) => r.url().endsWith('/api/analyze') && r.request().method() === 'POST',
    );
    await page.getByTestId('analyze-button').click();
    const longResp = await longPromise;
    expect(longResp.status(), await longResp.text()).toBe(200);
    const longJson = await longResp.json();
    expect(longJson.input_stats.characters).toBe(10_000);
    expect(longJson.input_stats.utf16_length).toBe(10_003);
    // one more code point is blocked in the browser before any request is sent
    await page.getByTestId('analyzer-textarea').fill(text + 'x');
    await expect(page.getByTestId('analyze-button')).toBeDisabled();
    await expect(page.getByTestId('char-limit-error')).toBeVisible();
  });
});
