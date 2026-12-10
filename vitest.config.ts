import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: {
    __NOCTUA_DEV_HARNESS__: 'true'
  },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main'),
      '@renderer': resolve('src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./test/setup.ts'],
    // Undo per-test changes to globals, env vars and spies after every test,
    // even when the test fails before its own cleanup runs, so no test can
    // leak state into the next one.
    unstubGlobals: true,
    unstubEnvs: true,
    restoreMocks: true,
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      include: ['src/main/**/*.ts', 'src/shared/**/*.ts', 'src/renderer/src/lib/**/*.ts'],
      exclude: ['**/*.d.ts', 'src/main/dev/**']
    }
  }
})
