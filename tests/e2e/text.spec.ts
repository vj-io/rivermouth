import { ANSWERED, STATE, expect, test } from './base.ts';
import { HOSTILE } from './seed.ts';

/** Every link on the page, and every element that markup in a letter could have made. */
const made = () => ({
  words: document.body.textContent!,
  links: [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? ''),
  elements: document.querySelectorAll('[onerror], main img, main script, main iframe').length,
});
test.describe('signed in', () => {
  test.use({ storageState: STATE });
  for (const [path, own] of [['/cases/MAU-2026-0001', 'https://waterdata.usgs.gov/'], [ANSWERED, '/cases/CUY-2026-0001'], ['/guardian', '/cases/MAU-2026-0002']] as const) {
    test(`${path} shows markup and addresses from a case as text`, async ({ page, complaints }) => {
      await page.goto(path);
      const found = await page.evaluate(made);
      for (const h of HOSTILE) expect(found.words, 'the words did arrive').toContain(h);
      // A source we do not know is not hidden: its address is there to read, and not to click.
      if (path === '/cases/MAU-2026-0001') expect(found.words).toContain('https://usgs.gov.evil.example/');
      expect(found.links.filter((h) => h.startsWith(own)).length, 'and the page does have links').toBeGreaterThan(0);
      expect(found.links.filter((h) => /evil|javascript/i.test(h))).toEqual([]);
      expect(found.elements).toBe(0);
      expect(complaints).toEqual([]);
    });
  }
});
