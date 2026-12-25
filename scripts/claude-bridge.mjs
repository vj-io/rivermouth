/**
 * For local development without an API key: answers POST /v1/messages on this machine with your own Claude Code.
 *
 *   node scripts/claude-bridge.mjs            then start the app with
 *   ANTHROPIC_BASE_URL=http://127.0.0.1:8791 ANTHROPIC_API_KEY=local npm run dev
 *
 * It listens on this machine only. It covers what src/lib/llm.ts asks for (text, images, tools, a JSON schema), not the whole API.
 * A public deployment needs its own API key.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

const port = Number(process.env.BRIDGE_PORT ?? 8791);
// The child signs in as Claude Code does, not with the placeholder key meant for the app.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ANTHROPIC_')));

/** The model answers through a schema, so a request for a tool is an answer of this shape. */
const turnSchema = (tools) => ({
  type: 'object', additionalProperties: false, required: ['tool_calls', 'text'],
  properties: {
    text: { type: 'string', description: 'What you say when you need no more tools. Empty while you call tools.' },
    tool_calls: { type: 'array', items: { anyOf: tools.map((t) => ({ type: 'object', additionalProperties: false, required: ['name', 'input'], properties: { name: { const: t.name }, input: t.input_schema } })) } },
  },
});

const asBlocks = (c) => (typeof c === 'string' ? [{ type: 'text', text: c }] : c);
/** Claude Code takes one user turn, so an earlier exchange is written out in it. Images stay images. */
function oneTurn(messages) {
  const out = [];
  for (const [i, m] of messages.entries()) {
    if (messages.length > 1) out.push({ type: 'text', text: `\n[${m.role === 'user' ? 'User' : 'You, earlier'}, message ${i + 1}]` });
    for (const b of asBlocks(m.content)) {
      if (b.type === 'text') out.push({ type: 'text', text: b.text });
      else if (b.type === 'image') out.push({ type: 'image', source: b.source });
      else if (b.type === 'tool_use') out.push({ type: 'text', text: `(tool call ${b.id}: ${b.name} ${JSON.stringify(b.input)})` });
      else if (b.type === 'tool_result') out.push({ type: 'text', text: `(result of ${b.tool_use_id}${b.is_error ? ', an error' : ''}: ${typeof b.content === 'string' ? b.content : JSON.stringify(b.content)})` });
    }
  }
  return out;
}

function claude({ model, system, effort, schema, content }) {
  const args = ['-p', '--model', model, '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--system-prompt', system];
  if (effort) args.push('--effort', effort);
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  return new Promise((resolve, reject) => {
    const p = spawn('claude', args, { env, cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill(), 180_000);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(timer);
      const last = out.trim().split('\n').flatMap((l) => { try { const j = JSON.parse(l); return j.type === 'result' ? [j] : []; } catch { return []; } }).at(-1);
      if (!last || last.is_error) reject(new Error(`claude ended with ${code}: ${(last?.result ?? err).slice(0, 300)}`)); else resolve(last);
    });
    p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  });
}

async function answer(body) {
  const format = body.output_config?.format, wantsTools = body.tools?.length && body.tool_choice?.type !== 'none' && !format;
  let system = asBlocks(body.system ?? '').map((b) => b.text).join('\n\n');
  if (wantsTools) system += `\n\n# Tools\nAsk for tools through tool_calls. You see the results in the next message. Leave tool_calls empty when you need no more.\n${body.tools.map((t) => `- ${t.name}: ${t.description}`).join('\n')}`;
  const r = await claude({ model: body.model, system, effort: body.output_config?.effort, schema: wantsTools ? turnSchema(body.tools) : format?.schema, content: oneTurn(body.messages) });
  const u = r.usage ?? {}, value = r.structured_output;
  let content, stop = 'end_turn';
  if (wantsTools && value?.tool_calls?.length) {
    stop = 'tool_use';
    content = value.tool_calls.map((c) => ({ type: 'tool_use', id: `toolu_${crypto.randomUUID().replaceAll('-', '')}`, name: c.name, input: c.input }));
  } else content = [{ type: 'text', text: wantsTools ? value?.text || 'Done.' : format ? JSON.stringify(value) : r.result }];
  return {
    id: `msg_${crypto.randomUUID().replaceAll('-', '')}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0, cache_read_input_tokens: u.cache_read_input_tokens ?? 0 },
  };
}

createServer(async (req, res) => {
  const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  // A web page open on this machine could reach the port, but it cannot send this header without asking first.
  if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages') || !(req.headers['x-api-key'] ?? req.headers.authorization)) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'POST /v1/messages only' } });
  const began = Date.now();
  try {
    let raw = ''; for await (const d of req) raw += d;
    const body = JSON.parse(raw), out = await answer(body);
    console.log(`${body.model} ${out.stop_reason} ${out.usage.output_tokens} tokens out, ${Date.now() - began} ms`);
    send(200, out);
  } catch (e) { console.error(e.message); send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'the local Claude did not answer' } }); }
}).listen(port, '127.0.0.1', () => console.log(`answering on http://127.0.0.1:${port}`));
