import type { IngestPagesResult } from '@repo/contracts/mastra';
import { expect, type Page, test } from '@playwright/test';

// The Docs page's add-pages form against a mocked ingest-pages workflow: the
// suite doesn't start Mastra, and the form's job is to check the input, send
// it and show what came back.

const WORKFLOW_ROUTE = '**/api/workflows/ingestPagesWorkflow/**';
const PAGE_URL = 'https://docs.test/guide';

/** Answers every ingest with one stored page, and records the URLs sent. */
async function mockIngest(page: Page) {
  const sent: string[][] = [];
  await page.route(WORKFLOW_ROUTE, (route) => {
    const request = route.request();
    if (request.url().includes('/create-run')) {
      return route.fulfill({ json: { runId: 'run-1' } });
    }
    const { inputData } = request.postDataJSON() as {
      inputData: { urls: string[] };
    };
    sent.push(inputData.urls);
    const result: IngestPagesResult = {
      indexName: 'docs_chunks',
      totalChunks: 3,
      pages: inputData.urls.map((url) => ({
        url,
        title: 'Guide',
        chunks: 3,
        classification: 'public',
      })),
    };
    return route.fulfill({ json: { status: 'success', result } });
  });
  return sent;
}

test.describe('Docs page: adding pages', () => {
  test('names a mistyped URL and accepts the corrected one', async ({
    page,
  }) => {
    const sent = await mockIngest(page);
    await page.goto('/docs');
    const urls = page.getByLabel(/Pages to add/);
    const add = page.getByRole('button', { name: 'Add to knowledge base' });

    await urls.fill(`${PAGE_URL}\nnot-a-url`);
    await add.click();
    await expect(page.getByRole('alert')).toContainText('“not-a-url”');
    expect(sent).toEqual([]);

    await urls.fill(PAGE_URL);
    await add.click();
    await expect(page.getByTestId('ingest-result')).toContainText(
      'Stored 3 chunks from 1 page.',
    );
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(sent).toEqual([[PAGE_URL]]);
  });

  test('asks for a URL when the form is empty', async ({ page }) => {
    const sent = await mockIngest(page);
    await page.goto('/docs');
    await page.getByRole('button', { name: 'Add to knowledge base' }).click();
    await expect(page.getByRole('alert')).toHaveText('Add at least one URL.');
    expect(sent).toEqual([]);
  });
});
