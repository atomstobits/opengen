import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@opengen/web-edition/client': resolve(
        import.meta.dirname,
        'apps/web/app/edition-client-oss.ts',
      ),
      '@opengen/web-edition/pages': resolve(
        import.meta.dirname,
        'apps/web/app/edition-pages-oss.ts',
      ),
      '@opengen/web-edition/pricing-page': resolve(
        import.meta.dirname,
        'apps/web/app/edition-pricing-page-oss.ts',
      ),
      '@opengen/web-edition/legal-pages': resolve(
        import.meta.dirname,
        'apps/web/app/edition-legal-pages-oss.ts',
      ),
      '@opengen/web-edition': resolve(import.meta.dirname, 'apps/web/app/edition-oss.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 15_000,
    hookTimeout: 20_000,
    // A worker intentionally claims the global queue. Independent fixture files
    // must not consume each other's work; concurrent admission tests still use
    // the native PostgreSQL pool inside their own test.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
