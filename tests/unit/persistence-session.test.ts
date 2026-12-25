import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const SECRET = process.env.SESSION_SECRET = 'a-secret-for-this-test-file-only-0';
const { closeDb } = await import('../../src/db/index.ts');
const { SESSION_SECONDS, clearCookie, issueCookie, validSession } = await import('../../src/lib/session.ts');

const T0 = Date.parse('2026-12-25T12:00:00Z');
const cookieOf = (setCookie: string) => setCookie.split(';')[0];

after(closeDb);

test('a cookie opens the desk for eight hours and not a second longer', async () => {
  const c = cookieOf(issueCookie(T0));
  assert.equal(SESSION_SECONDS, 8 * 3600);
  assert.equal(await validSession(c, T0 + 1000), true);
  assert.equal(await validSession(`theme=dark; ${c}; x=y`, T0 + (8 * 3600 - 1) * 1000), true);
  assert.equal(await validSession(c, T0 + 8 * 3600 * 1000), false);
});

test('a cookie that was changed, cut or signed with another secret is refused', async () => {
  const c = cookieOf(issueCookie(T0));
  const [name, value] = [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)];
  const [exp, mac] = value.split('.');
  const later = `${Number(exp) + 1000}`;
  for (const bad of [`${later}.${mac}`, `${exp}.${mac.slice(0, -1)}`, `${exp}.${'0'.repeat(mac.length)}`, exp, `${exp}.`, `.${mac}`, '', `NaN.${mac}`, `${exp}.${mac}.${mac}`]) {
    assert.equal(await validSession(`${name}=${bad}`, T0), false, JSON.stringify(bad));
  }
  assert.equal(await validSession(null, T0), false);
  process.env.SESSION_SECRET = 'another-secret-of-thirty-two-or-more';
  assert.equal(await validSession(c, T0), false);
  process.env.SESSION_SECRET = SECRET;
  assert.equal(await validSession(c, T0), true);
});

test('the cookie is httpOnly and strict, and secure when the site is on https', () => {
  process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
  assert.match(issueCookie(T0), /; HttpOnly/);
  assert.match(issueCookie(T0), /; SameSite=Strict/);
  assert.match(issueCookie(T0), /; Max-Age=28800/);
  assert.doesNotMatch(issueCookie(T0), /; Secure/);
  process.env.PUBLIC_BASE_URL = 'https://rivermouth.example';
  assert.match(issueCookie(T0), /; Secure/);
  assert.match(clearCookie(), /; Max-Age=0/);
});

test('without SESSION_SECRET a random one is made, and is the same for every caller in the process', async () => {
  delete process.env.SESSION_SECRET;
  const c = cookieOf(issueCookie(T0));
  assert.equal(await validSession(c, T0), true);
  const g = globalThis as { __rivermouthSecret?: string };
  assert.ok(g.__rivermouthSecret && g.__rivermouthSecret.length >= 32);
  g.__rivermouthSecret = undefined;
  assert.equal(await validSession(c, T0), false, 'a restart ends the session');
});

test('a session secret under 32 characters signs nobody in, not even with a cookie it signed', async () => {
  process.env.SESSION_SECRET = 'x'.repeat(31);
  assert.equal(await validSession(cookieOf(issueCookie(T0)), T0), false);
  process.env.SESSION_SECRET = 'x'.repeat(32);
  assert.equal(await validSession(cookieOf(issueCookie(T0)), T0), true);
});
