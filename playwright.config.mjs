import { defineConfig } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 3200)
const isCI = process.env.CI !== undefined

/**
 * End-to-end suite (e2e/). It opens real slides and derived data from the
 * public IDC DICOMweb proxy, so it needs network access but no credentials,
 * and it serves the built library: run `pnpm run build` first.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  /** IDC is a shared production proxy; keep the load modest */
  workers: isCI ? 1 : 2,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
    launchOptions: {
      /**
       * Software WebGL everywhere, so OpenLayers and deck.gl draw the same
       * on a laptop and on a CI runner without a GPU
       */
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `node e2e/server.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/e2e/harness/index.html`,
    reuseExistingServer: !isCI,
  },
})
