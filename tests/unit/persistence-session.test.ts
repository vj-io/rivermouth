import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'test-secret-for-this-file-only';
const { SESSION_SECONDS, clearCookie, issueCookie, validSession } = await import('../../src/lib/session.ts');

const T0 = Date.parse('2026-12-25T12:00:00Z');
const cookieOf = (setCookie: string) => setCookie.split(';')[0];

test('a cookie opens the desk for eight hours and not a second longer', () => {
  const c = cookieOf(issueCookie(T0));
  assert.equal(SESSION_SECONDS, 8 * 3600);
  assert.equal(validSession(c, T0 + 1000), true);
  assert.equal(validSession(`theme=dark; ${c}; x=y`, T0 + (8 * 3600 - 1) * 1000), true);
  assert.equal(validSession(c, T0 + 8 * 3600 * 1000), false);
});

test('a cookie that was changed, cut or signed with another secret is refused', async () => {
  const c = cookieOf(issueCookie(T0));
  const [name, value] = [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)];
  const [exp, mac] = value.split('.');
  const later = `${Number(exp) + 1000}`;
  for (const bad of [`${later}.${mac}`, `${exp}.${mac.slice(0, -1)}`, `${exp}.${'0'.repeat(mac.length)}`, exp, `${exp}.`, `.${mac}`, '', `NaN.${mac}`, `${exp}.${mac}.${mac}`]) {
    assert.equal(validSession(`${name}=${bad}`, T0), false, JSON.stringify(bad));
  }
  assert.equal(validSession(null, T0), false);
  process.env.SESSION_SECRET = 'another-secret';
  assert.equal(validSession(c, T0), false);
  process.env.SESSION_SECRET = 'test-secret-for-this-file-only';
  assert.equal(validSession(c, T0), true);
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

test('without SESSION_SECRET a random one is made, and is the same for every caller in the process', () => {
  delete process.env.SESSION_SECRET;
  const c = cookieOf(issueCookie(T0));
  assert.equal(validSession(c, T0), true);
  const g = globalThis as { __rivermouthSecret?: string };
  assert.ok(g.__rivermouthSecret && g.__rivermouthSecret.length >= 32);
  g.__rivermouthSecret = undefined;
  assert.equal(validSession(c, T0), false, 'a restart ends the session');
});
