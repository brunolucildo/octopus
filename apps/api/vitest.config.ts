import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // Os testes não falam com Redis nem com o Postgres do cache (spec 0012): o cache entra desligado
    // e os testes dele o ligam de propósito, com camadas falsas.
    env: { CACHE_ENABLED: 'false' },
  },
});
