import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Live evals (`pnpm eval`): real models, so long timeouts and no retries.
// Locally the keys come from .env; in CI from the environment, which wins.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export default defineConfig({
  test: {
    include: ['src/**/*.eval.ts'],
    testTimeout: 15 * 60_000,
    hookTimeout: 5 * 60_000,
    retry: 0,
    // One file at a time: each eval re-ingests the shared corpus.
    fileParallelism: false,
  },
});
