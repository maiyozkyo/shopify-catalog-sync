import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'catalog-sync-e2e-'));

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3111', viewport: { width: 1366, height: 900 } },
  webServer: {
    command: 'node src/web/server.ts',
    url: 'http://127.0.0.1:3111',
    env: { PORT: '3111', DATA_DIR: dataDir },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
