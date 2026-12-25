import { expect, test } from './base.ts';

test('the ledger checks out in the browser, and a changed copy does not', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  const entries = page.locator('.ledger > li');
  await expect(entries).toHaveCount(9);
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('All 9 entries hold, 1 of them private');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(9);

  await page.getByRole('combobox', { name: 'Entry' }).selectOption('6');
  await page.getByLabel('Its words, in your copy').fill('Nobody approved the complaint.');
  await page.getByRole('button', { name: 'Check the changed copy' }).click();
  await expect(page.getByRole('status')).toContainText('Entry 6 does not hold: its text was changed after it was written.');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(5);
  await expect(page.locator('.ledger > li[data-seal="bad"]')).toHaveCount(1);
});
test('a ledger that differs from the page is not called good', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  await page.route('**/api/cases/*/ledger', (r) => r.fulfill({ json: { caseId: 'CUY-2026-0001', entries: [] } }));
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('has grown since the page was loaded');
  await expect(page.locator('.ledger > li[data-seal="ok"]')).toHaveCount(0);
});
test('a ledger that cannot be fetched is not called good', async ({ page }) => {
  await page.goto('/cases/CUY-2026-0001');
  await page.route('**/api/cases/*/ledger', (r) => r.fulfill({ status: 500, body: '' }));
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('nothing was checked');
});
