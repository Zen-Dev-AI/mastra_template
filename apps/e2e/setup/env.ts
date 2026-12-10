// The e2e suite runs its own API and web servers on dedicated ports against
// an in-memory Postgres (PGlite, started in global-setup.ts), so it needs no
// Docker and never touches the dev servers or the dev data.

export const API_PORT = 3101;
export const WEB_PORT = 3100;
export const DB_PORT = 5434;

export const API_URL = `http://localhost:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;

/** PGlite's socket server speaks the Postgres wire protocol, without SSL. */
export const TEST_DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${DB_PORT}/postgres?sslmode=disable`;
