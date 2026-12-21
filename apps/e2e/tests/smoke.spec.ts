import { ApiErrorResponseSchema } from '@repo/contracts/errors';
import { expect, test } from '../fixtures/db.fixture.js';
import { API_URL } from '../setup/env.js';

// The suite starts the API and web app only, not Mastra, so these cover the
// app shell and the API's contracts. Add a spec per feature in this folder.

test.describe('API', () => {
  test('reports liveness and database readiness', async ({ request }) => {
    const live = await request.get(`${API_URL}/health`);
    expect(live.status()).toBe(200);
    expect(await live.json()).toEqual({ status: 'ok' });

    const ready = await request.get(`${API_URL}/health/ready`);
    expect(ready.status()).toBe(200);
    expect(await ready.json()).toEqual({ status: 'ok', db: 'up' });
  });

  test('returns the shared error contract for unknown routes', async ({
    request,
  }) => {
    const res = await request.get(`${API_URL}/does-not-exist`);
    expect(res.status()).toBe(404);
    const body = ApiErrorResponseSchema.parse(await res.json());
    expect(body.statusCode).toBe(404);
  });
});

test.describe('Web app', () => {
  test('renders the home page with links to each feature', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'TypeScript Monorepo Starter' }),
    ).toBeVisible();

    const nav = page.getByRole('navigation');
    for (const name of [
      'Chat',
      'Summaries',
      'Docs',
      'Triage',
      'Generative UI',
      'Metrics',
    ]) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }
  });
});
