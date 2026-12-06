import { expect, test } from '@playwright/test';

/**
 * LIVE INTEGRATION SUITE (NO API MOCKING / NO page.route INTERCEPTION).
 * Exercises the production React SPA served alongside the genuine FastAPI backend
 * configured via TRUSTLENS_LIVE_BACKEND_URL (or BACKEND_URL).
 */

const VALID_RISKS = ['LOW', 'MEDIUM', 'HIGH'] as const;

test.describe('TrustLens Live Backend Integration (Unmocked)', () => {
  test('1. live health, model availability, zero mock fallback, and SPA deep-link refreshes', async ({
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
      await expect(statusBtn).toContainText('Both models loaded');
    } else if (health.status === 'partial') {
      await expect(statusBtn).toContainText('Partial model availability');
    } else {
      await expect(statusBtn).toContainText('models not loaded');
    }

    // Deep-link navigation + full browser reload served through FastAPI SPA fallback
    for (const route of ['/redact', '/evaluation', '/methodology', '/']) {
      await page.goto(route);
      await page.reload();
      await expect(page.locator('#main-content')).toBeVisible();
    }

    // Unknown /api/* routes must return JSON error (not SPA HTML)
    const missingApi = await request.get('/api/nonexistent-endpoint');
    expect(missingApi.status()).toBeGreaterThanOrEqual(400);
    expect(missingApi.headers()['content-type'] ?? '').toContain('application/json');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('2. live examples, dual student classification, highlighting, selective redaction, and reassessment', async ({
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

    const examplesResp = await examplesPromise;
    expect(examplesResp.status()).toBe(200);
    const examplesJson = await examplesResp.json();
    expect(Array.isArray(examplesJson.examples)).toBe(true);
    expect(examplesJson.examples.length).toBeGreaterThanOrEqual(12);

    // Load identifiable contact/employee example via UI modal
    await page.getByTestId('open-example-library').click();
    await expect(page.getByTestId('example-library-modal')).toBeVisible();
    await expect(
      page.getByTestId('example-library-modal'),
    ).toContainText('GET /api/examples');
    await page.getByTestId('load-example-ex03_employee_contact').click();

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

    // Navigate to Redact & Compare, apply selective redaction via POST /api/redact
    await page.getByTestId('go-to-redact-button').click();
    await expect(page).toHaveURL(/\/redact$/);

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

    // Clear Workspace resets input, analysis and redaction state completely
    await page.getByTestId('return-to-analyzer-button').click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId('clear-workspace-button').click();
    await expect(page.getByTestId('analyzer-textarea')).toHaveValue('');
    await expect(page.getByTestId('analysis-results')).toHaveCount(0);
    await page.getByRole('link', { name: 'Redact & Compare' }).click();
    await expect(page.getByTestId('redact-empty-state')).toBeVisible();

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

    // Genuine backend validation & limit errors (empty text, extra unknown field, >10k chars, unknown entity ID)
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

  test('4. live /api/metrics provenance separation and live /api/methodology', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const metricsPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/metrics'),
    );
    await page.goto('/evaluation');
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
      ).toContainText('HIGH Recall');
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

    const methPromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/methodology'),
    );
    await page.goto('/methodology');
    const methResp = await methPromise;
    expect(methResp.status()).toBe(200);
    await expect(page.getByTestId('methodology-content')).toContainText(
      'Source: GET /api/methodology',
    );
  });
});
