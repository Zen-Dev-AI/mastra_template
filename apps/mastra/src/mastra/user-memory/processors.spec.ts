import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import { LIST_DOCS_PAGES_TOOL_KEY, SEARCH_DOCS_TOOL_KEY } from '../lib/rag';
import {
  hideTurnsAboveRole,
  RecallUserMemory,
  toolResultCleared,
} from './processors';
import { allowAll, inMemoryUserMemoryStore } from './test-fixtures';
import { recordCorrection, savePreferences } from './writes';

type Prompt = Parameters<typeof hideTurnsAboveRole>[0];

const passage = (url: string, classification?: string) => ({
  text: `Passage from ${url}`,
  url,
  ...(classification && { classification }),
});

/** One earlier turn: question, search, result, answer. */
function turn(id: string, passages: ReturnType<typeof passage>[]): Prompt {
  return [
    { role: 'user', content: [{ type: 'text', text: `question ${id}` }] },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: id,
          toolName: SEARCH_DOCS_TOOL_KEY,
          input: { queryText: id },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: id,
          toolName: SEARCH_DOCS_TOOL_KEY,
          output: { type: 'json', value: { relevantContext: passages } },
        },
      ],
    },
    { role: 'assistant', content: [{ type: 'text', text: `answer ${id}` }] },
  ];
}

const system: Prompt = [{ role: 'system', content: 'You answer from docs.' }];
const current: Prompt = [
  {
    role: 'user',
    content: [{ type: 'text', text: 'What did you say before?' }],
  },
];

const texts = (prompt: Prompt) => JSON.stringify(prompt);

describe('toolResultCleared', () => {
  const result = (items: ReturnType<typeof passage>[]) => ({
    type: 'json',
    value: { relevantContext: items },
  });

  it('clears a result whose passages are all within the role', () => {
    expect(
      toolResultCleared(
        SEARCH_DOCS_TOOL_KEY,
        result([passage('a', 'public')]),
        'guest',
      ),
    ).toBe(true);
  });

  it('rejects a result with any passage above the role', () => {
    const output = result([passage('a', 'public'), passage('b', 'internal')]);
    expect(toolResultCleared(SEARCH_DOCS_TOOL_KEY, output, 'guest')).toBe(
      false,
    );
    expect(toolResultCleared(SEARCH_DOCS_TOOL_KEY, output, 'employee')).toBe(
      true,
    );
  });

  it('fails closed on a missing classification or an unreadable result', () => {
    expect(
      toolResultCleared(SEARCH_DOCS_TOOL_KEY, result([passage('a')]), 'admin'),
    ).toBe(false);
    expect(
      toolResultCleared(
        SEARCH_DOCS_TOOL_KEY,
        { type: 'text', value: 'oops' },
        'admin',
      ),
    ).toBe(false);
  });

  it('reads text-encoded JSON results and the page list', () => {
    const pages = {
      type: 'text',
      value: JSON.stringify({
        pages: [{ url: 'x', classification: 'internal' }],
      }),
    };
    expect(toolResultCleared(LIST_DOCS_PAGES_TOOL_KEY, pages, 'guest')).toBe(
      false,
    );
    expect(toolResultCleared(LIST_DOCS_PAGES_TOOL_KEY, pages, 'admin')).toBe(
      true,
    );
  });

  it('ignores tools that return no documents', () => {
    expect(
      toolResultCleared(
        'saveUserPreferencesTool',
        { type: 'json', value: {} },
        'guest',
      ),
    ).toBe(true);
  });
});

describe('hideTurnsAboveRole', () => {
  const prompt: Prompt = [
    ...system,
    ...turn('public-q', [passage('https://docs/public', 'public')]),
    ...turn('secret-q', [passage('https://docs/secret', 'confidential')]),
    ...current,
  ];

  it('keeps every turn for a role cleared for all of them', () => {
    expect(hideTurnsAboveRole(prompt, 'admin')).toEqual(prompt);
  });

  it('drops the whole turn (question, results, answer) above the role', () => {
    const guest = hideTurnsAboveRole(prompt, 'guest');
    expect(texts(guest)).not.toContain('docs/secret');
    expect(texts(guest)).not.toContain('answer secret-q');
    expect(texts(guest)).not.toContain('question secret-q');
    // The rest stays, in order.
    expect(guest).toEqual([
      ...system,
      ...turn('public-q', [passage('https://docs/public', 'public')]),
      ...current,
    ]);
  });

  it('never touches the current turn', () => {
    const inProgress: Prompt = [
      ...system,
      ...turn('now', [passage('https://docs/secret', 'confidential')]).slice(
        0,
        3,
      ),
    ];
    // The last user message starts the current run: nothing to hide.
    expect(hideTurnsAboveRole(inProgress, 'guest')).toEqual(inProgress);
  });
});

describe('RecallUserMemory', () => {
  async function run(role: string | undefined, resourceId?: string) {
    const { store } = await inMemoryUserMemoryStore();
    await savePreferences(
      { answerLength: 'short', addTopics: ['acquisition plans'] },
      { userId: 'user-1', role: 'admin', store, check: allowAll },
    );
    await recordCorrection(
      { kind: 'style', statement: 'No code samples.' },
      { userId: 'user-1', role: 'guest', store, check: allowAll },
    );

    const requestContext = new RequestContext();
    if (role) {
      requestContext.set('role', role);
    }
    if (resourceId) {
      requestContext.set('MastraMemory', { resourceId });
    }
    const processor = new RecallUserMemory(async () => store);
    return processor.processInput({
      messages: [],
      systemMessages: [],
      requestContext,
    } as never);
  }

  const recalled = (result: unknown) =>
    (result as { systemMessages?: { content: string }[] }).systemMessages?.[0]
      ?.content ?? null;

  it('recalls nothing without a memory resource', async () => {
    expect(recalled(await run('admin'))).toBeNull();
  });

  it("adds the user's memory, filtered by the request's role", async () => {
    const admin = recalled(await run('admin', 'user-1'));
    expect(admin).toContain('acquisition plans');
    expect(admin).toContain('No code samples.');

    const guest = recalled(await run('guest', 'user-1'));
    expect(guest).toContain('answer length: short');
    expect(guest).toContain('No code samples.');
    expect(guest).not.toContain('acquisition plans');
  });

  it('treats a missing role as guest', async () => {
    expect(recalled(await run(undefined, 'user-1'))).not.toContain(
      'acquisition plans',
    );
  });
});
