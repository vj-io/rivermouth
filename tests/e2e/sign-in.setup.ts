import { STATE, expect, test } from './base.ts';
// Once for the whole run: the desk allows five tries in fifteen minutes.
test('the desk opens with the passcode and not without it', async ({ page }) => {
  await page.goto('/guardian');
  await page.getByLabel('Passcode').fill('not the passcode at all');
  await page.getByRole('button', { name: 'Open the desk' }).click();
  await expect(page.getByText('That passcode is not right.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Letters to approve' })).toHaveCount(0);
  await page.getByLabel('Passcode').fill('e2e-passcode-not-a-secret');
  await page.getByRole('button', { name: 'Open the desk' }).click();
  await expect(page.getByRole('heading', { name: 'Letters to approve' })).toBeVisible();
  await page.context().storageState({ path: STATE });
});
