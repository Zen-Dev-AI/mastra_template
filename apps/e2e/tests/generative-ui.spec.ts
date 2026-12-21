import { expect, type Page, test } from '@playwright/test';

// The Generative UI page against a mocked POST /ag-ui/docs-assistant: the
// suite doesn't start Mastra. The mock streams AG-UI events the way
// @ag-ui/mastra does, so the page's job (render valid catalog blocks, show
// everything else as text) is tested end to end in the browser.

const AG_UI_ROUTE = '**/ag-ui/docs-assistant';

/** Streams `answer` as an AG-UI run: started, text in chunks, finished. */
async function mockAnswer(page: Page, answer: string) {
  await page.route(AG_UI_ROUTE, (route) => {
    const input = route.request().postDataJSON() as {
      threadId: string;
      runId: string;
    };
    const messageId = 'assistant-1';
    const chunks = answer.match(/[\s\S]{1,40}/g) ?? [];
    const events = [
      { type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId },
      { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' },
      ...chunks.map((delta) => ({
        type: 'TEXT_MESSAGE_CONTENT',
        messageId,
        delta,
      })),
      { type: 'TEXT_MESSAGE_END', messageId },
      { type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId },
    ];
    return route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
      body: events
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join(''),
    });
  });
}

async function ask(page: Page, question: string) {
  await page.goto('/generative-ui');
  await page.getByRole('textbox').fill(question);
  await page.getByRole('textbox').press('Enter');
}

const fence = (...lines: string[]) =>
  ['```openui-lang', ...lines, '```'].join('\n');

test.describe('Generative UI page', () => {
  test('renders valid catalog components next to the text', async ({
    page,
  }) => {
    await mockAnswer(
      page,
      [
        'Create the workflow, then start a run.',
        fence(
          'root = Answer([s, t])',
          's = Steps("Run a workflow", [{title: "Create it", detail: "createWorkflow()"}, {title: "Start a run"}])',
          't = ComparisonTable("Agent or workflow", ["Agent", "Workflow"], [{label: "Who picks the steps", cells: ["The model", "You"]}])',
        ),
        'Sources: https://mastra.ai/docs/workflows/overview',
      ].join('\n\n'),
    );
    await ask(page, 'How do I run a workflow?');

    await expect(
      page.getByText('Create the workflow, then start a run.'),
    ).toBeVisible();
    const steps = page.getByTestId('genui-steps');
    await expect(steps.getByRole('listitem')).toHaveCount(2);
    await expect(steps).toContainText('createWorkflow()');
    const table = page.getByTestId('genui-comparison-table');
    await expect(
      table.getByRole('row', { name: /Who picks the steps/ }),
    ).toContainText('The model');
    await expect(page.getByTestId('genui-fallback')).toHaveCount(0);
  });

  test('renders source cards as links', async ({ page }) => {
    await mockAnswer(
      page,
      `Two pages cover memory.\n\n${fence(
        'root = Answer([c])',
        'c = SourceCards([{title: "Memory overview", url: "https://mastra.ai/docs/memory/overview"}])',
      )}`,
    );
    await ask(page, 'Which pages cover memory?');

    await expect(
      page
        .getByTestId('genui-source-cards')
        .getByRole('link', { name: 'Memory overview' }),
    ).toHaveAttribute('href', 'https://mastra.ai/docs/memory/overview');
  });

  test('shows an unknown component as text, never as HTML', async ({
    page,
  }) => {
    await mockAnswer(
      page,
      `Here you go.\n\n${fence('root = Answer([x])', 'x = Html("<b id=\\"injected\\">bold</b>")')}`,
    );
    await ask(page, 'Show me something');

    const fallback = page.getByTestId('genui-fallback');
    await expect(fallback).toContainText('<b id="injected">bold</b>');
    await expect(fallback).toContainText('unknown-component');
    await expect(page.locator('#injected')).toHaveCount(0);
  });

  test('shows a component with invalid props as text', async ({ page }) => {
    await mockAnswer(
      page,
      fence(
        'root = Answer([c])',
        'c = SourceCards([{title: "Click me", url: "javascript:alert(1)"}])',
      ),
    );
    await ask(page, 'Sources?');

    await expect(page.getByTestId('genui-fallback')).toContainText('Click me');
    await expect(page.getByTestId('genui-source-cards')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Click me' })).toHaveCount(0);
  });

  test('shows a plain answer as text', async ({ page }) => {
    await mockAnswer(page, 'Workflow state holds values across steps.');
    await ask(page, 'What is workflow state for?');

    await expect(
      page.getByText('Workflow state holds values across steps.'),
    ).toBeVisible();
    await expect(page.getByTestId('genui-steps')).toHaveCount(0);
    await expect(page.getByTestId('genui-fallback')).toHaveCount(0);
  });

  test('shows an error when the server rejects the run', async ({ page }) => {
    await page.route(AG_UI_ROUTE, (route) =>
      route.fulfill({ status: 500, json: { message: 'boom' } }),
    );
    await ask(page, 'Anything');

    await expect(page.getByRole('alert')).toBeVisible();
  });
});
