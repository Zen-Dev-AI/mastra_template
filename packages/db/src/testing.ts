import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database } from './client.js';
import { migrationsFolder } from './migrate.js';
import * as schema from './schema.js';

// Test-only entry point (`@repo/db/testing`). Not re-exported from the package
// root, so production code never loads PGlite. Consumers add
// `@electric-sql/pglite` as a devDependency (it is an optional peer here).

export interface TestDb {
  /** Drizzle instance backed by an in-memory Postgres (PGlite), fully migrated. */
  db: Database;
  /** The underlying PGlite instance, for raw SQL in tests. */
  client: PGlite;
  /** Empties every table in the public schema. Call it in `beforeEach`. */
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Starts an in-memory Postgres with all migrations applied. No Docker or
 * running database needed. Create one per test file (`beforeAll`) and
 * `reset()` between tests.
 */
export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, { migrationsFolder });

  return {
    // The query builder (select/insert/update/delete/returning) behaves the
    // same as the postgres.js driver the app uses. Only raw `execute()`
    // results differ in shape, so mock those where a test needs them.
    db: pgliteDb as unknown as Database,
    client,
    reset: async () => {
      const { rows } = await client.query<{ tablename: string }>(
        `select tablename from pg_tables where schemaname = 'public'`,
      );
      if (rows.length === 0) {
        return;
      }
      const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
      await client.exec(`truncate table ${tables} restart identity cascade`);
    },
    close: () => client.close(),
  };
}
