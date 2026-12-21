import type { MemoryStorage } from '@mastra/core/storage';
import {
  readStoredUserMemory,
  type ReadUserMemory,
  serializeUserMemory,
} from './migrate';
import type { UserMemory } from './schema';

/**
 * The docs assistant's user memory lives in Mastra's resource working-memory
 * column, but under its own resource id. The learning coach keeps its
 * learner profile in the same column for the plain resource id (the browser
 * sends one user id to every agent), so sharing the row would let each
 * agent overwrite, and read, the other's memory.
 */
export const USER_MEMORY_RESOURCE_PREFIX = 'docs-assistant:';

export function userMemoryResourceId(userId: string): string {
  return `${USER_MEMORY_RESOURCE_PREFIX}${userId}`;
}

/** Raw access to one user's stored record. */
export interface UserMemoryStore {
  read(userId: string): Promise<string | undefined>;
  /**
   * Replaces the record with `change(existing)`. Atomic on Postgres: the
   * read and write happen under a row lock, so concurrent writes for the
   * same user never lose each other's changes.
   */
  update(
    userId: string,
    change: (existing: string | undefined) => string,
  ): Promise<void>;
}

/**
 * The store over Mastra's memory storage domain. `@mastra/pg` merges
 * atomically (`mergeResourceWorkingMemory`); other adapters, such as the
 * in-memory store in tests, fall back to read-then-write, which is only safe
 * within one process (Mastra's own fallback makes the same trade).
 */
export function userMemoryStoreFrom(memory: MemoryStorage): UserMemoryStore {
  return {
    async read(userId) {
      const resource = await memory.getResourceById({
        resourceId: userMemoryResourceId(userId),
      });
      return resource?.workingMemory ?? undefined;
    },
    async update(userId, change) {
      const resourceId = userMemoryResourceId(userId);
      if (memory.supportsAtomicWorkingMemoryMerge) {
        await memory.mergeResourceWorkingMemory({ resourceId, merge: change });
        return;
      }
      const existing = await memory.getResourceById({ resourceId });
      const workingMemory = change(existing?.workingMemory ?? undefined);
      if (existing) {
        await memory.updateResource({ resourceId, workingMemory });
      } else {
        const now = new Date();
        await memory.saveResource({
          resource: {
            id: resourceId,
            workingMemory,
            metadata: {},
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    },
  };
}

/** Reads one user's memory, upgraded to the current schema. */
export async function loadUserMemory(
  store: UserMemoryStore,
  userId: string,
): Promise<ReadUserMemory> {
  return readStoredUserMemory(await store.read(userId));
}

/**
 * Applies `change` to the user's current memory and stores the result, in
 * one atomic update. An invalid stored record is replaced (it is unreadable
 * anyway); the caller is told so it can log it.
 */
export async function updateUserMemory(
  store: UserMemoryStore,
  userId: string,
  change: (memory: UserMemory) => UserMemory,
): Promise<{ replacedInvalid: boolean }> {
  let replacedInvalid = false;
  await store.update(userId, (existing) => {
    const read = readStoredUserMemory(existing);
    replacedInvalid = read.status === 'invalid';
    return serializeUserMemory(change(read.memory));
  });
  return { replacedInvalid };
}
