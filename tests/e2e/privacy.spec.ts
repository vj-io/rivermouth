import { CANARY } from './seed.ts';
import { ANSWERED, PUBLIC, STATE, expect, test } from './base.ts';

const secrets = Object.values(CANARY);
test('nothing private is in the source of any public page', async ({ request }) => {
  expect(secrets.length).toBeGreaterThanOrEqual(6);
  for (const path of PUBLIC) {
    const html = await (await request.get(path)).text();
    expect(html.length, path).toBeGreaterThan(5000);
    for (const s of secrets) expect(html.includes(s), `${path} holds "${s}"`).toBe(false);
    expect(html, `${path} shows a placeholder address`).not.toContain('.invalid');
  }
});
test('a case reads well without the writer’s words, and says where they are', async ({ page }) => {
  for (const [path, title, rest] of [
    ['/cases/MAU-2026-0002', 'An oily film reported on the Maumee River', 'If a guardian approves a letter about this, that letter is published further down.'],
    ['/cases/CUY-2026-0001', 'Foam reported on the Cuyahoga River', 'The approved letter further down holds what the guardian chose to publish.'],
  ] as const) {
    await page.goto(path);
    const main = page.getByRole('main');
    await expect(main.getByText(title, { exact: true })).toHaveCount(1);
    await expect(main.getByText(`The words of the person who wrote stay private. ${rest}`)).toBeVisible();
    await expect(main.getByText(/^A member of the public wrote about/)).toHaveCount(1);
  }
  // The letter it points to is there, and holds the text that was approved.
  await page.getByRole('link', { name: 'approved letter further down' }).click();
  await page.locator('.ledger').getByText('Read the letter').first().click();
  await expect(page.locator('.ledger').getByText('A member of the public reported tan foam and grey water', { exact: false }).first()).toBeInViewport();
});
test('nothing private is in a published ledger', async ({ request }) => {
  for (const id of ['CUY-2026-0001', 'MAU-2026-0002', 'CUY-2026-0002', 'ERI-2026-0001']) {
    const text = await (await request.get(`/api/cases/${id}/ledger`)).text();
    expect(text).toContain('Drafted a complaint for the guardian to read.');
    for (const s of secrets) expect(text.includes(s), `${id} holds "${s}"`).toBe(false);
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
  test('the desk does hold the unsent draft and the writer’s words, so the check above could have failed', async ({ page }) => {
    await page.goto('/guardian');
    await expect(page.getByText(CANARY.draft)).toBeVisible();
    await expect(page.getByText(CANARY.words).first()).toBeVisible();
    await expect(page.getByText(CANARY.place).first()).toBeVisible();
    // Even here, never who wrote: the guardian has no use for it.
    expect(await page.content()).not.toContain(CANARY.address);
  });
});
