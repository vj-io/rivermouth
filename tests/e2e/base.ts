/** Shared by every browser test: no outside requests, and a record of everything the console complained about. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, type Page } from '@playwright/test';
import { E2E_DB } from './seed.ts';

export const ANSWERED = '/letters/test-token-answered-0000000000000000000000000', WORKING = '/letters/test-token-working-00000000000000000000000000';
export const PUBLIC = ['/', '/rivers/maumee', '/rivers/cuyahoga', '/rivers/lake-erie', '/cases/CUY-2026-0001', '/cases/MAU-2026-0001', '/cases/MAU-2026-0002', '/network', '/your-river', '/about', '/guardian'];
export const STATE = join(E2E_DB, '..', 'e2e-guardian.json');

/** A map style with no tiles, so that the map draws our own layers without the network. */
const STYLE = { version: 8, sources: {}, layers: [{ id: 'paper', type: 'background', paint: { 'background-color': '#eef2f2' } }] };
/** Answers from the seeded ledgers, only while this branch has no route of its own for them. */
async function ledgers(page: Page) {
  await page.route('**/api/cases/*/ledger', async (route) => {
    const real = await route.fetch();
    if (real.status() !== 404) return route.fulfill({ response: real });
    const id = new URL(route.request().url()).pathname.split('/')[3];
    const all = JSON.parse(readFileSync(join(E2E_DB, '..', 'e2e-ledgers.json'), 'utf8')) as Record<string, unknown>;
    test.info().annotations.push({ type: 'mocked', description: 'GET /api/cases/[publicId]/ledger' });
    return route.fulfill({ json: { caseId: id, entries: all[id] } });
  });
}
export const test = base.extend<{ complaints: string[] }>({
  complaints: [async ({ page }, use) => {
    const seen: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') seen.push(m.text()); });
    page.on('pageerror', (e) => seen.push(`uncaught: ${e.message}`));
    await page.route((url) => url.hostname !== 'localhost' && url.protocol.startsWith('http'), (route) =>
      route.request().url().includes('/styles/positron') ? route.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } }) : route.abort());
    await ledgers(page);
    await use(seen);
  }, { auto: true }],
});
export { expect } from '@playwright/test';
