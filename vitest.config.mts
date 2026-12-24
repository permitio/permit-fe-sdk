import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      '#transport': `${process.cwd()}/src/transport.ts`,
      '#client': `${process.cwd()}/src/index.ts`,
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'demo_server/**/*.test.ts'],
    clearMocks: true,
    restoreMocks: true,
    maxWorkers: 2,
    coverage: {
      include: ['src/*.ts'],
      exclude: ['src/*.test.ts', 'src/types.ts'],
      thresholds: { lines: 95, functions: 95, branches: 90, statements: 95 },
    },
  },
});
