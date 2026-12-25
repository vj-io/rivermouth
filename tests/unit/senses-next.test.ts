import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getLatest } from '../../src/adapters/usgs.ts';

process.env.USGS_API_KEY = 'test-key';
const ITEMS = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items';
let calls: { url: string; key: string | null; redirect?: string }[] = [];
let next = '';
beforeEach(() => { calls = []; });
globalThis.fetch = (async (url: string, init: RequestInit) => {
  calls.push({ url: String(url), key: new Headers(init.headers).get('x-api-key'), redirect: init.redirect });
  return Response.json({ features: [], links: calls.length === 1 && next ? [{ rel: 'next', href: next }] : [] });
}) as typeof fetch;

test('a next link on the path that was asked is followed with the key', async () => {
  next = `${ITEMS}?cursor=abc&f=json`;
  await getLatest('USGS-04208000');
  assert.deepEqual(calls.map((c) => c.key), ['test-key', 'test-key']);
});

test('a next link anywhere else is refused, and the key goes nowhere', async () => {
  for (const elsewhere of [
    'https://other-host.example/ogcapi/v1/collections/latest-continuous/items?cursor=abc',
    'http://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?cursor=abc',
    'https://api.waterdata.usgs.gov.evil.example/ogcapi/v1/collections/latest-continuous/items',
    'https://api.waterdata.usgs.gov/other/path',
    `${ITEMS}/../../../../../elsewhere`,
  ]) {
    calls = [];
    next = elsewhere;
    await assert.rejects(getLatest('USGS-04208000'), /next page/, elsewhere);
    assert.equal(calls.length, 1, elsewhere);
  }
});

test('a redirect is not followed while the key is attached', async () => {
  next = '';
  await getLatest('USGS-04208000');
  assert.equal(calls[0].redirect, 'error');
});
