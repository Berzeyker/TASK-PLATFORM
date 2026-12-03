import os from 'os';
import path from 'path';
import { defineConfig } from 'vitest/config';
import { loadTestEnv } from './tests/support/testEnv';

// `npm test`: runs against a real, separate Postgres (a Neon test branch). loadTestEnv() aborts the run
// if the test DB is missing or is the same database as backend/.env.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/support/globalSetup.ts'],
    env: {
      ...loadTestEnv(),
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-not-for-production',
      ENCRYPTION_KEY: Buffer.alloc(32, 42).toString('base64'), // fixed, test-only
      CORS_ORIGIN: 'http://localhost:5173',
      AI_SERVICE_URL: 'http://localhost:8001',
      UPLOAD_DIR: path.join(os.tmpdir(), 'task-test-uploads'),
    },
    fileParallelism: false, // every file shares one database
    testTimeout: 30_000,
    hookTimeout: 180_000, // a Neon branch can take a while to wake up
  },
});
