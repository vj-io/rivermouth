import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { closeDb, db } = await import('../../src/db/index.ts');
const { limit } = await import('../../src/lib/rate-limit.ts');
after(closeDb);
// Windows start on the clock's quarter hours. A run that crossed one would see its counts begin again.
mock.timers.enable({ apis: ['Date'], now: Date.now() });

const from = (xff?: string) => new Request('http://x/', { headers: xff ? { 'x-forwarded-for': xff } : {} });
const status = async (r: Promise<Response | null>) => (await r)?.status ?? 200;

test('the sixth call in a window is refused, with a time to come back', async () => {
  for (let i = 0; i < 5; i++) assert.equal(await limit(from('203.0.113.7'), 'five', 5, 900), null);
  const r = (await limit(from('203.0.113.7'), 'five', 5, 900))!;
  assert.equal(r.status, 429);
  const wait = Number(r.headers.get('retry-after'));
  assert.ok(wait > 0 && wait <= 900, String(wait));
  assert.equal(await limit(from('203.0.113.8'), 'five', 5, 900), null, 'someone else is not affected');
  assert.equal(await limit(from('203.0.113.7'), 'other', 5, 900), null, 'nor is another endpoint');
});

test('twenty calls at once let exactly the limit through', async () => {
  const got = await Promise.all(Array.from({ length: 20 }, () => status(limit(from('203.0.113.9'), 'burst', 7, 900))));
  assert.equal(got.filter((s) => s === 200).length, 7);
});

test('only the address the proxy added counts, so a made-up header changes nothing', async () => {
  for (let i = 0; i < 3; i++) await limit(from(`10.0.0.${i}, 198.51.100.1`), 'spoof', 3, 900);
  assert.equal(await status(limit(from('10.9.9.9, 198.51.100.1'), 'spoof', 3, 900)), 429);
});

test('one IPv6 network is one client', async () => {
  for (let i = 0; i < 3; i++) await limit(from(`2001:db8:1:2:${i}::1`), 'v6', 3, 900);
  assert.equal(await status(limit(from('2001:db8:1:2:ffff::9'), 'v6', 3, 900)), 429);
  assert.equal(await status(limit(from('2001:db8:1:3::1'), 'v6', 3, 900)), 200);
});

test('many addresses together still meet the overall cap', async () => {
  const got: number[] = [];
  for (let i = 0; i < 35; i++) got.push(await status(limit(from(`198.51.100.${i}`), 'login', 5, 900, 30)));
  assert.equal(got.filter((s) => s === 200).length, 30);
});

test('a client over its own limit does not use up the overall cap', async () => {
  for (let i = 0; i < 50; i++) await limit(from('192.0.2.1'), 'fair', 2, 900, 10);
  assert.equal(await status(limit(from('192.0.2.2'), 'fair', 2, 900, 10)), 200);
});

test('addresses are never stored, and old windows go away', async () => {
  await db.query("insert into rate_limits (key, window_start, hits) values ('old', now() - interval '3 days', 1)");
  await limit(from('203.0.113.50'), 'fresh', 5, 900);
  const keys = (await db.query<{ key: string }>('select key from rate_limits')).map((r) => r.key);
  assert.ok(!keys.includes('old'));
  assert.ok(keys.length > 0 && !keys.some((k) => k.includes('203.0.113')));
});

test('behind two proxies the named header tells people apart, and without the setting it is ignored', async () => {
  const from = (address: string) => new Request('http://x.test/', { headers: { 'cf-connecting-ip': address, 'x-forwarded-for': `${address}, 10.0.0.9` } });
  try {
    process.env.CLIENT_ADDRESS_HEADER = 'cf-connecting-ip';
    assert.equal(await limit(from('203.0.113.1'), 'two-proxies', 1, 3600), null);
    assert.equal((await limit(from('203.0.113.1'), 'two-proxies', 1, 3600))?.status, 429);
    assert.equal(await limit(from('203.0.113.2'), 'two-proxies', 1, 3600), null);
  } finally { delete process.env.CLIENT_ADDRESS_HEADER; }
  assert.equal(await limit(from('203.0.113.3'), 'one-proxy', 1, 3600), null);
  assert.equal((await limit(from('203.0.113.4'), 'one-proxy', 1, 3600))?.status, 429, 'the last hop is the client');
});
