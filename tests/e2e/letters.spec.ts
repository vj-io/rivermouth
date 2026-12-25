import type { LetterInput, LetterView } from '../../src/lib/types.ts';
import { WORKING, expect, test } from './base.ts';

const view = (o: Partial<LetterView>): LetterView => ({ to: { slug: 'cuyahoga', name: 'Cuyahoga River' }, subject: 'Test: the water looks brown', body: 'This is a test letter.', receivedAt: '2026-12-25T05:00:00.000Z', status: 'received', engine: 'rules', progress: [], reply: null, caseId: null, ...o });

test('a sample letter goes out as written, and the answer arrives while you watch', async ({ page }) => {
  let sent: LetterInput | null = null, asked = 0;
  await page.route('**/api/letters', async (r) => { sent = r.request().postDataJSON() as LetterInput; await r.fulfill({ status: 201, json: { url: WORKING } }); });
  const steps = [{ at: '2026-12-25T05:00:10.000Z', step: 'Read the letter', detail: 'A question about brown water.' }, { at: '2026-12-25T05:00:20.000Z', step: 'Checked both gauges', detail: 'Turbidity 331 FNU at Waterville.' }];
  await page.route('**/api/letters/*', (r) => { asked++; return r.fulfill({ json: asked === 1 ? view({ progress: steps }) : view({ status: 'answered', progress: steps, reply: { subject: 'Re: Test', body: 'Test reply from the river.', sentAt: '2026-12-25T05:01:00.000Z', engine: 'rules' }, caseId: 'CUY-2026-0001' }) }); });

  await page.goto('/');
  await page.getByRole('button', { name: 'brown water' }).click();
  await page.getByRole('radio', { name: /^20, / }).check({ force: true });
  await page.getByRole('button', { name: 'Send the letter' }).click();
  await page.waitForURL(`**${WORKING}`);
  expect(sent).toMatchObject({ to: 'maumee', place: 'Side Cut Metropark, Maumee', waterColour: 20, lat: null, lon: null });
  expect(sent!.body).toContain('This is a sample letter from the Rivermouth site.');
  expect(sent!.subject.length).toBeLessThanOrEqual(120);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The river is reading your letter.');
  await expect(page.getByText('Checked both gauges')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The river wrote back.');
  await expect(page.getByText('Test reply from the river.')).toBeVisible();
  // Read once, at that moment: an answer that arrives while someone watches is never held back or faded from nothing.
  const faintest = await page.getByRole('region', { name: /^The answer/ }).evaluate((e) => Math.min(...[e, ...e.querySelectorAll('*')].map((x) => Number(getComputedStyle(x).opacity))));
  expect(faintest).toBe(1);
  await expect(page.getByRole('link', { name: 'Follow CUY-2026-0001' })).toBeVisible();
  // Once answered it stops asking.
  const total = asked;
  await page.waitForTimeout(2600);
  expect(asked).toBe(total);
});
test('a letter that cannot be sent keeps your words and says why', async ({ page }) => {
  let status = 429, calls = 0;
  await page.route('**/api/letters', (r) => { calls++; return r.fulfill({ status, json: { error: 'x' } }); });
  await page.goto('/rivers/cuyahoga');
  const box = page.getByLabel('What did you see, or what do you want to know?'), send = page.getByRole('button', { name: 'Send the letter' });
  await box.fill('too short'); await send.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('at least a sentence');
  expect(calls).toBe(0);
  await box.fill('The water is brown below the bridge.'); await send.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('several letters in the last hour');
  status = 500; await send.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('the server had a problem');
  await expect(box).toHaveValue('The water is brown below the bridge.');
});
test('a place can be marked on the small map from the keyboard', async ({ page }) => {
  await page.goto('/rivers/cuyahoga');
  await page.getByRole('button', { name: 'Pick it on a map' }).click();
  await page.getByRole('button', { name: 'Mark the middle of the map' }).press('Enter');
  await expect(page.getByText('Marked at 41.395, -81.630.')).toBeVisible();
});
test('your river: asks for a location only when told to, and explains what it finds', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 39.9612, longitude: -82.9988 });
  await page.addInitScript(() => { const g = navigator.geolocation, real = g.getCurrentPosition.bind(g); g.getCurrentPosition = (...a) => { (window as never as { asked: number }).asked = 1; real(...a); }; });
  const calls: string[] = []; let status = 200;
  await page.route('**/api/your-river?*', (r) => { calls.push(new URL(r.request().url()).search); return r.fulfill({ status, json: status === 200 ? { gauges: [
    { site: 'USGS-00000001', name: 'Test River at Testville OH', lat: 39.9, lon: -83, distanceKm: 4.2, sourceUrl: 'https://waterdata.usgs.gov/', live: [{ code: '00060', name: 'Discharge', unit: 'ft³/s', v: 1200, t: '2026-12-25T05:00:00Z' }] },
  ] } : { error: 'x' } }); });
  await page.goto('/your-river');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as never as { asked?: number }).asked)).toBeUndefined();
  await page.getByRole('button', { name: 'Use where I am' }).click();
  await expect(page.getByRole('heading', { name: 'Test River at Testville OH' })).toBeVisible();
  await expect(page.getByText('With help.')).toBeVisible();
  expect(calls).toEqual(['?lat=39.96&lon=-83.00']);
  await page.getByLabel('Or type coordinates').fill('somewhere'); await page.getByRole('button', { name: 'Look', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('latitude, then longitude');
  status = 503;
  await page.getByLabel('Or type coordinates').fill('41.395, -81.630'); await page.getByRole('button', { name: 'Look', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('USGS is not answering right now');
});
