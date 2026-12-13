import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Recorded AI answers (shared fixtures) for specs that mock OpenClaw; never imported by the app.
      '@family/shared/fixtures': fileURLToPath(
        new URL(
          '../../packages/shared/src/contracts/fixtures',
          import.meta.url,
        ),
      ),
      '@family/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    setupFiles: ['./src/test/setup.ts'],
    // Each worker has its own test database (src/test/db.ts). At most 8: a run then takes up to about
    // 50 connections of the test server, which all worktrees share (max_connections in docker-compose.yml).
    maxWorkers: Math.min(8, availableParallelism()),
  },
});
