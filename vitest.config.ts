import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    // The AI package's balance-datapoint tests (packages/ai/src/controller.test.ts)
    // run up to ~20 full headless matches each via the real solveShot sim-based
    // solver — legitimately expensive, not hung. See docs/BUILD-STATE.md.
    testTimeout: 180_000,
  },
});
