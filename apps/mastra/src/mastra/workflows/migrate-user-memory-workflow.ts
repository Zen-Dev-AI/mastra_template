import { createStep, createWorkflow } from '@mastra/core/workflows';
import { PostgresStore } from '@mastra/pg';
import {
  MigrateUserMemoryInputSchema,
  MigrateUserMemoryResultSchema,
} from '@repo/contracts/mastra';
import { MASTRA_SCHEMA } from '../lib/rag';
import {
  listUserMemoryIds,
  migrateAllUserMemory,
} from '../user-memory/migrate-all';
import { userMemoryStoreOf } from '../user-memory/tools';

/**
 * Upgrades every stored docs-assistant user memory to the current schema
 * (user-memory/schema.ts). Records are also upgraded lazily when their user
 * comes back; this migrates the rest in one go. Run it from Studio or the
 * HTTP API, as often as you like: it only writes records on an old schema.
 */
const migrateUserMemory = createStep({
  id: 'migrate-user-memory',
  description: 'Upgrades stored user memories to the current schema.',
  inputSchema: MigrateUserMemoryInputSchema,
  outputSchema: MigrateUserMemoryResultSchema,
  execute: async ({ inputData, mastra }) => {
    const storage = mastra.getStorage();
    if (!(storage instanceof PostgresStore)) {
      throw new Error('Migrating user memory needs the Postgres store.');
    }
    const store = await userMemoryStoreOf(mastra);
    if (!store) {
      throw new Error('The storage has no memory domain.');
    }
    const userIds = await listUserMemoryIds(storage.db, MASTRA_SCHEMA);
    return migrateAllUserMemory(store, userIds, { dryRun: inputData.dryRun });
  },
});

export const migrateUserMemoryWorkflow = createWorkflow({
  id: 'migrate-user-memory',
  description:
    'Upgrades every stored docs-assistant user memory to the current schema. Idempotent; dryRun counts without writing.',
  inputSchema: MigrateUserMemoryInputSchema,
  outputSchema: MigrateUserMemoryResultSchema,
})
  .then(migrateUserMemory)
  .commit();
