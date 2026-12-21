import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it, vi } from 'vitest';
import { migrateAllUserMemory } from './migrate-all';
import {
  migrateV1ToV2,
  readStoredUserMemory,
  serializeUserMemory,
} from './migrate';
import { RecallUserMemory } from './processors';
import {
  emptyUserMemory,
  USER_MEMORY_SCHEMA_VERSION,
  type UserMemoryV1,
  UserMemorySchema,
} from './schema';
import { loadUserMemory, migrateStoredUserMemory } from './store';
import { allowAll, inMemoryUserMemoryStore } from './test-fixtures';
import { recordCorrection } from './writes';

/** A record as the v1 code stored it (commit "user memory schema v1"). */
const v1: UserMemoryV1 = {
  schemaVersion: 1,
  answerLength: 'short',
  answerFormat: 'bullets',
  topics: [
    { name: 'workflows', classification: 'public' },
    { name: 'acquisition plans', classification: 'confidential' },
  ],
  corrections: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'style',
      text: 'No code samples.',
      classification: 'public',
      recordedAt: '2026-12-01T10:00:00.000Z',
    },
  ],
};

const v2 = {
  schemaVersion: 2,
  preferences: { answerLength: 'short', answerFormat: 'bullets' },
  interests: [
    { topic: 'workflows', classification: 'public' },
    { topic: 'acquisition plans', classification: 'confidential' },
  ],
  corrections: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'style',
      statement: 'No code samples.',
      classification: 'public',
      recordedAt: '2026-12-01T10:00:00.000Z',
    },
  ],
};

describe('the v2 schema', () => {
  it('is the current version', () => {
    expect(USER_MEMORY_SCHEMA_VERSION).toBe(2);
    expect(UserMemorySchema.parse(emptyUserMemory()).schemaVersion).toBe(2);
  });

  it('rejects v1 field names, so old records must go through migration', () => {
    expect(
      UserMemorySchema.safeParse({ ...v1, schemaVersion: 2 }).success,
    ).toBe(false);
  });

  it('keeps every item classified', () => {
    const { classification: _, ...untagged } = v2.interests[0]!;
    expect(
      UserMemorySchema.safeParse({ ...v2, interests: [untagged] }).success,
    ).toBe(false);
  });
});

describe('migrateV1ToV2', () => {
  it('moves and renames every field without losing anything', () => {
    expect(migrateV1ToV2(v1)).toEqual(v2);
  });

  it('keeps classifications, so the role filter still applies', () => {
    expect(migrateV1ToV2(v1).interests.map((i) => i.classification)).toEqual([
      'public',
      'confidential',
    ]);
  });

  it('handles a record with no preferences', () => {
    expect(
      migrateV1ToV2({ schemaVersion: 1, topics: [], corrections: [] }),
    ).toEqual(emptyUserMemory());
  });
});

describe('readStoredUserMemory', () => {
  it('reads a v1 record as migrated', () => {
    expect(readStoredUserMemory(JSON.stringify(v1))).toEqual({
      memory: v2,
      status: 'migrated',
      storedVersion: 1,
    });
  });

  it('is idempotent: its own output reads back as current and unchanged', () => {
    const once = readStoredUserMemory(JSON.stringify(v1)).memory;
    const twice = readStoredUserMemory(serializeUserMemory(once));
    expect(twice).toEqual({
      memory: once,
      status: 'current',
      storedVersion: 2,
    });
  });

  it.each([
    ['not JSON', '{oops'],
    ['an unknown version', JSON.stringify({ ...v2, schemaVersion: 9 })],
    ['no version', JSON.stringify({ topics: [] })],
    ['a broken v1 record', JSON.stringify({ ...v1, topics: 'workflows' })],
  ])('treats %s as invalid and recalls nothing', (_name, raw) => {
    const read = readStoredUserMemory(raw);
    expect(read.status).toBe('invalid');
    expect(read.memory).toEqual(emptyUserMemory());
    expect(read.error).toBeTruthy();
  });
});

