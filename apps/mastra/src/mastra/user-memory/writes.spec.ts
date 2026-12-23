import { describe, expect, it } from 'vitest';
import type { MemoryWriteCheck } from './guard';
import { emptyUserMemory, MAX_CORRECTIONS } from './schema';
import { loadUserMemory, userMemoryResourceId } from './store';
import { allowAll, inMemoryUserMemoryStore } from './test-fixtures';
import { renderRecalledMemory } from './policy';
import {
  FORGET_NOTE,
  forgetUserMemory,
  type MemoryWriteContext,
  recordCorrection,
  savePreferences,
} from './writes';

const fixed = {
  now: () => new Date('2026-12-01T10:00:00.000Z'),
  newId: () => '00000000-0000-4000-8000-000000000001',
};

async function writer(
  overrides: Partial<MemoryWriteContext> = {},
): Promise<MemoryWriteContext & { raw: () => Promise<unknown> }> {
  const { store, memory } = await inMemoryUserMemoryStore();
  return {
    userId: 'user-1',
    role: 'guest',
    store,
    check: allowAll,
    ...fixed,
    ...overrides,
    raw: async () =>
      (
        await memory.getResourceById({
          resourceId: userMemoryResourceId('user-1'),
        })
      )?.workingMemory,
  };
}

describe('savePreferences', () => {
  it('stores preferences and tags topics with the writer role', async () => {
    const context = await writer({ role: 'employee' });
    await savePreferences(
      { answerLength: 'short', answerFormat: 'bullets', addTopics: ['rag'] },
      context,
    );

    const { memory, status } = await loadUserMemory(context.store, 'user-1');
    expect(status).toBe('current');
    expect(memory).toMatchObject({
      preferences: { answerLength: 'short', answerFormat: 'bullets' },
      interests: [{ topic: 'rag', classification: 'internal' }],
    });
  });

  it('keeps earlier fields when a later write sets others', async () => {
    const context = await writer();
    await savePreferences({ answerLength: 'short' }, context);
    await savePreferences(
      { answerFormat: 'steps', addTopics: ['memory'] },
      context,
    );
    await savePreferences({ removeTopics: ['Memory'] }, context);

    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory).toMatchObject({
      preferences: { answerLength: 'short', answerFormat: 'steps' },
      interests: [],
    });
  });

  it('stores nothing when the check rejects a topic', async () => {
    const reject: MemoryWriteCheck = async () => ({
      ok: false,
      reason: 'It looks like it contains an email address.',
      guard: 'memory-text-screen',
    });
    const context = await writer({ check: reject });

    await expect(
      savePreferences(
        { answerLength: 'short', addTopics: ['jane@example.com'] },
        context,
      ),
    ).resolves.toEqual({
      saved: false,
      reason: 'Topic not saved: It looks like it contains an email address.',
    });
    expect(await context.raw()).toBeUndefined();
  });
});

describe('recordCorrection', () => {
  it('records a structured correction tagged with the writer role', async () => {
    const context = await writer({ role: 'admin' });
    await recordCorrection(
      { kind: 'style', statement: ' Shorter answers, please. ' },
      context,
    );

    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory.corrections).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        kind: 'style',
        statement: 'Shorter answers, please.',
        classification: 'confidential',
        recordedAt: '2026-12-01T10:00:00.000Z',
      },
    ]);
  });

  it('replaces a repeated statement and caps the list', async () => {
    let n = 0;
    const context = await writer({
      newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    });
    for (let i = 0; i < MAX_CORRECTIONS + 5; i += 1) {
      await recordCorrection(
        { kind: 'style', statement: `Rule ${i}` },
        context,
      );
    }
    await recordCorrection({ kind: 'style', statement: 'rule 24' }, context);

    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory.corrections).toHaveLength(MAX_CORRECTIONS);
    expect(memory.corrections.at(-1)?.statement).toBe('rule 24');
    expect(
      memory.corrections.filter((c) => /rule 24/i.test(c.statement)),
    ).toHaveLength(1);
  });

  it('runs the check on the statement and stores nothing on a rejection', async () => {
    const seen: string[] = [];
    const check: MemoryWriteCheck = async (text) => {
      seen.push(text);
      return { ok: false, reason: 'Blocked.', guard: 'pii-detector' };
    };
    const context = await writer({ check });

    const result = await recordCorrection(
      { kind: 'fact', statement: 'My card is 4111 1111 1111 1111' },
      context,
    );
    expect(result).toEqual({
      saved: false,
      reason: 'Correction not saved: Blocked.',
    });
    expect(seen).toEqual(['My card is 4111 1111 1111 1111']);
    expect(await context.raw()).toBeUndefined();
  });
});

describe('the store', () => {
  it("keeps the docs assistant's record apart from the learning coach's", async () => {
    const { store, memory } = await inMemoryUserMemoryStore();
    // The coach's profile, stored by Mastra for the plain resource id.
    await memory.saveResource({
      resource: {
        id: 'user-1',
        workingMemory: '{"name":"Samira"}',
        metadata: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    await savePreferences(
      { answerLength: 'short' },
      { userId: 'user-1', role: 'guest', store, check: allowAll },
    );

    const coach = await memory.getResourceById({ resourceId: 'user-1' });
    expect(coach?.workingMemory).toBe('{"name":"Samira"}');
    expect(
      (await loadUserMemory(store, 'user-1')).memory.preferences.answerLength,
    ).toBe('short');
  });

  it('forgets everything on request', async () => {
    const context = await writer();
    await savePreferences(
      { answerLength: 'short', addTopics: ['rag'] },
      context,
    );
    const result = await forgetUserMemory(context);
    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory).toEqual(emptyUserMemory());
    // Chat history is a separate store: the agent is told it stays.
    expect(result).toEqual({ saved: true, note: FORGET_NOTE });
    expect(FORGET_NOTE).toMatch(/not deleted: saved chat messages/i);
  });

  it('keeps the detail of a preference the settings cannot express', async () => {
    const context = await writer();
    const change = {
      answerLength: 'short',
      styleDetail: 'At most two sentences, and no code.',
    } as const;
    await savePreferences(change, context);
    await savePreferences(change, context); // said again: not stored twice

    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory.preferences.answerLength).toBe('short');
    expect(memory.corrections).toEqual([
      expect.objectContaining({
        kind: 'style',
        statement: 'At most two sentences, and no code.',
      }),
    ]);
    expect(renderRecalledMemory(memory)).toContain(
      '- At most two sentences, and no code.',
    );
  });

  it('checks the detail before storing any of the change', async () => {
    const context = await writer({
      check: async () => ({ ok: false, reason: 'PII', guard: 'test' }),
    });
    expect(
      await savePreferences(
        { answerLength: 'short', styleDetail: 'Sign with jane@example.com' },
        context,
      ),
    ).toMatchObject({ saved: false });
    const { memory } = await loadUserMemory(context.store, 'user-1');
    expect(memory).toEqual(emptyUserMemory());
  });
});
