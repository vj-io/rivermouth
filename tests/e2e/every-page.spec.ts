import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { ANSWERED, PUBLIC, STATE, WORKING, expect, test } from './base.ts';

const overflow = (page: Page) => page.evaluate(() => {
  const wide = document.documentElement.clientWidth;
  // Anything past the right edge that no scrolling or clipping parent contains.
  const out = [...document.body.querySelectorAll('*')].filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= wide + 1 || el.closest('svg, .maplibregl-map, .sr-only')) return false;
    for (let p = el.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return false;
    return true;
  });
  return { by: document.documentElement.scrollWidth - wide, out: out.slice(0, 3).map((el) => el.outerHTML.slice(0, 120)) };
});

async function sound(page: Page, path: string, complaints: string[]) {
  const answer = await page.goto(path);
  expect(answer!.status()).toBe(200);
  await expect(page.locator('h1')).toHaveCount(1);
  for (const width of [320, 360, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await overflow(page), `${path} at ${width}`).toEqual({ by: 0, out: [] });
  }
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // The opening drawing fades its labels in; contrast is judged once they have arrived.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
    // axe brings its own copy of playwright-core, whose Page type differs in name only.
    const found = await new AxeBuilder({ page: page as never }).analyze();
    expect(found.passes.length, 'axe looked at the page').toBeGreaterThan(15);
    expect(found.violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), `${path} at ${width}`).toEqual([]);
  }
  expect(complaints).toEqual([]);
}
for (const path of [...PUBLIC, ANSWERED]) test(`${path} is sound at every width`, async ({ page, complaints }) => sound(page, path, complaints));

test('a letter still being worked on is sound', async ({ page, complaints }) => {
  await page.route('**/api/letters/*', (r) => r.fulfill({ json: { to: { slug: 'cuyahoga', name: 'Cuyahoga River' }, subject: 'Test', body: 'Test', receivedAt: new Date().toISOString(), status: 'received', engine: 'rules', progress: [], reply: null, caseId: null } }));
  await sound(page, WORKING, complaints);
});
test.describe('signed in', () => {
  test.use({ storageState: STATE });
  test('the desk is sound at every width', async ({ page, complaints }) => {
    await sound(page, '/guardian', complaints);
    await expect(page.getByRole('heading', { name: 'Letters to approve' })).toBeVisible();
  });
});

test('an unknown address answers 404 and says what to do', async ({ page }) => {
  for (const [path, title] of [['/nope', 'Uncharted.'], ['/cases/MAU-1999-0001', 'Uncharted.'], ['/rivers/nile', 'Uncharted.'], ['/letters/not-a-token', 'There is no letter at this address.']] as const) {
    expect((await page.goto(path))!.status(), path).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  }
});

test('everything can be reached with Tab, and focus shows', async ({ page }) => {
  test.slow();
  for (const path of ['/', '/rivers/cuyahoga', '/rivers/maumee', '/cases/CUY-2026-0001', '/your-river']) {
    await page.goto(path);
    await expect(page.getByRole('button', { name: /Send the letter|Check this ledger|Use where I am/ })).toBeEnabled();
    if (path.startsWith('/rivers/') || path === '/your-river') await expect(page.locator('canvas.maplibregl-canvas')).toBeAttached();
    // One stop per radio group, and nothing inside a closed <details>.
    const want = await page.evaluate(() => {
      const groups = new Set<string>();
      return [...document.querySelectorAll<HTMLElement>('main a[href], main button:not([disabled]), main input, main select, main textarea, main summary, main [tabindex="0"]')].filter((el) => {
        if (!el.checkVisibility({ visibilityProperty: true })) return false;
        if (el instanceof HTMLInputElement && el.type === 'radio') { if (groups.has(el.name)) return false; groups.add(el.name); }
        return true;
      }).length;
    });
    await page.locator('#main').focus();
    let reached = 0;
    for (; reached < want + 10; reached++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const box = el.matches('input[type=radio]') ? el.closest('label')! : el;
        const s = getComputedStyle(box);
        return { inside: !!el.closest('main'), shown: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, what: el.outerHTML.slice(0, 90) };
      });
      if (!at.inside) break;
      expect(at.shown, `${path}: focus shows on ${at.what}`).toBe(true);
    }
    expect(reached, `${path}: stops reached`).toBe(want);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the pages still say what they have to say', async ({ page }) => {
    for (const [path, words] of [
      ['/', ['This river has an inbox.', 'Maumee River', 'How a letter travels', 'FNU at Waterville']],
      ['/rivers/cuyahoga', ['Independence', '918', '4 sensors here have gone dark', '40 permitted dischargers upstream']],
      ['/cases/CUY-2026-0001', ['5 days without an answer.', 'What nobody knows yet', 'seal ']],
      ['/network', ['Rivers write to each other.', 'Turbidity reached 619 FNU']],
      [ANSWERED, ['The river wrote back.', '918 cubic feet per second']],
      ['/about', ['Eight rules it keeps']],
    ] as const) {
      await page.goto(path);
      for (const w of words) await expect(page.getByText(w).filter({ visible: true }).first(), `${path}: ${w}`).toBeVisible();
    }
  });
});

test('every address in a page is marked for the proxy in front of the live site to leave alone', async ({ request }) => {
  for (const path of ['/', '/rivers/maumee', '/rivers/lake-erie', '/network', '/about', '/guardian']) {
    const html = (await (await request.get(path)).text()).replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
    const marked = /<!--email_off-->[^@]+@[^@]+@[^@]+<!--\/email_off-->/g;
    expect(html.match(marked) ?? [], path).toHaveLength(path === '/' || path.startsWith('/rivers') ? 1 : 0);
    expect(html.replace(marked, ''), path).not.toMatch(/[\w.-]+@[\w-]+\.\w/);
  }
});

test('the address on the form is the one of the water that is chosen, and can be written to', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'maumee@inbox.example' })).toHaveAttribute('href', 'mailto:maumee@inbox.example');
  await page.getByLabel('To', { exact: true }).selectOption({ label: 'Lake Erie' });
  await expect(page.getByRole('link', { name: 'lake-erie@inbox.example' })).toHaveAttribute('href', 'mailto:lake-erie@inbox.example');
  await expect(page.getByRole('link', { name: 'maumee@inbox.example' })).toHaveCount(0);
});

test('only the scripts of this very response may run', async ({ page }) => {
  const policies = [];
  for (const path of ['/', '/', '/nope']) policies.push(/script-src ([^;]+)/.exec((await page.goto(path))!.headers()['content-security-policy'])![1]);
  for (const p of policies) { expect(p).toContain("'nonce-"); expect(p).not.toContain('unsafe'); }
  expect(new Set(policies).size, 'the mark is new each time').toBe(3);
  await page.goto('/');
  const ran = await page.evaluate(async () => {
    const s = document.createElement('div');
    s.innerHTML = '<img src="data:," onerror="window.canary = 1">';
    document.body.append(s);
    await new Promise((r) => setTimeout(r, 300));
    return 'canary' in window;
  });
  expect(ran, 'a script written into the page as markup').toBe(false);
});
