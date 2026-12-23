import { expect, type Page, test } from '@playwright/test';

// The chat's approval prompt against a mocked /chat route: the suite doesn't
// start Mastra. The server side (the command waits) is unit-tested in
// apps/mastra agents/agent.spec.ts.

const COMMAND = 'echo hello';
const TOOL = 'mastra_workspace_execute_command';
const APPROVAL_ID = 'run-1::call-1';

interface ChatBody {
  messages: {
    role: string;
    parts: { state?: string; approval?: { id: string; approved?: boolean } }[];
  }[];
}

const sse = (parts: object[]) => ({
  status: 200,
  headers: {
    'Content-Type': 'text/event-stream',
    'x-vercel-ai-ui-message-stream': 'v1',
  },
  body: `${parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')}data: [DONE]\n\n`,
});

/** Asks to run a command first, then answers. Records each request. */
async function mockChat(page: Page, stored: object[] = []) {
  const sent: ChatBody[] = [];
  await page.route('**/api/memory/threads/**', (route) =>
    route.fulfill({ json: { messages: stored } }),
  );
  await page.route('**/chat/agent', (route) => {
    const body = route.request().postDataJSON() as ChatBody;
    sent.push(body);
    const answer = body.messages.at(-1)?.parts.find((part) => part.approval);
    if (!answer) {
      return route.fulfill(
        sse([
          { type: 'start', messageId: 'answer-1' },
          { type: 'start-step' },
          {
            type: 'tool-input-available',
            toolCallId: 'call-1',
            toolName: TOOL,
            input: { command: COMMAND },
            dynamic: true,
          },
          {
            type: 'tool-approval-request',
            approvalId: APPROVAL_ID,
            toolCallId: 'call-1',
          },
          { type: 'finish' },
        ]),
      );
    }
    return route.fulfill(
      sse([
        { type: 'start', messageId: 'answer-1' },
        answer.approval?.approved
          ? {
              type: 'tool-output-available',
              toolCallId: 'call-1',
              output: 'hello',
              dynamic: true,
            }
          : { type: 'tool-output-denied', toolCallId: 'call-1' },
        { type: 'start-step' },
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'All done.' },
        { type: 'text-end', id: 'text-1' },
        { type: 'finish' },
      ]),
    );
  });
  return sent;
}

/** A command the way Mastra stores it: `call` is still waiting for approval. */
const storedCommand = (
  id: string,
  toolCallId: string,
  state: 'call' | 'output-denied',
) => ({
  id,
  role: 'assistant',
  createdAt: `2026-01-01T00:00:0${id.at(-1)}.000Z`,
  content: {
    format: 2,
    metadata:
      state === 'call'
        ? { pendingToolApprovals: { [toolCallId]: { runId: 'run-1' } } }
        : {},
    parts: [
      {
        type: 'tool-invocation',
        toolInvocation: {
          toolCallId,
          toolName: TOOL,
          state,
          args: { command: COMMAND },
        },
      },
    ],
  },
});

async function askToRunCommand(page: Page) {
  await page.goto('/chat?agent=agent');
  await page.getByLabel('Message').fill('Run echo hello');
  await page.getByRole('button', { name: 'Send' }).click();
}

test.describe('Chat: approving a command', () => {
  for (const { button, approved, status } of [
    { button: 'Approve', approved: true, status: 'done' },
    { button: 'Decline', approved: false, status: 'declined' },
  ]) {
    test(`${button} resumes the paused run with that answer`, async ({
      page,
    }) => {
      const sent = await mockChat(page);
      await askToRunCommand(page);

      const messages = page.getByTestId('chat-messages');
      await expect(messages.getByText('needs approval')).toBeVisible();
      await expect(messages.getByText(COMMAND).last()).toBeVisible();
      await expect(page.getByLabel('Message')).toBeDisabled();
      expect(sent).toHaveLength(1);

      await page.getByRole('button', { name: button }).click();
      await expect(messages.getByText('All done.')).toBeVisible();
      await expect(messages.getByText(status, { exact: true })).toBeVisible();
      await expect(page.getByLabel('Message')).toBeEnabled();

      expect(sent).toHaveLength(2);
      expect(sent[1]?.messages.at(-1)?.parts).toContainEqual(
        expect.objectContaining({
          state: 'approval-responded',
          approval: expect.objectContaining({ id: APPROVAL_ID, approved }),
        }),
      );
    });
  }

  test('after a reload, a declined command and one left behind stay closed', async ({
    page,
  }) => {
    await mockChat(page, [
      storedCommand('answer-1', 'call-1', 'output-denied'),
      storedCommand('answer-2', 'call-2', 'call'),
      {
        id: 'answer-3',
        role: 'assistant',
        createdAt: '2026-01-01T00:00:03.000Z',
        content: { format: 2, parts: [{ type: 'text', text: 'Moving on.' }] },
      },
    ]);
    await page.goto('/chat?agent=agent');

    const messages = page.getByTestId('chat-messages');
    await expect(messages.getByText('Moving on.')).toBeVisible();
    await expect(messages.getByText('declined', { exact: true })).toBeVisible();
    await expect(messages.getByText('not approved')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expect(page.getByLabel('Message')).toBeEnabled();
  });

  test('a waiting command can still be answered after a reload', async ({
    page,
  }) => {
    const sent = await mockChat(page, [
      storedCommand('answer-1', 'call-1', 'call'),
    ]);
    await page.goto('/chat?agent=agent');
    await page.getByRole('button', { name: 'Approve' }).click();

    await expect(page.getByText('All done.')).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.messages.at(-1)?.parts).toContainEqual(
      expect.objectContaining({
        approval: expect.objectContaining({ id: APPROVAL_ID, approved: true }),
      }),
    );
  });
});
