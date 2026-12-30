import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: {
      // The example extension (#17) imports this as an installed one does; tests is no package.
      '@crewfloor/api/extension': path.resolve(import.meta.dirname, 'apps/api/src/extension.ts'),
      '@crewfloor/runner/extension': path.resolve(
        import.meta.dirname,
        'apps/runner/src/extension.ts',
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
