import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb, db } from '../../src/db/index.ts';
import { GET } from '../../src/app/api/your-river/route.ts';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
after(closeDb);
let asked = 0;
globalThis.fetch = (async () => { asked++; return Response.json({ features: [] }); }) as typeof fetch;

const call = (lat: number, ip: string) => GET(new Request(`http://x.test/api/your-river?lat=${lat}&lon=-83.5`, { headers: { 'x-forwarded-for': ip } }));
const keys = async () => (await db.query<{ key: string }>('select key from geo_cache order by key')).map((r) => r.key);

test('old looked-up places are purged, other cached geography is kept', async () => {
  await db.query(`insert into geo_cache (key, value, fetched_at) values
    ('your-river:40,-80', '[]', now() - interval '2 days'), ('network:maumee', '{}', now() - interval '2 days')`);
  assert.equal((await call(41.01, '203.0.113.1')).status, 200);
  assert.deepEqual(await keys(), ['network:maumee', 'your-river:41.01,-83.5']);
});

test('one client gets 30 lookups an hour, and a refused one reaches USGS no more', async () => {
  for (let i = 0; i < 30; i++) assert.equal((await call(42 + i / 100, '198.51.100.7')).status, 200, `call ${i + 1}`);
  const before = asked;
  const over = await call(43.5, '198.51.100.7');
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get('Retry-After')) > 0);
  assert.equal(asked, before);
});

test('everyone together is capped too, so new addresses cannot drain the shared USGS quota', async () => {
  let ok = 0;
  for (let i = 0; i < 220; i++) if ((await call(44.01, `192.0.2.${i}`)).status === 200) ok++;
  assert.ok(ok > 100 && ok <= 200 - 31, `${ok} allowed after 31 earlier calls`);
});
