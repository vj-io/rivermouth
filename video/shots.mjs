// What is filmed for lines 4 to 11, in order: each shot goes on from the one before. See record.mjs for the form.
// The letter is invented, and so is its writer. The place is a public park on the Maumee.
const LETTER = 'Yesterday at about 4 pm I saw thick tan foam below a concrete pipe at Farnsworth Metropark. The water coming out of it looked grey. Who should I tell?';
const LONG = { timeout: 600_000 };

const text = (page, words) => page.getByText(words).first();
const heading = (page, name) => page.getByRole('heading', { name }).first();
const button = (page, name) => page.getByRole('button', { name }).first();
const section = (page, id) => page.locator(`section[aria-labelledby="${id}"]`);
/** The draft of the case the letter opened. */
const draft = (page, known) => page.getByRole('article').filter({ has: page.locator(`a[href="${known.case}"]`) }).first();
/** The case's own row on the desk. */
const row = (page, known) => section(page, 'cases').locator('li').filter({ has: page.locator(`a[href="${known.case}"]`) });
/** A place in a text, by its words. The letters are written anew each time, so nothing else says where the words are. */
const words = (target, phrase, more = 0) => target.evaluateHandle((el, [phrase, more]) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const i = n.data.indexOf(phrase);
    if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, Math.min(n.length, i + phrase.length + more)); return r; }
  }
  throw new Error(`not in the text: ${phrase}`);
}, [phrase, more]);
const api = async (page, path, data) => {
  const r = await page.request.post(new URL(`/api/guardian/${path}`, page.url()).href, { data, headers: { origin: new URL(page.url()).origin } });
  if (!r.ok()) throw new Error(`${path}: ${r.status()}`);
};
/** The pages of cases and rivers do not refresh by themselves. Only for waits that are cut. */
const reloadUntil = async (page, target) => {
  for (const end = Date.now() + LONG.timeout; Date.now() < end; await page.waitForTimeout(3000)) {
    await page.reload();
    if (await target.count()) return;
  }
  throw new Error('it never came');
};

