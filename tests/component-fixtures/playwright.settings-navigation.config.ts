import { defineConfig } from '@playwright/test'
import fixturesConfig from './playwright.config'

// Use the built renderer so the test exercises cold chunk loading with the production module graph.
export default defineConfig({
  ...fixturesConfig,
  testIgnore: [],
  testMatch: ['settings-navigation.frames.ts', 'click-stability.spec.ts', 'settings-async.spec.ts'],
  timeout: 75_000,
  use: {
    ...fixturesConfig.use,
    baseURL: 'http://127.0.0.1:5198',
    viewport: { width: 1340, height: 900 }
  },
  webServer: {
    command:
      'pnpm run build:packages && pnpm exec vite build --config config/vite.fixtures.config.ts --mode settings-navigation --outDir ../../.cache/fixtures/settings-navigation --logLevel error && pnpm exec vite preview --config config/vite.fixtures.config.ts --outDir ../../.cache/fixtures/settings-navigation --host 127.0.0.1 --port 5198 --strictPort',
    cwd: '../..',
    url: 'http://127.0.0.1:5198/fixtures.html',
    timeout: 120_000
  }
})
