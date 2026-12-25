import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keep } from '../../src/lib/keep.ts';

const settle = () => new Promise((r) => setImmediate(r));
const reader = () => { let n = 0; return { run: async () => ++n, get calls() { return n; } }; };

test('callers in the first minute share one read, also when they arrive together', async () => {
  const r = reader(); let t = 0;
  assert.deepEqual(await Promise.all([keep('a', r.run, 60, 900, () => t), keep('a', r.run, 60, 900, () => t)]), [1, 1]);
  t = 59; assert.equal(await keep('a', r.run, 60, 900, () => t), 1);
  assert.equal(r.calls, 1);
});

test('an older answer is served at once and renewed once behind it; a very old one is not served', async () => {
  const r = reader(); let t = 0; const get = () => keep('b', r.run, 60, 900, () => t);
  await get();
  t = 60; assert.deepEqual(await Promise.all([get(), get()]), [1, 1]);
  await settle();
  assert.equal(r.calls, 2);
  assert.equal(await get(), 2);
  t = 60 + 900; assert.equal(await get(), 3);
});

test('a failure is not kept, and does not replace an answer we have', async () => {
  let t = 0, fail = true, n = 0;
  const get = () => keep('c', async () => { if (fail) throw new Error('down'); return ++n; }, 60, 900, () => t);
  await assert.rejects(get());
  fail = false; assert.equal(await get(), 1);
  fail = true; t = 60; assert.equal(await get(), 1);
  await settle();
  fail = false; assert.equal(await get(), 1);
  await settle();
  assert.equal(await get(), 2);
});