describe('migrating stored records in place', () => {
  async function storeWith(records: Record<string, string>) {
    const { store, memory } = await inMemoryUserMemoryStore();
    for (const [userId, raw] of Object.entries(records)) {
      await store.update(userId, () => raw);
    }
    const raw = async (userId: string) => store.read(userId);
    return { store, memory, raw };
  }

  it('rewrites an old record once, then leaves it alone', async () => {
    const { store, raw } = await storeWith({ alice: JSON.stringify(v1) });

    expect(await migrateStoredUserMemory(store, 'alice')).toBe('migrated');
    const after = await raw('alice');
    expect(JSON.parse(after!)).toEqual(v2);

    expect(await migrateStoredUserMemory(store, 'alice')).toBe('current');
    expect(await raw('alice')).toBe(after);
  });

  it('never rewrites an invalid record or creates an empty one', async () => {
    const { store, raw } = await storeWith({ bob: '{oops' });
    expect(await migrateStoredUserMemory(store, 'bob')).toBe('invalid');
    expect(await raw('bob')).toBe('{oops');
    expect(await migrateStoredUserMemory(store, 'nobody')).toBe('empty');
    expect(await raw('nobody')).toBeUndefined();
  });

  it('migrates a batch, and a second run changes nothing', async () => {
    const { store, raw } = await storeWith({
      alice: JSON.stringify(v1),
      bob: '{oops',
      carol: serializeUserMemory(v2 as never),
    });
    const users = ['alice', 'bob', 'carol'];

    expect(
      await migrateAllUserMemory(store, users, { dryRun: true }),
    ).toMatchObject({
      migrated: 1,
      current: 1,
      invalid: 1,
    });
    // A dry run writes nothing.
    expect(JSON.parse((await raw('alice'))!)).toEqual(v1);

    expect(await migrateAllUserMemory(store, users)).toEqual({
      schemaVersion: 2,
      dryRun: false,
      scanned: 3,
      migrated: 1,
      current: 1,
      invalid: 1,
      invalidUserIds: ['bob'],
    });
    const snapshot = await Promise.all(users.map(raw));

    // The second run must not write at all, not just write the same bytes.
    const writes = vi.spyOn(store, 'update');
    expect(await migrateAllUserMemory(store, users)).toMatchObject({
      migrated: 0,
      current: 2,
      invalid: 1,
    });
    expect(await Promise.all(users.map(raw))).toEqual(snapshot);
    expect(writes).not.toHaveBeenCalled();
  });

  it('keeps an old record usable: recall reads it and writes add to it', async () => {
    const { store, raw } = await storeWith({ alice: JSON.stringify(v1) });

    // Recall reads the v1 record (and migrates it in place on the way).
    const requestContext = new RequestContext();
    requestContext.set('role', 'admin');
    requestContext.set('MastraMemory', { resourceId: 'alice' });
    const result = (await new RecallUserMemory(async () => store).processInput({
      messages: [],
      systemMessages: [],
      requestContext,
    } as never)) as { systemMessages: { content: string }[] };
    const recalled = result.systemMessages[0]!.content;
    expect(recalled).toContain('answer length: short');
    expect(recalled).toContain('acquisition plans');
    expect(recalled).toContain('No code samples.');
    expect(JSON.parse((await raw('alice'))!).schemaVersion).toBe(2);

    // A new write lands on the migrated record and keeps the old items.
    await recordCorrection(
      { kind: 'style', statement: 'Answer in British English.' },
      { userId: 'alice', role: 'guest', store, check: allowAll },
    );
    const { memory, status } = await loadUserMemory(store, 'alice');
    expect(status).toBe('current');
    expect(memory.corrections.map((c) => c.statement)).toEqual([
      'No code samples.',
      'Answer in British English.',
    ]);
    expect(memory.interests).toHaveLength(2);
  });

  it('a write on a v1 record migrates it in the same atomic update', async () => {
    const { store, raw } = await storeWith({ alice: JSON.stringify(v1) });
    await recordCorrection(
      { kind: 'fact', statement: 'Steps run in parallel with .parallel().' },
      { userId: 'alice', role: 'guest', store, check: allowAll },
    );
    const stored = JSON.parse((await raw('alice'))!);
    expect(stored.schemaVersion).toBe(2);
    expect(stored.preferences).toEqual(v2.preferences);
    expect(stored.corrections).toHaveLength(2);
  });
});
