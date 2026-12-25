import { expect, test } from './base.ts';

test('the ledger checks out in the browser, and a changed copy does not', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  const entries = page.locator('.ledger > li');
  await expect(entries).toHaveCount(9);
  await expect(page.getByText('9 entries, 1 of them sealed but not shown.')).toBeVisible();
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('All 9 entries hold. 1 of them is sealed but not shown');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(9);

  await page.getByRole('combobox', { name: 'Entry' }).selectOption('6');
  await page.getByLabel('Its words, in your copy').fill('Nobody approved the complaint.');
  await page.getByRole('button', { name: 'Check the changed copy' }).click();
  await expect(page.getByRole('status')).toContainText('Entry 6 does not hold: its text was changed after it was written.');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(5);
  await expect(page.locator('.ledger > li[data-seal="bad"]')).toHaveCount(1);
});
type Ledger = { caseId: string; entries: { hash: string; payload: { data: { letter?: { body: string } } } | null }[]; count: number; head: string };
for (const [what, change, says] of [
  ['with its last entry missing', (l) => ({ ...l, entries: l.entries.slice(0, -1) }), 'the ledger was published with 9 entries and this copy has 8'],
  ['with another newest seal', (l) => ({ ...l, head: 'f'.repeat(64) }), 'its seal is not the newest seal that was published'],
  ['with no entries at all', (l) => ({ ...l, entries: [] }), 'there are no entries to check'],
] as [string, (l: Ledger) => Ledger, string][]) {
  test(`a ledger ${what} is not called good`, async ({ page }) => {
    await page.goto('/cases/CUY-2026-0001');
    await page.route('**/api/cases/*/ledger', async (r) => { const real = await r.fetch(); await r.fulfill({ json: change(await real.json() as Ledger) }); });
    await page.getByRole('button', { name: 'Check this ledger' }).click();
    await expect(page.getByRole('status')).toContainText(says);
    await expect(page.getByRole('status')).not.toContainText('entries hold');
    await expect(page.locator('.ledger > li[data-seal="ok"]')).not.toHaveCount(9);
  });
}
test('a ledger that has grown since the page was loaded asks for a reload', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  await page.route('**/api/cases/*/ledger', async (r) => { const l = await (await r.fetch()).json() as Ledger; await r.fulfill({ json: { ...l, entries: [...l.entries, l.entries[0]], count: 10 } }); });
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('has grown since the page was loaded');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(0);
});
test('the pages say what the check does not prove, and promise no more than it does', async ({ page }) => {
  for (const path of ['/cases/CUY-2026-0001', '/about']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toContainText('could write the whole chain again');
    await expect(page.getByRole('main')).toContainText('and only for the ');
    await expect(page.getByRole('main')).toContainText('the seal printed in a letter that was sent');
    await expect(page.getByRole('main')).not.toContainText(/quietly rewritten|nothing can be changed|unnoticed|outside our hands/);
  }
});
test('a page whose letter is not the letter in the ledger is not called good', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  await page.route('**/api/cases/*/ledger', async (r) => { const l = await (await r.fetch()).json() as Ledger; l.entries.find((e) => e.payload?.data.letter)!.payload!.data.letter!.body += ' One more word.'; await r.fulfill({ json: l }); });
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('This page does not show what the ledger holds.');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(0);
});
test('a ledger that cannot be fetched is not called good', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  await page.route('**/api/cases/*/ledger', (r) => r.fulfill({ status: 500, body: '' }));
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('nothing was checked');
});
