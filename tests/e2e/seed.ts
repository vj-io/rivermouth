/**
 * Fills a throwaway database for the browser tests: real USGS readings moved to end just now, and
 * cases and letters that are plainly test text. Run by playwright.config.ts before the server opens
 * the folder. Nothing under src/ imports this file, and it refuses any database but the test one.
 */
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeDb, db, json } from '../../src/db/index.ts';
import { DEFAULT_RULES, classifyContext, scan, type Reading } from '../../src/lib/anomaly.ts';
import { canonical, seal } from '../../src/lib/ledger-hash.ts';
import type { A2aPayload, Findings } from '../../src/lib/schemas.ts';

const root = join(import.meta.dirname, '..', '..');
export const E2E_DB = join(root, '.data', 'e2e');
/** Strings that must never reach a public page. tests/e2e/privacy.spec.ts looks for them. */
export const CANARY = { address: 'canary.reporter@example.org', header: 'canary-header-7f3a', note: 'canary private note 7f3a', draft: 'canary unsent draft 7f3a', words: 'canary words of the writer 7f3a', place: 'canary typed place 7f3a' };
/** What a stranger might put in a letter or an answer. tests/e2e/text.spec.ts checks that it stays text. */
export const HOSTILE = ['javascript:alert(1)', 'evil.example/a', 'https://evil.example/a', '<img src=x onerror=alert(1)>', '<a href="https://evil.example/a">click</a>', '[click](https://evil.example/a)'];
export const TOKENS = { answered: 'test-token-answered-0000000000000000000000000', working: 'test-token-working-00000000000000000000000000' };

