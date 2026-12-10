import { test as base } from '@playwright/test';
import { createDb, type Database, sql } from '@repo/db';
import { TEST_DATABASE_URL } from '../setup/env.js';

export interface DbFixtures {
  db: Database;
  resetDb: () => Promise<void>;
}

export const test = base.extend<DbFixtures>({
  // oxlint-disable-next-line no-empty-pattern
  db: async ({}, use) => {
    const connection = createDb(TEST_DATABASE_URL);
    try {
      await use(connection.db);
    } finally {
      await connection.close();
    }
  },
  resetDb: async ({ db }, use) => {
    // Empties every table in the public schema, so new tables need no changes here.
    const reset = async () => {
      const rows = await db.execute<{ tablename: string }>(
        sql`select tablename from pg_tables where schemaname = 'public'`,
      );
      if (rows.length === 0) {
        return;
      }
      const tables = sql.join(
        rows.map((r) => sql.identifier(r.tablename)),
        sql`, `,
      );
      await db.execute(sql`truncate table ${tables} restart identity cascade`);
    };
    await use(reset);
  },
});

export { expect } from '@playwright/test';
