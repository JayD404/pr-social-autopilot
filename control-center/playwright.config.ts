import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const home = (process.env.CC_TEST_DIR ??= mkdtempSync(join(tmpdir(), 'control-test-')))
const baseURL = 'http://127.0.0.1:3117'
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  outputDir: join(home, 'results'),
  use: { baseURL, viewport: { width: 1366, height: 900 } },
  webServer: {
    command: 'npm run build:fixture && node --import tsx e2e/server.ts',
    url: baseURL + '/api/snapshot',
    reuseExistingServer: false,
    env: { CONTROL_CENTER_HOME: home, CONTROL_CENTER_ALIASES: '' },
  },
})
