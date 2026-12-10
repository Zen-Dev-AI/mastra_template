import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createTestDb } from '@repo/db/testing';
import { DB_PORT } from './env.js';

/**
 * Starts a migrated, in-memory Postgres (PGlite) and serves it over TCP so the
 * API under test and the test fixtures can connect with their normal driver.
 * It lives for the whole run and is discarded afterwards.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const testDb = await createTestDb();

  const server = new PGLiteSocketServer({
    db: testDb.client,
    host: '127.0.0.1',
    port: DB_PORT,
    // PGlite is single-connection; the server multiplexes clients onto it.
    // Room for the API's pool (10) plus the fixtures' pool (10).
    maxConnections: 32,
  });
  await server.start();

  return async () => {
    await server.stop();
    await testDb.close();
  };
}
