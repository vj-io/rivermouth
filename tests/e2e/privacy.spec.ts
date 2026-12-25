import { CANARY } from './seed.ts';
import { ANSWERED, PUBLIC, STATE, expect, test } from './base.ts';

const secrets = Object.values(CANARY);
test('nothing private is in the source of any public page', async ({ request }) => {
  expect(secrets.length).toBeGreaterThanOrEqual(4);
  for (const path of PUBLIC) {
    const html = await (await request.get(path)).text();
    expect(html.length, path).toBeGreaterThan(5000);
    for (const s of secrets) expect(html.includes(s), `${path} holds "${s}"`).toBe(false);
    expect(html, `${path} shows a placeholder address`).not.toContain('.invalid');
  }
});
test('the letter page is kept out of search engines and referrers, and shows no address', async ({ request }) => {
  const html = await (await request.get(ANSWERED)).text();
  expect(html).toContain('This is a test letter.');
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  expect(html).toMatch(/<meta name="referrer" content="no-referrer"/);
  for (const s of secrets) expect(html.includes(s), s).toBe(false);
});
test.describe('signed in', () => {
  test.use({ storageState: STATE });
  test('the desk does hold the unsent draft, so the check above could have failed', async ({ page }) => {
    await page.goto('/guardian');
    await expect(page.getByText(CANARY.draft)).toBeVisible();
  });
});
