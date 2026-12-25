import type { Page } from '@playwright/test';
import { expect, test } from './base.ts';

const PHONE = { width: 390, height: 844 }, DESKTOP = { width: 1440, height: 900 };
test.use({ viewport: PHONE });

/** What someone sees at this scroll position: a way to write that is wholly on screen and not under anything, or the form itself. */
const reach = (page: Page) => page.evaluate(() => {
  const inView = (r: DOMRect) => r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
  const link = [...document.querySelectorAll<HTMLAnchorElement>('main a[href="#write"]')].find((a) => {
    const r = a.getBoundingClientRect();
    return inView(r) && a.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  const form = document.querySelector('#write')!.getBoundingClientRect();
  return { link: link?.textContent ?? null, form: form.top < innerHeight && form.bottom > 0, below: form.bottom <= 0 };
});
for (const [path, name] of [['/', 'Write to the river'], ['/rivers/maumee', 'Write to the river'], ['/rivers/cuyahoga', 'Write to the river'], ['/rivers/lake-erie', 'Write to the lake']] as const) {
  test(`on a phone, writing is in reach all the way down ${path}`, async ({ page }) => {
    await page.goto(path);
    const end = await page.evaluate(() => document.querySelector('footer')!.getBoundingClientRect().top - innerHeight);
    let looked = 0;
    for (let y = 0; y < end; y += 300) {
      await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);
      const at = await reach(page);
      // On the front page the first screen has a button and the second one the form.
      if (path === '/' && !at.below) expect(at.link !== null || at.form || y < 900, `${path} at ${y}`).toBe(true);
      else expect(at.link ?? (at.form ? 'the form' : 'nothing'), `${path} at ${y}`).toMatch(at.form ? /.+/ : name);
      looked++;
    }
    expect(looked).toBeGreaterThan(5);
    // The tap lands on the first thing to fill in.
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.getByRole('link', { name }).first().click();
    const box = page.getByLabel('What did you see, or what do you want to know?');
    await expect(box).toBeInViewport({ ratio: 0.9 });
  });
}
test('on a phone the menu and the notices leave the first screen to the river', async ({ page }) => {
  await page.goto('/rivers/maumee');
  await expect(page.getByLabel('Notices')).toContainText('Local mailbox:');
  expect((await page.getByRole('heading', { level: 1 }).boundingBox())!.y).toBeLessThan(180);
  // Every page of the site is still one tap away.
  await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link')).toHaveCount(7);
  for (const link of await page.getByRole('navigation', { name: 'Site' }).getByRole('link').all()) await expect(link).toBeInViewport({ ratio: 1 });
});
test('on a phone the river page is short: the lookout upstream opens when asked, and on a wide screen it is open', async ({ page }) => {
  await page.goto('/rivers/maumee');
  // It was 11,741 px with these readings, and the way to the form was at its two ends only.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(7600);
  const upstream = page.getByRole('slider', { name: 'Turbidity at Antwerp over the last 7 days' }), open = page.getByText('The 5 readings at Antwerp');
  await expect(page.getByRole('slider', { name: 'Turbidity at Waterville over the last 7 days' })).toBeVisible();
  await expect(upstream).toBeHidden();
  await open.click();
  await expect(upstream).toBeVisible();
  await page.setViewportSize(DESKTOP);
  await page.reload();
  await expect(upstream).toBeVisible();
  await expect(open).toBeHidden();
});
test('only the newest three unusual readings are listed until more are asked for', async ({ page }) => {
  await page.goto('/rivers/maumee');
  const unusual = page.getByRole('region', { name: 'Unusual readings' }), rows = unusual.getByText(/unusually (high|low) at/);
  const all = await rows.count();
  expect(all).toBeGreaterThan(3);
  await expect(rows.filter({ visible: true })).toHaveCount(3);
  await unusual.getByText(`${all - 3} earlier`).click();
  await expect(rows.filter({ visible: true })).toHaveCount(all);
});
