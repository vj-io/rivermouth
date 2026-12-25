import { expect, test } from './base.ts';

test('the river is drawn once, then flows, and stops when it is out of sight', async ({ page }) => {
  await page.goto('/');
  const water = page.locator('figure canvas').filter({ visible: true });
  await expect(water).toHaveAttribute('data-flowing', 'yes');
  const picture = () => water.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const first = await picture();
  await expect.poll(picture).not.toBe(first);
  await page.locator('footer').scrollIntoViewIfNeeded();
  await expect(water).not.toHaveAttribute('data-flowing', 'yes');
});
test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('the river is all there, and still', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('figure svg text', { hasText: 'Lake Erie' }).filter({ visible: true })).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page.locator('figure canvas[data-flowing="yes"]')).toHaveCount(0);
  });
});
test('the soundings can be read out from the keyboard', async ({ page }) => {
  await page.goto('/');
  const range = page.getByRole('slider', { name: 'Follow the water downstream' }).filter({ visible: true });
  await range.focus();
  await page.keyboard.press('Home');
  await expect(range).toHaveAttribute('aria-valuetext', /FNU at Antwerp/);
  await page.keyboard.press('End');
  await expect(range).toHaveAttribute('aria-valuetext', /FNU at Waterville/);
});
test('a chart on a river page answers the arrow keys', async ({ page }) => {
  await page.goto('/rivers/maumee');
  const chart = page.getByRole('slider', { name: 'Turbidity at Waterville over the last 7 days' });
  await expect(chart).toHaveAttribute('aria-valuetext', /^331 FNU/);
  await chart.focus();
  await page.keyboard.press('Home');
  await expect(chart).not.toHaveAttribute('aria-valuetext', /^331 FNU/);
});
test('the map draws our own layers under the content security policy', async ({ page, complaints }) => {
  await page.goto('/rivers/cuyahoga');
  await page.locator('[data-map]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-map="ready"]')).toBeVisible({ timeout: 20_000 });
  expect(complaints).toEqual([]);
});
test('when the background map fails the river and its gauges are still drawn', async ({ page }) => {
  await page.route('**/styles/positron', (route) => route.abort());
  await page.goto('/rivers/cuyahoga');
  await page.locator('[data-map]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-map="ready"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('The background map is unavailable right now')).toBeVisible();
});
test('without WebGL the map says so and the list remains', async ({ page }) => {
  await page.addInitScript(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: never[]) { return /webgl/.test(kind) ? null : (real as (...a: unknown[]) => never).call(this, kind, ...rest); } as never; });
  await page.goto('/rivers/cuyahoga');
  await expect(page.getByText('The map cannot start in this browser.')).toBeVisible();
  await expect(page.getByText('40 permitted dischargers upstream')).toBeVisible();
});
test('the week makes no sound until asked, then plays and stops', async ({ page, complaints }) => {
  await page.addInitScript(() => { const Real = AudioContext; let n = 0; Object.assign(window, { AudioContext: class extends Real { constructor() { super(); n++; } }, sounds: () => n }); });
  const sounds = () => page.evaluate(() => (window as never as { sounds: () => number }).sounds());
  await page.goto('/rivers/maumee');
  const button = page.getByRole('button', { name: 'Listen to the week' });
  await expect(button).toBeVisible();
  expect(await sounds()).toBe(0);
  await button.click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  expect(await sounds()).toBe(1);
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(button).toBeVisible();
  expect(complaints).toEqual([]);
});
