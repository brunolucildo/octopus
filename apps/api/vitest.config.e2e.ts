import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // O cache (spec 0012) entra desligado nos e2e: sem Redis nem Postgres de cache; os e2e do cache o ligam.
    env: { CACHE_ENABLED: 'false' },
  },
});
