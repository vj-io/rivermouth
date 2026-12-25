import type { Page } from '@playwright/test';
import { STATE, expect, test } from './base.ts';
import { CANARY } from './seed.ts';
test.use({ storageState: STATE });

const draftFor = (page: Page, id: string) => page.getByRole('article', { name: new RegExp(`^Complaint: \\[Rivermouth ${id}\\]`) });
test('the writer’s letter stands beside the draft, marked as private, and approving says that it publishes', async ({ page }) => {
  await page.goto('/guardian');
  const draft = draftFor(page, 'MAU-2026-0002'), letter = draft.getByRole('region', { name: 'What the person wrote' });
  await expect(letter).toContainText(CANARY.words);
  await expect(letter).toContainText(CANARY.place);
  await expect(letter).toContainText('Private. Only guardians see this letter.');
  await expect(draft.getByText('regulator-sandbox@inbox.invalid')).toBeVisible();
  await expect(draft.getByText('Sandbox, not a real agency')).toBeVisible();
  const approve = draft.getByRole('button', { name: 'Approve and send to the sandbox' }), says = draft.getByText('Approving publishes this text on the case’s public ledger.');
  // On a wide screen both letters, the warning and the button are on screen together.
  await page.setViewportSize({ width: 1440, height: 1080 });
  await draft.evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
  const words = draft.getByText(CANARY.draft), [a, b] = [(await words.boundingBox())!, (await letter.boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  for (const seen of [words, letter.getByText(CANARY.words), says, approve]) await expect(seen).toBeInViewport({ ratio: 0.9 });
  // On a phone they follow each other: the draft, the letter behind it, then the decision.
  await page.setViewportSize({ width: 390, height: 844 });
  const tops = await Promise.all([words, letter, says, approve].map(async (l) => (await l.boundingBox())!.y));
  expect(tops).toEqual([...tops].sort((x, y) => x - y));
});
test('a draft is changed, refused when it is out of date, and thrown away, through the real routes', async ({ page, context, request }) => {
  await page.goto('/guardian');
  const draft = draftFor(page, 'CUY-2026-0002'), old = await context.newPage();
  // A second window, opened before the change: it still shows the old words.
  await old.goto('/guardian');
  await draft.getByRole('button', { name: 'Change it' }).click();
  await draft.getByLabel('Subject').fill('[Rivermouth CUY-2026-0002] A clearer subject');
  await draft.getByRole('textbox', { name: 'Letter' }).fill('A test letter that says it better.\n\nWith a second paragraph.');
  await draft.getByRole('button', { name: 'Save the changes' }).click();
  await expect(draft.getByRole('textbox')).toHaveCount(0);
  await expect(draft.getByText('A test letter that says it better.')).toBeVisible();
  await expect(draft.getByText('A clearer subject')).toBeVisible();
  await expect(draft.getByText('This is a test draft to change and throw away.')).toHaveCount(0);
  // The new words are on the desk, and the answer to the guardian did not vanish with the old ones.
  await expect(draft.getByText('Saved. Read it once more, then approve.')).toBeVisible();

  // The old window approves the words it shows, which are no longer the words.
  const stale = draftFor(old, 'CUY-2026-0002');
  await expect(stale.getByText('This is a test draft to change and throw away.')).toBeVisible();
  await stale.getByRole('button', { name: 'Approve and send to the sandbox' }).click();
  await expect(stale.getByText('the message changed since it was shown; read it again')).toBeVisible();
  await expect(stale.getByText('A test letter that says it better.')).toBeVisible();
  await old.close();

  const ledger = async () => (await (await request.get('/api/cases/CUY-2026-0002/ledger')).json()) as { entries: { payload: { kind: string; summary: string } | null }[]; count: number };
  expect((await ledger()).entries.map((e) => e.payload?.kind)).toEqual(['opened', 'draft_created', 'edited']);

  await draft.getByRole('button', { name: 'Throw it away' }).click();
  await draft.getByLabel('Why not send it?').fill('canary reason of the guardian 7f3a');
  await draft.getByRole('button', { name: 'Throw it away' }).click();
  await expect(draft).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Letters to approve' })).toBeVisible();
  await expect(draft).toHaveCount(0);

  // In public: that it happened, and neither the words nor the reason. The ledger still holds.
  expect((await ledger()).entries.map((e) => e.payload?.kind)).toEqual(['opened', 'draft_created', 'edited', 'discarded']);
  await page.goto('/cases/CUY-2026-0002');
  await expect(page.locator('.ledger').getByText('A guardian decided not to send the complaint.')).toBeVisible();
  const html = await page.content();
  for (const s of ['canary reason', 'says it better', 'change and throw away']) expect(html).not.toContain(s);
  await page.getByRole('button', { name: 'Check this ledger' }).click();
  await expect(page.getByRole('status')).toContainText('All 4 entries hold.');
});
test('a changed draft can be approved at once, by the hash of its new words', async ({ page, request }) => {
  await page.goto('/guardian');
  const draft = draftFor(page, 'ERI-2026-0001');
  // However long the writer's letter is, it scrolls in its own frame and the button stays in view.
  await page.setViewportSize({ width: 1440, height: 900 });
  await draft.evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await expect(draft.getByRole('region', { name: 'What the person wrote' })).toContainText('goes on and on');
  await expect(draft.getByRole('button', { name: 'Approve and send to the sandbox' })).toBeInViewport({ ratio: 1 });
  // A slow line: saved on the server a while before the new words are back on the desk.
  await page.route('**/guardian?_rsc=*', async (r) => { await new Promise((done) => setTimeout(done, 1000)); await r.fallback(); });
  await draft.getByRole('button', { name: 'Change it' }).click();
  await draft.getByRole('textbox', { name: 'Letter' }).fill('A test letter to approve.');
  await draft.getByRole('button', { name: 'Save the changes' }).click();
  // The form closes on the new words, never on the old ones with "Saved" beside them.
  await expect(draft.getByRole('textbox')).toHaveCount(0);
  expect(await draft.getByText('This is a test draft to change and approve.').count()).toBe(0);
  expect(await draft.getByText('A test letter to approve.').count()).toBe(1);
  await draft.getByRole('button', { name: 'Approve and send to the sandbox' }).click();
  await expect(draft.getByText('Approved and on its way.')).toBeVisible();
  // Nothing sends mail in this run, so the letter stays here with the name on it, and cannot be approved again.
  await expect(draft.getByText('Approved by Test Guardian. It goes out on the next pass.')).toBeVisible();
  await expect(draft.getByRole('button', { name: 'Approve and send to the sandbox' })).toHaveCount(0);
  const { entries } = (await (await request.get('/api/cases/ERI-2026-0001/ledger')).json()) as { entries: { payload: { kind: string; summary: string } }[] };
  expect(entries.map((e) => e.payload.kind)).toEqual(['opened', 'draft_created', 'edited', 'approved']);
  expect(entries.at(-1)!.payload.summary).toContain('Test Guardian');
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
