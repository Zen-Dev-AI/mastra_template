import type { MigrateUserMemoryResult } from '@repo/contracts/mastra';
import { readStoredUserMemory } from './migrate';
import { USER_MEMORY_SCHEMA_VERSION } from './schema';
import {
  migrateStoredUserMemory,
  USER_MEMORY_RESOURCE_PREFIX,
  type UserMemoryStore,
} from './store';

/** A Postgres client that can run one read query (PostgresStore.db). */
export interface SqlReader {
  any<T>(query: string, values?: unknown[]): Promise<T[]>;
}

/**
 * Every user with a stored docs-assistant memory: the resource rows under
 * the docs assistant's prefix. A read-only query on Mastra's own table
 * (Mastra has no API to list resources).
 */
export async function listUserMemoryIds(
  db: SqlReader,
  schemaName: string,
): Promise<string[]> {
  const rows = await db.any<{ id: string }>(
    `SELECT id FROM "${schemaName}"."mastra_resources" WHERE starts_with(id, $1) ORDER BY id`,
    [USER_MEMORY_RESOURCE_PREFIX],
  );
  return rows.map((row) => row.id.slice(USER_MEMORY_RESOURCE_PREFIX.length));
}

/**
 * Upgrades every listed user's record to the current schema, one atomic
 * update each. Idempotent: a second run finds them all `current` and writes
 * nothing.
 */
export async function migrateAllUserMemory(
  store: UserMemoryStore,
  userIds: readonly string[],
  { dryRun = false } = {},
): Promise<MigrateUserMemoryResult> {
  const result: MigrateUserMemoryResult = {
    schemaVersion: USER_MEMORY_SCHEMA_VERSION,
    dryRun,
    scanned: 0,
    migrated: 0,
    current: 0,
    invalid: 0,
    invalidUserIds: [],
  };
  for (const userId of userIds) {
    result.scanned += 1;
    const status = dryRun
      ? readStoredUserMemory(await store.read(userId)).status
      : await migrateStoredUserMemory(store, userId);
    if (status === 'migrated') {
      result.migrated += 1;
    } else if (status === 'invalid') {
      result.invalid += 1;
      result.invalidUserIds.push(userId);
    } else {
      result.current += 1;
    }
  }
  return result;
}
