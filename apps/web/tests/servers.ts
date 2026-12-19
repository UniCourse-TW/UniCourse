// Keep the test clients and Playwright-managed servers on the same local ports.
export const API = `http://${process.env.API_BIND ?? '127.0.0.1:3001'}`;
export const webPort = Number(process.env.E2E_PORT ?? 5173);
export const downPort = Number(process.env.E2E_DOWN_PORT ?? 5175);
export const WEB = `http://127.0.0.1:${webPort}`;
export const DOWN = `http://127.0.0.1:${downPort}`;
