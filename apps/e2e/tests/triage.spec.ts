import type { TriageResult } from '@repo/contracts/mastra';
import { expect, type Page, test } from '@playwright/test';

// The Triage page against a mocked workflow API (the suite doesn't start
// Mastra): what it lists, and how a review that has to ask again looks.

const MESSAGE = 'Summarize that article';
const TYPO = 'https://docs.test/typo';
const GOOD = 'https://docs.test/article';

const classification: TriageResult['classification'] = {
  route: 'summarize-page',
  routeProbabilities: null,
  level: 'intermediate',
  ambiguity: 0.8,
};

type RunState = 'waiting' | 'done';

/**
 * One reviewed-triage run. The server pauses it again for any URL but GOOD,
 * unless `failWith` makes the resumed run fail.
 */
async function mockTriage(
  page: Page,
  { state = 'waiting' as RunState, failWith = '' } = {},
) {
  let tried: string | null = null;
  const run = (snapshot: object) => ({
    runId: 'run-1',
    workflowName: 'reviewed-triage',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    snapshot,
  });
  const waiting = () =>
    run({
      context: {
        input: { message: MESSAGE },
        'confirm-route': {
          suspendPayload: {
            message: MESSAGE,
            suggestedRoute: 'summarize-page',
            reason: 'The message has no URL.',
            classification,
            url: tried,
            urlError: tried && "Couldn't read that page. 404",
          },
        },
      },
    });
  const result: TriageResult = {
    route: 'summarize-page',
    decidedBy: 'human',
    note: null,
    classification,
    answer: 'The summary.',
  };

  await page.route('**/api/workflows/**', (route) => {
    const request = route.request();
    const url = request.url();
    if (url.includes('/create-run')) {
      return route.fulfill({ json: { runId: 'run-1' } });
    }
    if (url.includes('/resume-async')) {
      const { resumeData } = request.postDataJSON() as {
        resumeData: { url: string };
      };
      if (failWith) {
        return route.fulfill({
          json: { status: 'failed', error: { message: failWith } },
        });
      }
      if (resumeData.url !== GOOD) {
        tried = resumeData.url;
        return route.fulfill({ json: { status: 'suspended' } });
      }
      state = 'done';
      return route.fulfill({ json: { status: 'success', result } });
    }
    const reviewed = url.includes('/reviewedTriageWorkflow/');
    const listed = url.includes('status=suspended') ? 'waiting' : 'done';
    const runs =
      reviewed && listed === state
        ? [
            state === 'waiting'
              ? waiting()
              : run({ context: { input: { message: MESSAGE } }, result }),
          ]
        : [];
    return route.fulfill({ json: { runs, total: runs.length } });
  });
}

test.describe('Triage page', () => {
  test('a review can be corrected after a URL that fails', async ({ page }) => {
    await mockTriage(page);
    await page.goto('/triage');
    const card = page.getByTestId('route-review-card');
    const url = card.getByLabel('Page URL');
    const submit = card.getByRole('button', { name: 'Continue' });

    await url.fill(TYPO);
    await submit.click();
    await expect(card.getByRole('alert')).toHaveText(/Couldn't read that page/);
    await expect(url).toHaveValue(TYPO);

    await url.fill(GOOD);
    await expect(card.getByRole('alert')).toHaveCount(0);
    await submit.click();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId('triage-result')).toContainText(
      'The summary.',
    );
  });

  test('a run that failed cannot be sent again', async ({ page }) => {
    await mockTriage(page, { failWith: 'The model is down' });
    await page.goto('/triage');
    const card = page.getByTestId('route-review-card');
    await card.getByLabel('Page URL').fill(GOOD);
    await card.getByRole('button', { name: 'Continue' }).click();
    await expect(card.getByRole('alert')).toContainText(
      'Send the message again',
    );
    await expect(card.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  test('shows finished answers after a reload', async ({ page }) => {
    await mockTriage(page, { state: 'done' });
    await page.goto('/triage');
    await page.reload();
    const result = page.getByTestId('triage-result');
    await expect(result).toContainText(MESSAGE);
    await expect(result).toContainText('The summary.');
  });

  test('asks for a message when the form is empty', async ({ page }) => {
    await mockTriage(page, { state: 'done' });
    await page.goto('/triage');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('Enter a message.')).toBeVisible();
  });
});
