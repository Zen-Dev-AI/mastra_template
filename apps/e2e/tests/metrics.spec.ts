import type { DocsAssistantRunReport } from '@repo/contracts/mastra';
import { expect, test } from '@playwright/test';

// The Metrics page against a mocked GET /metrics/docs-assistant: the suite
// doesn't start Mastra, and the page's job is to render the report it gets.

const METRICS_ROUTE = '**/metrics/docs-assistant?*';

const report: DocsAssistantRunReport = {
  window: {
    start: '2026-12-20T10:00:00.000Z',
    end: '2026-12-21T10:00:00.000Z',
  },
  runs: 20,
  outcomes: { resolved: 15, escalated: 3, failed: 2 },
  cost: { total: 0.12, perRun: 0.006, perResolved: 0.008, unit: 'USD' },
  tokens: {
    input: 40_000,
    cacheRead: 30_000,
    cacheWrite: 10_000,
    output: 15_000,
    reasoning: 5_000,
  },
  latencyMs: {
    total: { p50: 4200, p95: 9100 },
    timeToFirstToken: { p50: 640, p95: 1300 },
  },
};

test.describe('Metrics page', () => {
  test('shows outcomes, cost, latency and tokens', async ({ page }) => {
    const hours: string[] = [];
    await page.route(METRICS_ROUTE, (route) => {
      hours.push(new URL(route.request().url()).searchParams.get('hours')!);
      return route.fulfill({ json: report });
    });

    await page.goto('/');
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Metrics' })
      .click();

    await expect(page.getByRole('heading', { name: 'Metrics' })).toBeVisible();
    await expect(page.getByText('20 runs')).toBeVisible();
    await expect(page.getByText('75%')).toBeVisible(); // resolved share
    await expect(page.getByText('$0.0080')).toBeVisible(); // per resolved task
    const latency = page.getByRole('row', { name: /Time to first token/ });
    await expect(latency).toContainText('640 ms');
    await expect(latency).toContainText('1.3 s');
    await expect(page.getByRole('row', { name: /^Total/ })).toContainText(
      '9.1 s',
    );
    await expect(page.getByRole('row', { name: /Cache read/ })).toContainText(
      '30,000',
    );
    await expect(page.getByRole('row', { name: /Reasoning/ })).toContainText(
      '5,000',
    );

    await page.getByRole('link', { name: '7 days' }).click();
    await expect(page).toHaveURL(/hours=168/);
    await expect.poll(() => hours).toContain('168');
  });

  test('shows the empty state when there are no runs', async ({ page }) => {
    await page.route(METRICS_ROUTE, (route) =>
      route.fulfill({
        json: {
          ...report,
          runs: 0,
          outcomes: { resolved: 0, escalated: 0, failed: 0 },
        },
      }),
    );
    await page.goto('/metrics');
    await expect(
      page.getByText(/No Docs Assistant runs in this window/),
    ).toBeVisible();
  });

  test('shows an error when the server fails or breaks the contract', async ({
    page,
  }) => {
    await page.route(METRICS_ROUTE, (route) =>
      route.fulfill({ json: { runs: 'many' } }),
    );
    await page.goto('/metrics');
    await expect(page.getByRole('alert')).toContainText(
      'Couldn’t load the metrics',
    );
  });

  test('shows a loading state while the report is on its way', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(METRICS_ROUTE, async (route) => {
      await held;
      await route.fulfill({ json: report });
    });
    await page.goto('/metrics');
    await expect(page.getByRole('status')).toHaveText('Loading metrics…');
    release();
    await expect(page.getByText('20 runs')).toBeVisible();
  });
});