async function seed(): Promise<void> {
  if (process.env.DATABASE_URL) throw new Error('refusing to seed: DATABASE_URL is set');
  if (!process.env.PGLITE_DIR || resolve(process.env.PGLITE_DIR) !== E2E_DB) throw new Error(`refusing to seed anything but ${E2E_DB}`);
  rmSync(E2E_DB, { recursive: true, force: true });

  /* inboxes, as if the mail provider had given two; the third river keeps its placeholder, which no page shows */
  await db.query("update water_bodies set inbox_address = slug || '@inbox.example' where slug in ('maumee', 'lake-erie')");

  const HOUR = 3_600_000, now = Date.now();
  const ago = (hours: number) => new Date(now - hours * HOUR).toISOString();

  /* readings: the newest one becomes about 20 minutes old, on a quarter hour */
  const file = JSON.parse(readFileSync(join(import.meta.dirname, 'data', 'series.json'), 'utf8')) as { series: { site: string; param: string; qualifier: string | null; t0: string; points: [number, number][] }[] };
  const newest = Math.floor((now - 20 * 60_000) / 900_000) * 900_000;
  const series = new Map<string, Reading[]>();
  for (const s of file.series) {
    const t0 = newest - s.points.at(-1)![0] * 60_000;
    const rows = s.points.map(([m, v]) => ({ t: new Date(t0 + m * 60_000).toISOString(), v }));
    series.set(`${s.site} ${s.param}`, rows);
    await db.query("insert into readings (site, param, t, v, approval, qualifier) select $1, $2, t, v, 'Provisional', $5 from unnest($3::timestamptz[], $4::float8[]) as x(t, v)",
      [s.site, s.param, rows.map((r) => r.t), rows.map((r) => r.v), s.qualifier]);
  }
  for (const [param, v] of [['00010', 6.1], ['00065', 4.16]] as const) {
    await db.query("insert into readings (site, param, t, v, approval) values ('USGS-04208000', $1, $2, $3, 'Provisional')", [param, new Date(newest).toISOString(), v]);
  }

  /* anomalies: whatever the real detector finds in those readings */
  for (const site of ['USGS-04183500', 'USGS-04193500']) for (const code of ['63680', '00095', '00300', '00400']) {
    for (const e of scan(series.get(`${site} ${code}`)!, DEFAULT_RULES[code])) {
      const c = classifyContext(e, series.get(`${site} 00060`)!, null);
      await db.query(
        `insert into anomalies (water_body, site, param, direction, started_at, ended_at, peak_at, peak_value, peak_z, baseline_median, baseline_scale, reasons, context_label, context)
         values ('maumee', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12, $13::jsonb)`,
        [site, code, e.direction, e.startedAt, e.endedAt, e.peakAt, e.peakValue, e.peakZ, e.baselineMedian, e.baselineScale, e.reasons, c.label, json(c)]);
    }
  }
  // Test copies of those, moved back by whole weeks, so that there is a history to fold away.
  await db.query(`insert into anomalies (water_body, site, param, direction, started_at, ended_at, peak_at, peak_value, peak_z, baseline_median, baseline_scale, reasons, context_label, context)
    select water_body, site, param, direction, started_at - w * interval '7 days', coalesce(ended_at, peak_at) - w * interval '7 days', peak_at - w * interval '7 days', peak_value, peak_z, baseline_median, baseline_scale, reasons, context_label, context
      from anomalies, generate_series(1, 4) w`);

  /* permitted dischargers: real permits and places from the saved NLDI answer; names are the permit numbers */
  const npdes = JSON.parse(readFileSync(join(root, 'fixtures', 'api', 'nldi.upstream-npdes.json'), 'utf8')) as { features: { geometry: { coordinates: [number, number] }; properties: { identifier: string } }[] };
  const seen = new Set<string>();
  for (const f of npdes.features) {
    const id = f.properties.identifier.slice(0, 9);
    if (seen.has(id) || seen.size >= 40) continue;
    seen.add(id);
    await db.query('insert into facilities (npdes_id, water_body, name, lon, lat, compliance, echo_url) values ($1, $2, $3, $4, $5, $6::jsonb, $7)',
      [id, 'cuyahoga', `Permit ${id}`, ...f.geometry.coordinates, json(null), `https://echo.epa.gov/detailed-facility-report?fid=${id}`]);
  }

  /* cases */
  const usgs = 'https://waterdata.usgs.gov/monitoring-location/USGS-04208000/';
  const findings = (headline: string): Findings => ({
    // Public from the start, so written as the agent writes it: our own words for what was seen, never the writer's.
    headline, what_was_reported: 'A member of the public wrote about foam.', photo_description: null,
    what_the_sensors_show: [{ statement: 'Test finding: flow at Independence was 918 ft³/s, close to its median for the week.', source_url: usgs }, { statement: 'Test finding: turbidity, oxygen, pH and conductance have not been reported here since 2025 or earlier.', source_url: usgs }],
    weather_context: { statement: 'Test finding: 1.2 mm of rain fell in the 24 hours before the report.', source_url: 'https://open-meteo.com/' },
    public_record: [{ statement: 'Test finding: 12 facilities hold discharge permits within 10 km upstream.', source_url: 'https://echo.epa.gov/' }],
    plausible_explanations: [{ explanation: 'Foam from dissolved leaves and soil', kind: 'natural', support: 'Common after leaf fall, but it does not usually smell of detergent.' }, { explanation: 'A storm drain carrying wash water', kind: 'human_activity', support: 'Grey water from one pipe in dry weather.' }],
    confidence: 'low', recommended_action: 'open_case',
    what_we_do_not_know: ['What the water contained: nobody has taken a sample.', 'Where the pipe leads.', 'Whether it is still flowing.'],
  });
  const SANDBOX = 'SANDBOX regulator (demo inbox, not a real agency)';
  const complaint = { from: 'Agent for the Cuyahoga River', to: SANDBOX, subject: '[Rivermouth CUY-2026-0001] Request to investigate: foam and grey water below a pipe', sandbox: true,
    body: 'This is a test letter.\n\nSummary\nA member of the public reported tan foam and grey water below a concrete pipe on the east bank near the Station Road Bridge trailhead, Brecksville.\n\nWe ask that you acknowledge this report with a reference number, say whether an inspection will take place, and share the outcome.\n\nDrafted by an AI agent and approved by Test Guardian.' };
  const hostile = HOSTILE.join(' ');
  const hostileFindings = (headline: string): Findings => { const f = findings(headline); return { ...f, what_was_reported: `Test report: ${hostile}`, public_record: [...f.public_record, ...['javascript:alert(1)', 'https://evil.example/a', 'https://usgs.gov.evil.example/', 'https://evil.example/waterdata.usgs.gov/'].map((source_url, i) => ({ statement: `Test finding ${i + 1} with a source that is not ours: ${hostile}`, source_url }))] }; };
  type Ev = [hoursAgo: number, kind: string, actor: string, summary: string, data?: Record<string, unknown>, isPublic?: boolean];
  const cases: { id: string; body: string; title: string; trigger: string; status: string; summary: string; sent: number | null; inbound?: [number, string]; nudges?: number; findings: Findings; place: string | null; demo: boolean; events: Ev[] }[] = [
    { id: 'CUY-2026-0001', body: 'cuyahoga', title: 'Foam reported on the Cuyahoga River', trigger: 'citizen_report', status: 'sent', summary: 'A member of the public wrote about foam.', sent: 122, inbound: [121.9, 'auto_ack'], nudges: 1, findings: findings('Foam reported on the Cuyahoga River'), place: 'near 41.32, -81.59', demo: true,
      events: [
        [124, 'opened', 'agent', 'Opened after a letter from a member of the public.', { trigger: 'citizen_report' }],
        [123.9, 'evidence_added', 'agent', 'Checked the gauge at Independence, the last day of rain and the permits upstream.', { findings: findings('Foam reported on the Cuyahoga River') }],
        [123.8, 'draft_created', 'agent', 'Drafted a complaint for the guardian to read.', { intent: 'complaint' }],
        [122.6, 'note', 'guardian', CANARY.note, {}, false],
        [122.5, 'edited', 'guardian', 'The guardian changed the draft.', {}],
        [122.1, 'approved', 'guardian', 'Test Guardian approved the complaint.', { approved_by: 'Test Guardian' }],
        [122, 'sent', 'agent', 'Sent the complaint to the sandbox regulator.', { letter: complaint }],
        [121.9, 'reply_received', 'recipient', 'An automatic receipt arrived.', { kind: 'auto_ack', reference_number: 'SBX-2026-0001', letter: { from: SANDBOX, to: 'Agent for the Cuyahoga River', subject: `Re: ${complaint.subject}`, sandbox: true, body: '[SANDBOX REPLY: simulated for demonstration, not from a real agency]\n\nThis is an automated receipt. Your message has been received and assigned reference SBX-2026-0001. Please do not reply to this message.' } }],
        [49, 'nudge_sent', 'agent', 'No answer after 3 days, so the agent asked again.', { demo_clock_offset_seconds: 259200, letter: { ...complaint, subject: `Re: ${complaint.subject}`, body: 'This is a test follow-up.\n\nWe wrote on this case three days ago and have had an automatic receipt but no answer yet. Could you tell us its status and whether an inspection is planned?' } }],
      ] },
    { id: 'MAU-2026-0001', body: 'maumee', title: 'Test case: a rise in turbidity at Antwerp', trigger: 'sensor_anomaly', status: 'resolved', summary: 'Test case. The upstream gauge read far above its usual level. The sandbox regulator answered and the guardian closed the loop.', sent: 90, inbound: [40, 'substantive'], nudges: 1, findings: hostileFindings('Turbidity far above its usual level at Antwerp'), place: null, demo: true,
      events: [
        [96, 'opened', 'agent', 'Opened after an unusual reading at Antwerp.', { trigger: 'sensor_anomaly' }],
        [95, 'note', 'water_body_agent', 'Warned Lake Erie downstream.', {}],
        [91, 'approved', 'guardian', 'Test Guardian approved the complaint.', { approved_by: 'Test Guardian' }],
        [90, 'sent', 'agent', 'Sent the complaint to the sandbox regulator.', { letter: { ...complaint, from: 'Agent for the Maumee River', subject: '[Rivermouth MAU-2026-0001] Request to investigate: turbidity at Antwerp' } }],
        [40, 'reply_received', 'recipient', 'The sandbox regulator answered.', { kind: 'substantive', reference_number: 'SBX-2026-0002', letter: { from: SANDBOX, to: 'Agent for the Maumee River', subject: `Re: turbidity at Antwerp ${HOSTILE[1]}`, sandbox: true, body: `[SANDBOX REPLY: simulated for demonstration, not from a real agency]\n\nAn inspector visited the location. A sample has been sent for analysis.\n\n${hostile}` } }],
        [30, 'resolved', 'guardian', `Test Guardian accepted the answer. ${hostile}`, {}],
      ] },
    { id: 'MAU-2026-0002', body: 'maumee', title: 'An oily film reported on the Maumee River', trigger: 'citizen_report', status: 'awaiting_approval', summary: 'A member of the public wrote about an oily film.', sent: null, findings: { ...findings('An oily film reported on the Maumee River'), what_was_reported: 'A member of the public wrote about an oily film.' }, place: null, demo: true,
      events: [[3, 'opened', 'agent', 'Opened after a letter from a member of the public.', { trigger: 'citizen_report' }], [2.9, 'evidence_added', 'agent', 'Checked both gauges and the last day of rain.', {}], [2.8, 'draft_created', 'agent', 'Drafted a complaint for the guardian to read.', { intent: 'complaint' }]] },
    // Only for the tests that change a draft, and then throw it away or approve it.
    { id: 'CUY-2026-0002', body: 'cuyahoga', title: 'Discoloured water reported on the Cuyahoga River', trigger: 'citizen_report', status: 'awaiting_approval', summary: 'A member of the public wrote about discoloured water.', sent: null, findings: { ...findings('Discoloured water reported on the Cuyahoga River'), what_was_reported: 'A member of the public wrote about discoloured water.' }, place: null, demo: true,
      events: [[2, 'opened', 'agent', 'Opened after a letter from a member of the public.', { trigger: 'citizen_report' }], [1.9, 'draft_created', 'agent', 'Drafted a complaint for the guardian to read.', { intent: 'complaint' }]] },
    { id: 'ERI-2026-0001', body: 'lake-erie', title: 'Dead fish reported on Lake Erie', trigger: 'citizen_report', status: 'awaiting_approval', summary: 'A member of the public wrote about dead fish.', sent: null, findings: { ...findings('Dead fish reported on Lake Erie'), what_was_reported: 'A member of the public wrote about dead fish.' }, place: null, demo: true,
      events: [[1, 'opened', 'agent', 'Opened after a letter from a member of the public.', { trigger: 'citizen_report' }], [0.9, 'draft_created', 'agent', 'Drafted a complaint for the guardian to read.', { intent: 'complaint' }]] },
  ];
  const ids: Record<string, string> = {};
  for (const c of cases) {
    const [row] = await db.query<{ id: string }>(
      `insert into cases (public_id, water_body, title, trigger, status, summary, findings, location, opened_at, sent_at, last_outbound_at, last_inbound_at, last_inbound_kind, nudges_sent, is_demo, engine)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$10,$11,$12,$13,$14,'rules') returning id`,
      [c.id, c.body, c.title, c.trigger, c.status, c.summary, json(c.findings), json(c.place && { description: c.place }), ago(c.events[0][0]), c.sent === null ? null : ago(c.sent), c.inbound ? ago(c.inbound[0]) : null, c.inbound?.[1] ?? null, c.nudges ?? 0, c.demo]);
    ids[c.id] = row.id;
    let prev = '';
    for (const [i, [h, kind, actor, summary, data = {}, isPublic = true]] of c.events.entries()) {
      const e = await seal({ case: c.id, seq: i + 1, at: ago(h), kind, actor, public: isPublic, summary, data, nonce: createHash('md5').update(`${c.id}${i}`).digest('hex') }, prev);
      await db.query('insert into case_events (case_id, seq, at, kind, actor, public, summary, data, nonce, payload_hash, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)',
        [row.id, e.seq, e.payload!.at, kind, actor, isPublic, summary, json(data), e.payload!.nonce, e.payloadHash, e.prevHash, e.hash]);
      prev = e.hash;
    }
  }

  /* letters */
  const hash = (t: string) => createHash('sha256').update(t).digest('hex');
  const inbound = async (id: string, status: string, token: string, subject: string, body: string, steps: [number, string, string][], caseId: string | null) => {
    const [r] = await db.query<{ id: string }>(
      `insert into inbound_messages (provider_message_id, water_body, channel, from_address, subject, body_text, headers, received_at, engine, progress, letter_token_hash, status, case_id)
       values ($1,'cuyahoga','web',$2,$3,$4,$5::jsonb,$6,'rules',$7::jsonb,$8,$9,$10) returning id`,
      [id, CANARY.address, subject, body, json({ 'x-test': CANARY.header }), ago(steps[0][0] + 0.01), json(steps.map(([h, step, detail]) => ({ at: ago(h), step, detail }))), hash(token), status, caseId]);
    return r.id;
  };
  const answered = await inbound('test_answered', 'answered', TOKENS.answered, 'Something odd near the Station Road bridge', 'This is a test letter. There was thick tan foam along the east bank below a concrete pipe. Is this normal? ' + hostile,
    [[0.99, 'Read the letter', 'A report of foam and grey water, with a place and a time.'], [0.985, 'Checked the gauge at Independence', 'Flow 918 ft³/s, close to its median for the week.'], [0.98, 'Looked at the last day of rain', '1.2 mm in 24 hours.'], [0.97, 'Wrote back', '']], ids['CUY-2026-0001']);
  // Dated a little ahead, so that however late the test runs the page takes it for a letter that has just gone in.
  await inbound('test_working', 'received', TOKENS.working, 'Test: the water looks brown', 'This is a test letter that is still being worked on.', [[-0.25, 'Read the letter', 'A question about brown water.']], null);
  // The letters behind the two drafts on the desk. Everything in them is for the guardian only.
  for (const [n, id, body] of [['1', 'MAU-2026-0002', 'maumee'], ['2', 'CUY-2026-0002', 'cuyahoga'], ['3', 'ERI-2026-0001', 'lake-erie']] as const) {
    await db.query(
      `insert into inbound_messages (provider_message_id, water_body, channel, from_address, subject, body_text, headers, received_at, engine, status, case_id)
       values ($1, $2, 'web', $3, $4, $5, $6::jsonb, $7, 'rules', 'answered', $8)`,
      [`test_behind_${n}`, body, CANARY.address, 'Test: something on the water', `This is a test letter. There was a thin film with a rainbow sheen by the ramp (${CANARY.words}).\n\nIt was there at 8 this morning. ${HOSTILE.join(' ')}\n\nWrite to me at ${CANARY.address}${n === '3' ? '\n\nA long test letter goes on and on about the same morning.'.repeat(40) : ''}`, json({ place: CANARY.place, 'x-test': CANARY.header }), ago(3.1), ids[id]]);
  }
  const outbound = (o: { key: string; intent: string; caseId: string | null; inboundId?: string; to: string; subject: string; body: string; status: string; approval: boolean; body2?: string }) => db.query(
    `insert into outbound_messages (case_id, water_body, intent, to_addresses, subject, body_text, status, content_sha256, requires_approval, idempotency_key, inbound_id, sent_at, delivery, engine)
     values ($1,$2,$3,$4::text[],$5,$6,$7,$8,$9,$10,$11,$12,$13,'rules')`,
    [o.caseId, o.body2 ?? 'cuyahoga', o.intent, [o.to], o.subject, o.body, o.status, hash(JSON.stringify({ to: [o.to], subject: o.subject, body: o.body })), o.approval, o.key, o.inboundId ?? null, o.status === 'sent' ? ago(0.96) : null, o.status === 'sent' ? 'web' : null]);
  await outbound({ key: 'test-reply', intent: 'reply_to_reporter', caseId: null, inboundId: answered, to: CANARY.address, status: 'sent', approval: false, subject: 'Re: Something odd near the Station Road bridge',
    body: 'Thank you for stopping to look at that foam, and for saying where and when.\n\nI checked the gauge at Independence. The river was running at 918 cubic feet per second, close to its median for the week, and only 1.2 mm of rain had fallen in the day before. That makes a storm an unlikely explanation. The sensors here that would show cloudiness, oxygen or pH stopped reporting in 2024 and 2025, so I cannot tell you what was in the water.\n\nI have opened a case, and a human guardian will read a complaint to the regulator before anything is sent.\n\nI\'m an AI agent for the Cuyahoga River, run by the Rivermouth project and its human guardians. Nothing is sent to any authority without a guardian\'s approval. Sensor readings are provisional USGS data.' });
  await outbound({ key: 'test-draft', intent: 'complaint', caseId: ids['MAU-2026-0002'], to: 'regulator-sandbox@inbox.invalid', status: 'awaiting_approval', approval: true, body2: 'maumee', subject: '[Rivermouth MAU-2026-0002] Request to investigate: oily film near a boat ramp',
    body: `This is a test draft (${CANARY.draft}).\n\nSummary\nA member of the public reported a thin oily film near the Side Cut boat ramp.\n\nObservations\n- Reported by a member of the public: a film with a rainbow sheen, about 20 m long.\n- Turbidity at Waterville was 331 FNU.\n\nWhat we do not know\n- What the film was. Nobody has taken a sample.\n\n${hostile}\n\nWe ask that you acknowledge this report with a reference number.` });

  await outbound({ key: 'test-draft-2', intent: 'complaint', caseId: ids['CUY-2026-0002'], to: 'regulator-sandbox@inbox.invalid', status: 'awaiting_approval', approval: true, subject: '[Rivermouth CUY-2026-0002] Request to investigate: discoloured water',
    body: 'This is a test draft to change and throw away.\n\nWe ask that you acknowledge this report with a reference number.' });

  await outbound({ key: 'test-draft-3', intent: 'complaint', caseId: ids['ERI-2026-0001'], to: 'regulator-sandbox@inbox.invalid', status: 'awaiting_approval', approval: true, body2: 'lake-erie', subject: '[Rivermouth ERI-2026-0001] Request to investigate: dead fish', body: 'This is a test draft to change and approve.' });

  /* an alert from the river to the lake, seen from both ends, and two things for the desk */
  const alert: A2aPayload = { schema: 'rivermouth.a2a/v1', type: 'upstream_anomaly', from_body: 'maumee', parameter: { code: '63680', name: 'Turbidity', unit: 'FNU' }, direction: 'high', peak_value: 619, baseline_median: 41.2, started_at: ago(95.5), context_label: 'storm_associated', data_status: 'provisional', data_source: 'live', gauge: { usgs: 'USGS-04183500', km_to_mouth: 162 }, eta_hours: { low: 45, high: 150, method: 'distance / assumed mean velocity of 0.3 to 1.0 m/s; a rough guide only' }, case_url: 'http://localhost:3104/cases/MAU-2026-0001' };
  for (const [direction, verified, id] of [['sent', null, 'test_a2a_s'], ['received', true, 'test_a2a_r']] as const) {
    await db.query("insert into a2a_events (direction, from_body, to_body, type, data, verified, provider_message_id, at) values ($1,'maumee','lake-erie','upstream_anomaly',$2::jsonb,$3,$4,$5)", [direction, json(alert), verified, id, ago(95)]);
  }
  await db.query("update water_bodies set watch_until = $1 where slug = 'lake-erie'", [ago(-30)]);
  await db.query(`insert into desk_alerts (kind, water_body, summary, ref_table, ref_id) values
    ('injection', 'maumee', 'Test alert: a letter tried to give the agent instructions. Nothing was sent.', 'inbound_messages', 'test-1'),
    ('source_down', 'cuyahoga', 'Test alert: USGS did not answer for 40 minutes.', 'gauge', 'test-2')`);
  await db.query("insert into settings (key, value) values ('last_sensor_poll_at', $1::jsonb), ('last_tick_at', $1::jsonb) on conflict (key) do update set value = excluded.value", [json(new Date(now - 60_000).toISOString())]);

  const n = await db.query<{ n: number }>('select count(*) as n from readings');
  writeFileSync(join(E2E_DB, '..', 'e2e-seeded.json'), canonical({ at: new Date(now).toISOString(), readings: n[0].n, cases: cases.length }));
  await closeDb();
  console.log(`seeded ${n[0].n} readings, ${cases.length} cases into ${E2E_DB}`);
}
if (process.argv[1] === import.meta.filename) await seed();
