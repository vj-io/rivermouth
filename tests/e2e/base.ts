/** Shared by every browser test: no outside requests, and a record of everything the console complained about. */
import { join } from 'node:path';
import { test as base } from '@playwright/test';
import { E2E_DB } from './seed.ts';

export const ANSWERED = '/letters/test-token-answered-0000000000000000000000000', WORKING = '/letters/test-token-working-00000000000000000000000000';
export const PUBLIC = ['/', '/rivers/maumee', '/rivers/cuyahoga', '/rivers/lake-erie', '/cases/CUY-2026-0001', '/cases/MAU-2026-0001', '/cases/MAU-2026-0002', '/cases/CUY-2026-0002', '/cases/ERI-2026-0001', '/network', '/your-river', '/about', '/guardian'];
export const STATE = join(E2E_DB, '..', 'e2e-guardian.json');

/** A map style with no tiles, so that the map draws our own layers without the network. */
const STYLE = { version: 8, sources: {}, layers: [{ id: 'paper', type: 'background', paint: { 'background-color': '#eef2f2' } }] };
export const test = base.extend<{ complaints: string[] }>({
  complaints: [async ({ page }, use) => {
    const seen: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') seen.push(m.text()); });
    page.on('pageerror', (e) => seen.push(`uncaught: ${e.message}`));
    await page.route((url) => url.hostname !== 'localhost' && url.protocol.startsWith('http'), (route) =>
      route.request().url().includes('/styles/positron') ? route.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } }) : route.abort());
    await use(seen);
  }, { auto: true }],
});
export { expect } from '@playwright/test';
