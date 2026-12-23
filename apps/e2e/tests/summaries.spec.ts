import { expect, type Page, test } from '@playwright/test';

// The Summaries page against mocked stored runs: the suite doesn't start
// Mastra, and what is tested is how the page reads and decides on them.

const URL = 'https://docs.test/guide';

/** Serves stored runs the way Mastra's list-runs endpoint does. */
async function mockRuns(page: Page) {
  const run = (runId: string, updatedAt: string, snapshot: object) => ({
    runId,
    workflowName: 'test',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt,
    snapshot,
  });
  await page.route('**/api/workflows/*/runs?**', (route) => {
    const url = route.request().url();
    const reviewed = url.includes('/reviewedPageSummaryWorkflow/');
    const suspended = url.includes('status=suspended');
    const runs = suspended
      ? [
          run('waiting', '2026-12-01T10:00:00.000Z', {
            context: {
              input: { url: URL },
              'review-summary': {
                payload: { title: 'Guide' },
                suspendPayload: {
                  message: 'Review it.',
                  summary: 'The generated summary.',
                  keyPoints: ['One point'],
                },
              },
            },
          }),
        ]
      : reviewed
        ? [
            run('note', '2026-12-01T12:00:00.000Z', {
              result: {
                decision: 'approved',
                url: URL,
                markdown: '# Guide\n\nThe approved note.',
                comment: null,
              },
            }),
          ]
        : [
            run('plain', '2026-12-01T11:00:00.000Z', {
              result: {
                url: URL,
                title: 'Older page',
                summary: 'A plain summary.',
                keyPoints: [],
              },
            }),
          ];
    return route.fulfill({ json: { runs, total: runs.length } });
  });
}

test.describe('Summaries page', () => {
  test('shows finished results after a reload, newest first', async ({
    page,
  }) => {
    await mockRuns(page);
    await page.goto('/summaries');
    const cards = page.locator(
      '[data-testid=outcome-card], [data-testid=summary-card]',
    );
    await expect(cards).toHaveCount(2);
    await page.reload();
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText('The approved note.');
    await expect(cards.last()).toContainText('A plain summary.');
  });

  test('cannot approve an empty summary', async ({ page }) => {
    await mockRuns(page);
    await page.goto('/summaries');
    const card = page.getByTestId('review-card');
    const approve = card.getByRole('button', { name: 'Approve' });
    await expect(approve).toBeEnabled();

    await card.getByLabel('Summary').fill('  ');
    await expect(approve).toBeDisabled();
    await expect(card).toContainText('Write a summary to approve');
    await expect(card.getByRole('button', { name: 'Reject' })).toBeEnabled();

    await card.getByLabel('Summary').fill('My own words.');
    await expect(approve).toBeEnabled();
  });

  test('asks for a URL when the form is empty', async ({ page }) => {
    await mockRuns(page);
    await page.goto('/summaries');
    await page.getByRole('button', { name: 'Summarize' }).click();
    await expect(page.getByText('Enter a page URL.')).toBeVisible();
  });
});
