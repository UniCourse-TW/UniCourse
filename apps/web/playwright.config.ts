import { defineConfig, devices } from '@playwright/test';
import { API, WEB, DOWN, webPort, downPort } from './tests/servers';

export default defineConfig({
  testDir: './tests',
  use: { baseURL: WEB },
  projects: [
    { name: 'Pixel 7', use: devices['Pixel 7'] },
    { name: 'Desktop Chromium', use: devices['Desktop Chrome'], testMatch: ['ui-components.spec.ts', 'planner.spec.ts'] }
  ],
  webServer: [
    { command: '../../target/debug/unicourse-api', url: `${API}/api/schools` },
    {
      command: `node ./node_modules/vite/bin/vite.js dev --host 127.0.0.1 --port ${webPort} --strictPort`,
      env: { API_ORIGIN: API },
      url: WEB
    },
    {
      // Same app with its catalog API pointing nowhere, for the outage copies (tests/offline.spec.ts).
      command: `node ./node_modules/vite/bin/vite.js dev --host 127.0.0.1 --port ${downPort} --strictPort`,
      url: DOWN,
      env: { API_ORIGIN: 'http://127.0.0.1:9' }
    }
  ]
});
