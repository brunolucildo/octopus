import { defineConfig } from 'vitest/config';

// Evals ao vivo (spec 0014): fora do `test` e do `test:e2e` porque chamam a OpenAI e gastam tokens.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['evals/live/**/*.eval.ts'],
    env: { CACHE_ENABLED: 'false' },
  },
});
