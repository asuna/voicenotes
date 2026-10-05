import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // One process, shared module state: containers + app boot once for the suite.
    pool: 'forks',
    poolOptions: { forks: { singleFork: true, isolate: false } },
    testTimeout: 180_000,
    hookTimeout: 180_000,
    maxConcurrency: 1,
    fileParallelism: false,
  },
});
