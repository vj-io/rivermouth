import { STATE, expect, test } from './base.ts';
test.use({ storageState: STATE });

test('a draft is approved by the hash of the words on screen, and a refusal is shown as given', async ({ page }) => {
  const asked: [string, string, unknown][] = []; let status = 200;
  await page.route('**/api/guardian/outbound/**', (r) => {
    asked.push([r.request().method(), new URL(r.request().url()).pathname.replace(/[0-9a-f-]{36}/, 'ID'), r.request().postDataJSON()]);
    return r.fulfill({ status, json: status === 200 ? { ok: true, contentHash: 'x' } : { error: 'changed', message: 'The words changed since you opened this page. Read it again.' } });
  });
  await page.goto('/guardian');
  const draft = page.getByRole('article');
  await expect(draft.getByText('regulator-sandbox@inbox.invalid')).toBeVisible();
  await expect(draft.getByText('Sandbox, not a real agency')).toBeVisible();
  await draft.getByRole('button', { name: 'Change it' }).click();
  await draft.getByLabel('Subject').fill('A clearer subject');
  await draft.getByRole('button', { name: 'Save the changes' }).click();
  await expect(draft.getByText('Saved. Read it once more, then approve.')).toBeVisible();
  status = 409;
  await draft.getByRole('button', { name: 'Approve and send to the sandbox' }).click();
  await expect(draft.getByText('The words changed since you opened this page. Read it again.')).toBeVisible();
  await draft.getByRole('button', { name: 'Throw it away' }).click();
  await draft.getByLabel('Why not send it?').fill('Test reason');
  await draft.getByRole('button', { name: 'Throw it away' }).click();
  await expect.poll(() => asked.length).toBe(3);
  expect(asked.map(([m, p]) => `${m} ${p}`)).toEqual(['PATCH /api/guardian/outbound/ID', 'POST /api/guardian/outbound/ID/approve', 'POST /api/guardian/outbound/ID/discard']);
  expect(asked[0][2]).toMatchObject({ subject: 'A clearer subject' });
  expect((asked[1][2] as { contentHash: string }).contentHash).toMatch(/^[0-9a-f]{64}$/);
  expect(asked[2][2]).toEqual({ reason: 'Test reason' });
});
test('stopping all mail is said on every page until it is started again', async ({ page }) => {
  await page.goto('/guardian');
  await page.getByRole('button', { name: 'Stop all mail' }).click();
  await expect(page.getByText('All outgoing mail is stopped.', { exact: true }).first()).toBeVisible();
  await page.goto('/about');
  await expect(page.getByLabel('Notices')).toContainText('Outgoing mail is paused.');
  await page.goto('/guardian');
  await page.getByRole('button', { name: 'Start mail again' }).click();
  await expect(page.getByRole('button', { name: 'Stop all mail' })).toBeVisible();
  await page.goto('/about');
  await expect(page.getByLabel('Notices')).not.toContainText('Outgoing mail is paused.');
});
