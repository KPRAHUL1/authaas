import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { testEnv } from './test/test-env.js';

// Local runs reuse the developer's .env; CI provides variables directly.
try {
  process.loadEnvFile('../../.env');
} catch {
  // no .env file
}

export default defineConfig({
  // SWC emits the decorator metadata NestJS dependency injection relies on (esbuild does not).
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.test.ts'],
    env: testEnv(process.env),
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    // Integration tests share one database; run files serially.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
