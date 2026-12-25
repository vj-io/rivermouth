/** Reads the source itself: who may import the outside SDKs, and who may send mail. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const SDK: Record<string, string> = { '@anthropic-ai/sdk': 'src/lib/llm.ts', agentboxd: 'src/adapters/agentboxd.ts' };
/** The one path to a send, and the scripted sandbox office, which may only answer our own rivers. */
const SENDERS = ['src/outbound/dispatch.ts', 'src/scheduler/sandbox.ts'];
const THE_ADAPTERS = ['src/adapters/mail.ts', 'src/adapters/agentboxd.ts', 'src/adapters/local-mail.ts'];

const importsOf = (code: string, sdk: string): boolean =>
  new RegExp(String.raw`(?:from|import|require\()\s*\(?\s*['"\x60]${sdk.replace('/', '\\/')}(?:\/[^'"\x60]*)?['"\x60]`).test(code);
/** Any call of a method named send or reply, however the object is called, and any way of taking the method out of it. */
const sends = (code: string): boolean => /(?:\.|\?\.)\s*(?:send|reply)\s*(?:\?\.)?\(|\[\s*['"`](?:send|reply)['"`]\s*\]|\{[^{}]*\b(?:send|reply)\b[^{}]*\}\s*=\s*(?:await\s+)?(?:getMail|mail|localMail|agentboxdMail)\b/.test(code);
const usesMail = (code: string): boolean => /adapters\/(?:mail|agentboxd|local-mail)\.ts/.test(code);

const files = globSync('src/**/*.{ts,tsx}', { cwd: ROOT }).filter((f) => !f.endsWith('.test.ts')).map((path) => ({ path, code: readFileSync(join(ROOT, path), 'utf8') }));

test('each outside SDK is imported by exactly one file', () => {
  assert.ok(files.length > 40, `only ${files.length} files read`);
  for (const [sdk, owner] of Object.entries(SDK)) assert.deepEqual(files.filter((f) => importsOf(f.code, sdk)).map((f) => f.path), [owner], sdk);
});

test('only dispatch and the sandbox office call the mail adapter\'s send or reply', () => {
  const callers = files.filter((f) => !THE_ADAPTERS.includes(f.path) && sends(f.code)).map((f) => f.path);
  assert.ok(callers.includes('src/outbound/dispatch.ts'), 'the scan sees the caller that is there');
  assert.deepEqual(callers.filter((c) => !SENDERS.includes(c)), []);
});

test('the scan would notice a new sender or importer', () => {
  for (const code of ["const m = await getMail(); await m.send('a', b, 'k')", 'mail?.reply(x)', "mail['send'](x)", 'const { send } = await getMail()', '(await getMail())\n  .send(a)']) assert.ok(sends(code), code);
  for (const code of ["import A from '@anthropic-ai/sdk'", "import type { X } from '@anthropic-ai/sdk/helpers/zod'", "await import('@anthropic-ai/sdk')", "require('@anthropic-ai/sdk')"]) assert.ok(importsOf(code, '@anthropic-ai/sdk'), code);
  assert.ok(!importsOf("import x from './agentboxd.ts'", 'agentboxd') && !sends('const reply = await composeReply(x)'));
});

test('only the pipeline, dispatch and the scheduler touch the mail adapter at all', () => {
  const users = files.filter((f) => !THE_ADAPTERS.includes(f.path) && usesMail(f.code)).map((f) => f.path);
  assert.ok(users.length >= 2, 'the scan sees who is there');
  assert.deepEqual(users.filter((u) => !/^src\/(?:agent|outbound|scheduler)\/|^src\/app\/api\/health\/route\.ts$/.test(u)), []);
});