export default [
  { name: 'letter', path: '/rivers/maumee', guardian: true,
    // Real time and live readings, whatever an earlier run left behind.
    before: async (page) => { await api(page, 'clock', { days: 0 }); await api(page, 'replay', { action: 'clear' }); await page.reload(); },
    needs: (page) => [heading(page, 'Maumee River'), page.locator('#write textarea'), button(page, 'Send the letter')],
    steps: [
      { event: 'river', still: 'river', until: (page) => heading(page, 'Maumee River').waitFor() },
      { event: 'form', do: (page, hands) => hands.click(page.getByRole('link', { name: 'Write to the river' }).first()), until: (page) => page.locator('#write textarea').waitFor() },
      { event: 'ready', do: (page, hands) => hands.show(heading(page, 'Write to the river'), 50, 0.7) },
      { event: 'typed', do: (page, hands) => hands.type(page.locator('#write textarea'), LETTER),
        until: (page) => page.waitForFunction((w) => document.querySelector('#write textarea').value === w, LETTER) },
      { event: 'button', do: (page, hands) => hands.show(button(page, 'Send the letter'), 400, 0.8) },
      { event: 'sent', cut: true, do: (page, hands) => hands.click(button(page, 'Send the letter')), until: (page) => heading(page, 'The river is reading your letter.').waitFor(),
        then: async (page, known) => { known.letter = new URL(page.url()).pathname; } },
      { event: 'steps', do: async (page, hands) => { await hands.rest(); await hands.show(heading(page, 'What the agent did'), 40); } },
      { event: 'rain', cut: true, until: (page) => text(page, 'Looked at the rain record').waitFor(LONG) },
      { event: 'permits', cut: true, do: (page, hands) => hands.show(heading(page, 'What the agent did'), 40, 0.5), until: (page) => text(page, 'Read the public list of permits').waitFor(LONG),
        look: async (page) => { // from the gauge to the last words about the permits, and the time under them
          const list = page.locator('section[aria-labelledby="steps"]');
          return Promise.all([list.locator('li', { hasText: 'Checked the gauge' }).locator('span').first(), words(list, 'says nothing about this letter'), words(list.locator('li', { hasText: 'Read the public list' }), ' UTC')]);
        } },
      { event: 'answered', cut: true, until: (page) => heading(page, 'The river wrote back.').waitFor(LONG),
        then: async (page, known) => { known.case = await page.getByRole('link', { name: /^Follow/ }).getAttribute('href'); } },
      { event: 'top', do: (page, hands) => hands.show(heading(page, 'The river wrote back.'), 40) },
      { event: 'reading', still: 'answer', wide: 1575, from: (page) => section(page, 'reply'), do: (page, hands) => hands.show(section(page, 'reply'), 20, 1.6) },
      { event: 'read', do: (page, hands) => hands.show(section(page, 'reply'), -230, 3) },
    ] },

  { name: 'approve', path: '/guardian', guardian: true,
    needs: (page) => [heading(page, 'Letters to approve'), text(page, 'The address above comes from the register of rivers'), button(page, 'Approve and send to the sandbox')],
    steps: [
      { event: 'desk', until: (page) => heading(page, /to read/).waitFor() },
      { event: 'draft', do: (page, hands, known) => hands.show(draft(page, known), 24) },
      { event: 'context', do: async (page, hands, known) => hands.show(await words(draft(page, known), 'Context from the public record'), 150, 1.6) },
      { event: 'register', still: 'desk', do: (page, hands, known) => hands.show(draft(page, known).getByRole('heading', { name: 'Complaint' }), 40, 1.2) },
      { event: 'pressing', do: (page, hands, known) => hands.point(draft(page, known).getByRole('button', { name: 'Approve and send to the sandbox' })) },
      { event: 'approved', do: (page, hands, known) => hands.click(draft(page, known).getByRole('button', { name: 'Approve and send to the sandbox' })), until: (page, known) => draft(page, known).getByRole('button', { name: 'Approve and send to the sandbox' }).waitFor({ state: 'detached' }) },
      { event: 'case', cut: true, until: async (page, known) => { await page.waitForTimeout(500); await page.goto(new URL(known.case, page.url()).href); await reloadUntil(page, page.getByRole('heading', { name: /^Sent today/ })); } },
      { event: 'sandbox', do: (page, hands) => hands.show(heading(page, /^Sent today/), 50, 0.7) },
    ] },

  { name: 'silence', path: '/guardian', guardian: true,
    before: async (page) => { await api(page, 'clock', { days: 0 }); await page.reload(); },
    needs: (page) => [page.getByLabel('Send reminders on this case without asking me each time'), button(page, '3 days ahead')],
    steps: [
      { event: 'row', do: (page, hands, known) => hands.show(row(page, known), 150, 1.2) },
      { event: 'allowed', do: (page, hands, known) => hands.click(row(page, known).getByRole('checkbox')), until: (page, known) => row(page, known).locator('input:checked:enabled').waitFor() },
      { event: 'clock', do: (page, hands) => hands.show(heading(page, 'For the demonstration'), 40), look: (page) => [heading(page, 'For the demonstration'), button(page, '30 days ahead')] },
      { event: 'moved', do: (page, hands) => hands.click(button(page, '3 days ahead')), until: (page) => text(page, '3 days ahead of the real date.').waitFor() },
      { event: 'asked', cut: true, do: (page, hands, known) => page.goto(new URL(known.case, page.url()).href), until: (page) => page.waitForURL('**/cases/**').then(() => reloadUntil(page, page.getByText('1 time', { exact: true }))) },
      { event: 'answered', cut: true, until: (page) => reloadUntil(page, page.getByRole('heading', { name: /^Answered/ })) },
      { event: 'entry', do: (page, hands) => hands.show(page.locator('.ledger > li').last(), 250, 1.6) },
      { event: 'desk', cut: true, do: (page) => page.goto(new URL('/guardian', page.url()).href), until: (page) => page.waitForURL('**/guardian') },
      { event: 'answer', do: (page, hands, known) => hands.show(row(page, known), 110, 1.2) },
      { event: 'finish', do: (page, hands, known) => hands.click(row(page, known).getByText('Finish this case, or add a note')), until: (page, known) => row(page, known).getByRole('button', { name: 'Mark as resolved' }).waitFor() },
      { event: 'rest', do: (page, hands) => hands.rest() },
    ] },

  { name: 'ledger', path: (known) => known.case,
    needs: (page) => [button(page, 'Check this ledger'), button(page, 'Check the changed copy')],
    steps: [
      { event: 'ledger', do: (page, hands) => hands.show(heading(page, 'The ledger'), 30) },
      { event: 'held', still: 'ledger', wide: 1600, from: (page) => heading(page, 'The ledger'), do: (page, hands) => hands.click(button(page, 'Check this ledger')), until: (page) => text(page, /^All \d+ entries hold/).waitFor() },
      { event: 'form', do: async (page, hands) => { await hands.rest(); await hands.show(section(page, 'tamper'), 30, 1.4); } },
      { event: 'changed', do: async (page, hands) => {
        const box = page.getByLabel('Its words, in your copy');
        await hands.point(box);
        await box.evaluate((el) => { el.focus(); el.setSelectionRange(0, el.value.indexOf(' ')); }); // its first word
        await hands.hold(0.3);
        for (const c of 'Leaves') { await page.keyboard.type(c); await hands.hold(0.06); }
      } },
      { event: 'broke', do: (page, hands) => hands.click(button(page, 'Check the changed copy')), until: (page) => section(page, 'tamper').getByText(/does not hold/).waitFor() },
      { event: 'chain', do: async (page, hands) => { await hands.rest(); await hands.show(button(page, 'Check this ledger'), 20, 1.2); } },
    ] },

  { name: 'storm', path: '/rivers/cuyahoga', guardian: true,
    before: async (page) => { await api(page, 'clock', { days: 0 }); await api(page, 'replay', { action: 'load', id: 'cuyahoga-2025-07-25' }); await page.reload(); },
    needs: (page) => [text(page, 'Replay of archived USGS data'), heading(page, 'Turbidity'), heading(page, 'Flow')],
    steps: [
      { event: 'band', until: (page) => text(page, 'Replay of archived USGS data').waitFor() },
      { event: 'before', do: (page, hands) => hands.show(heading(page, 'Turbidity'), 80, 1.2) },
      { event: 'brown', cut: true, until: (page) => reloadUntil(page, page.getByText('282 at its highest')) }, // the top of that storm
      { event: 'label', do: (page, hands) => hands.show(heading(page, 'Unusual readings'), 60, 1.4) },
    ] },

  { name: 'warning', path: '/rivers/maumee', guardian: true,
    before: async (page) => { await api(page, 'clock', { days: 0 }); await api(page, 'replay', { action: 'load', id: 'maumee-2026-11-18' }); await reloadUntil(page, page.locator('h1 ~ p').getByText('Unexplained')); },
    needs: (page) => [text(page, 'Replay of archived USGS data'), section(page, 'unusual').getByText('Unexplained')],
    steps: [
      { event: 'event', do: (page, hands) => hands.show(heading(page, 'Unusual readings'), 24, 1.2) },
      { event: 'network', still: 'network', wide: 1476, cut: true, do: (page) => page.goto(new URL('/network', page.url()).href), until: (page) => page.waitForURL('**/network').then(() => reloadUntil(page, section(page, 'letters').getByText('Delivered, sender checked.'))) },
      { event: 'map', do: (page, hands) => hands.show(heading(page, 'Rivers write to each other.'), 30, 0.9) },
      { event: 'warned', do: (page, hands) => hands.show(heading(page, 'What they have written'), 100, 1.6) },
    ] },

  { name: 'yours', path: '/your-river', guardian: true,
    before: async (page) => { await api(page, 'replay', { action: 'clear' }); await page.reload();
      // The map draws itself some time after the page: an empty one makes a very small picture.
      while ((await page.locator('canvas').screenshot({ scale: 'css' })).length < 60_000) await page.waitForTimeout(500);
    },
    needs: (page) => [heading(page, 'Could your river have a voice?'), page.getByLabel('Or type coordinates'), page.locator('canvas')],
    steps: [
      { event: 'page', until: (page) => heading(page, 'Could your river have a voice?').waitFor() },
      { event: 'map', do: (page, hands) => hands.show(text(page, 'Or type coordinates'), 24) },
      // Saint Louis, on the Mississippi.
      { event: 'typed', do: (page, hands) => hands.type(page.getByLabel('Or type coordinates'), '38.629, -90.180') },
      { event: 'found', cut: true, do: (page, hands) => hands.click(button(page, 'Look')), until: (page) => heading(page, 'The nearest working gauges').waitFor() },
      { event: 'gauge', do: async (page, hands) => { await hands.rest(); await hands.show(heading(page, 'The nearest working gauges'), 60, 1.2); } },
    ] },
];
