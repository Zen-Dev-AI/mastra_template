import { describe, expect, it } from 'vitest';
import { toDocsAssistantRun } from './route';

const input = (overrides: Record<string, unknown> = {}) => ({
  threadId: 'thread-1',
  runId: 'run-1',
  state: {},
  messages: [
    { id: 'm1', role: 'user', content: 'What is a workflow?' },
    { id: 'm2', role: 'assistant', content: 'A workflow is...' },
    { id: 'm3', role: 'user', content: 'And workflow state?' },
  ],
  tools: [],
  context: [],
  forwardedProps: { resourceId: 'browser-1' },
  ...overrides,
});

describe('toDocsAssistantRun', () => {
  it('keeps only the newest user message (memory holds the rest)', () => {
    expect(toDocsAssistantRun(input())).toEqual({
      ok: true,
      run: {
        threadId: 'thread-1',
        runId: 'run-1',
        resourceId: 'browser-1',
        messages: [{ id: 'm3', role: 'user', content: 'And workflow state?' }],
      },
    });
  });

  it.each([
    ['a body that is not RunAgentInput', { hello: 'world' }],
    ['no body', undefined],
    ['no resource id', input({ forwardedProps: {} })],
    ['a blank resource id', input({ forwardedProps: { resourceId: '  ' } })],
    [
      'a last message from the assistant',
      input({ messages: [{ id: 'a', role: 'assistant', content: 'hi' }] }),
    ],
    [
      'a blank question',
      input({ messages: [{ id: 'a', role: 'user', content: '   ' }] }),
    ],
    [
      'a question that is too long',
      input({
        messages: [{ id: 'a', role: 'user', content: 'x'.repeat(4_001) }],
      }),
    ],
    ['no messages', input({ messages: [] })],
  ])('rejects %s', (_label, body) => {
    expect(toDocsAssistantRun(body).ok).toBe(false);
  });
});
