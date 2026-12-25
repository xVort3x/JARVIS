// vlink.test.mjs — the J.A.R.V.I.S ↔ OpenCode (V) bridge, against a fake client: framing, streamed
// text/reasoning/tool diffs, idle → turn_end usage, failure and stop paths, discovery fallbacks.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import {
  contentToText, delegationHeader, frameFirst, newestCli, opencodeRoute, OpenCodeAgent,
  readServiceFile, renderSeed, stripCarrierFraming, vlinkStatus,
} from '../vlink.mjs';

// ---------- text shaping ----------

test('contentToText: string, text parts, image named not lost, junk omitted', () => {
  assert.equal(contentToText('plain'), 'plain');
  assert.equal(contentToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'a\nb');
  assert.equal(contentToText([{ type: 'text', text: 'x' }, { type: 'image' }]), 'x\n(an attached picture was left out of this delegation)');
  assert.equal(contentToText([{ type: 'audio' }]), '(audio omitted)');
  assert.equal(contentToText(null), '');
});

test('renderSeed: labels, system dropped, oldest dropped first, head counts them', () => {
  const msgs = [
    { role: 'system', content: 'be nice' },
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'second' },
    { role: 'user', content: [{ type: 'text', text: 'third' }, { type: 'image' }] },
  ];
  const seed = renderSeed(msgs, 10_000);
  assert.ok(!seed.includes('be nice'), 'system never seeds');
  assert.ok(seed.includes('Operator: first'));
  assert.ok(seed.includes('J.A.R.V.I.S: second'));
  assert.ok(seed.includes('Operator: third\n(picture)'));
  assert.ok(seed.indexOf('first') < seed.indexOf('third'), 'kept in order');

  const small = renderSeed(msgs, 20);
  assert.ok(/^\(\d+ earlier messages omitted\)/.test(small), `head marks drops: ${small.slice(0, 40)}`);
  assert.ok(small.includes('third'), 'newest survives the trim');
  assert.ok(!small.includes('first'), 'oldest goes first');
});

test('renderSeed: tool calls and results become labelled lines', () => {
  const seed = renderSeed([
    { role: 'assistant', content: [{ type: 'text', text: 'running it' }, { type: 'tool_call', name: 'shell', args: { command: 'ls' } }] },
    { role: 'tool', content: [{ type: 'tool_result', content: [{ type: 'text', text: 'ok' }] }] },
  ]);
  assert.ok(seed.includes('Tool use: shell {"command":"ls"}'));
  assert.ok(seed.includes('Tool result: ok'));
});

test('stripCarrierFraming: [÷] header lines gone, blank edges trimmed, body kept', () => {
  assert.equal(stripCarrierFraming('[÷] carrier locked.\n[÷] your transmission only.\nthe answer'), 'the answer');
  assert.equal(stripCarrierFraming('\n\n[÷] carrier locked.\nbody\n\n'), 'body');
  assert.equal(stripCarrierFraming('no framing here'), 'no framing here');
  assert.equal(stripCarrierFraming(null), '');
});

test('delegationHeader names the directory and opens the reply', () => {
  const h = delegationHeader('C:/work');
  assert.ok(h.includes('[J.A.R.V.I.S delegation]'));
  assert.ok(h.includes('C:/work'));
  assert.ok(h.startsWith('[J.A.R.V.I.S delegation]'), 'lead with the header, not throat-clearing');
});

test('frameFirst: header, conversation block, task last', () => {
  const f = frameFirst('do the thing', 'Operator: hi', 'C:/w');
  assert.ok(f.startsWith('[J.A.R.V.I.S delegation]'));
  assert.ok(f.includes('<conversation_so_far>\nOperator: hi\n</conversation_so_far>'));
  assert.ok(f.endsWith('<task>\ndo the thing\n</task>'));
});

// ---------- discovery ----------

test('readServiceFile: first candidate with url+password wins, junk skipped', () => {
  const junk = path.join('X', 'opencode', 'service.json');
  const good = path.join('H', '.local', 'state', 'opencode', 'service.json');
  const files = { [junk]: '{bad json', [good]: JSON.stringify({ url: 'http://127.0.0.1:9', password: 'pw' }) };
  const env = { XDG_STATE_HOME: 'X' };
  const got = readServiceFile(env, 'H', (f) => files[f], (f) => f in files);
  assert.equal(got.url, 'http://127.0.0.1:9');
  assert.equal(got.file, good);

  const none = readServiceFile(env, 'H', (f) => files[f], () => false);
  assert.equal(none, null);
  const noCreds = readServiceFile({ XDG_STATE_HOME: 'X' }, 'H', () => '{"url":"http://x"}', () => true);
  assert.equal(noCreds, null, 'a file without a password is not a route');
});

test('newestCli: newest mtime wins, unreadable entries skipped', () => {
  const stat = (p) => ({ mtimeMs: { a: 10, b: 99, c: 50 }[p] ?? (() => { throw new Error('gone'); })() });
  assert.equal(newestCli(['a', 'b', 'c'], stat), 'b');
  assert.equal(newestCli(['nope'], stat), null);
});

test('opencodeRoute: healthy service returned as-is, no spawn', async () => {
  let spawned = 0;
  const fetchImpl = async (url) => {
    assert.ok(url.endsWith('/api/info'), `health hits /api/info, got ${url}`);
    return { ok: true, json: async () => ({ version: '2.6.6', pid: 42 }) };
  };
  const route = await opencodeRoute({
    start: true, fetchImpl,
    spawnImpl: () => { spawned++; throw new Error('should not spawn'); },
    env: { XDG_STATE_HOME: 'X' }, home: 'H',
    read: () => JSON.stringify({ url: 'http://127.0.0.1:9', password: 'pw' }),
    exists: () => true,
    memo: null,
  });
  assert.equal(route.url, 'http://127.0.0.1:9');
  assert.equal(route.version, '2.6.6');
  assert.equal(spawned, 0);
});

test('opencodeRoute: down service → auto-start → comes up', async () => {
  const spawns = [];
  let hits = 0;
  const fetchImpl = async () => (++hits < 3 ? { ok: false } : { ok: true, json: async () => ({ version: '2.6.6' }) });
  const route = await opencodeRoute({
    start: true, timeoutMs: 5000, fetchImpl, cli: 'opencode-cli.exe',
    spawnImpl: (exe, args) => { spawns.push([exe, args]); return { unref() {} }; },
    env: { XDG_STATE_HOME: 'X' }, home: 'H',
    read: () => JSON.stringify({ url: 'http://127.0.0.1:9', password: 'pw' }),
    exists: () => true,
    now: Date.now, memo: null,
    log: () => {},
  });
  assert.deepEqual(spawns[0], ['opencode-cli.exe', ['serve', '--service']]);
  assert.equal(route.url, 'http://127.0.0.1:9');
});

test('vlinkStatus: never throws, reports connected from the same health probe', async () => {
  const svc = { url: 'http://127.0.0.1:9', password: 'pw' };
  const up = await vlinkStatus(async () => ({ ok: true, json: async () => ({ version: '2.6.6', pid: 7 }) }), svc);
  assert.equal(up.connected, true);
  assert.equal(up.version, '2.6.6');
  assert.equal(up.pid, 7);
  const down = await vlinkStatus(async () => { throw new Error('refused'); }, svc);
  assert.equal(down.connected, false);
  assert.equal(down.url, 'http://127.0.0.1:9', 'still reports where it looked');
  const missing = await vlinkStatus(async () => { throw new Error('nope'); }, null);
  assert.equal(missing.connected, false);
});

// ---------- agent ----------

/** A scripted client: one baseline read, then one message page per poll, the last repeating (fresh idle ids). */
function fakeClient(pages, opts = {}) {
  const calls = { prompts: [], interrupts: 0, sessions: 0 };
  let i = 0;
  const page = (n) => pages[Math.min(n, pages.length) - 1].map((m) => (m.type === 'idle' ? { ...m, id: `idle_${n}` } : m));
  return {
    calls,
    async createSession({ title, directory }) { calls.sessions++; calls.lastTitle = title; calls.lastDir = directory; return opts.sessionId ?? 'ses_1'; },
    async prompt(id, text) { calls.prompts.push({ id, text }); },
    async messages() { return i === 0 ? (i++, opts.baseline ?? []) : page(i++); },
    async interrupt() { calls.interrupts++; },
  };
}
const A = (id, content, extra = {}) => ({ id, type: 'assistant', content, ...extra });
const T = (id, text) => ({ type: 'text', id, text });
const R = (id, text) => ({ type: 'reasoning', id, text });
const TOOL = (name, state, id = 't1') => ({ type: 'tool', id, name, state, time: { created: 1000, completed: 1400 } });
const IDLE = (outcome = 'succeeded', error = null) => ({ id: 'idle', type: 'idle', outcome, error });

test('OpenCodeAgent: first prompt is framed, text streams as deltas, idle ends the turn', async () => {
  const client = fakeClient([
    [A('m1', [T('m1', 'hello ')])],
    [A('m1', [T('m1', 'hello world')])],
    [A('m1', [T('m1', 'hello world')]), IDLE()],
  ]);
  const events = [];
  const agent = new OpenCodeAgent({
    client, cwd: 'C:/work',
    onResume: (s) => events.push(['resume', s]),
  });
  for await (const e of agent.prompt('fix the bug')) events.push(e);

  assert.deepEqual(events[0], ['resume', { sessionId: 'ses_1' }], 'resume lands before any delta');
  const deltas = events.filter((e) => e.type === 'text_delta');
  assert.deepEqual(deltas.map((d) => d.text), ['hello ', 'world'], 'second poll emits only the new tail');
  const end = events.find((e) => e.type === 'turn_end');
  assert.ok(end, 'idle → turn_end');
  assert.equal(end.stopReason, 'end_turn');
  assert.deepEqual(events.at(-1), { type: 'agent_done', totalTurns: 1, totalUsage: { inputTokens: 0, outputTokens: 0 } });

  const sent = client.calls.prompts[0].text;
  assert.ok(sent.startsWith('[J.A.R.V.I.S delegation]'), `framed first prompt: ${sent.slice(0, 60)}`);
  assert.ok(sent.includes('Work directory: C:/work'));
  assert.ok(sent.includes('<task>\nfix the bug\n</task>'), 'task text rides the prompt itself');
  assert.ok(!sent.includes('<conversation_so_far>'), 'no history to seed on the first turn');
  assert.equal(client.calls.lastTitle, 'fix the bug');
});

test('OpenCodeAgent: conversation seed rides the first prompt, later prompts are bare', async () => {
  const client = fakeClient([[IDLE()]]);
  const agent = new OpenCodeAgent({
    client, cwd: 'C:/work',
    priorMessages: [
      { role: 'user', content: 'earlier ask' },
      { role: 'assistant', content: 'earlier answer' },
    ],
  });
  await agent.prompt('now this');
  await agent.prompt('and this');
  assert.ok(client.calls.prompts[0].text.includes('<conversation_so_far>\nOperator: earlier ask\n\nJ.A.R.V.I.S: earlier answer\n</conversation_so_far>'));
  assert.ok(client.calls.prompts[1].text === 'and this', 'framing is spent once');
  assert.equal(client.calls.sessions, 1, 'one session for the conversation');
});

test('OpenCodeAgent: tool start/end fires once each with result and duration', async () => {
  const client = fakeClient([
    [A('m1', [T('m1', 'thinking'), TOOL('shell', { status: 'running', input: { command: 'ls' } })])],
    [A('m1', [T('m1', 'thinking'), TOOL('shell', { status: 'running', input: { command: 'ls' } })])],
    [A('m1', [T('m1', 'thinking'), TOOL('shell', { status: 'completed', input: { command: 'ls' }, content: [{ type: 'text', text: 'file.txt' }] })])],
    [A('m1', [T('m1', 'thinking')]), IDLE()],
  ]);
  const events = [];
  for await (const e of new OpenCodeAgent({ client }).prompt('go')) events.push(e);
  const starts = events.filter((e) => e.type === 'tool_call_start');
  const ends = events.filter((e) => e.type === 'tool_call_end');
  assert.equal(starts.length, 1, 'start announced exactly once');
  assert.equal(ends.length, 1, 'end announced exactly once');
  assert.equal(starts[0].name, 'shell');
  assert.deepEqual(starts[0].args, { command: 'ls' });
  assert.equal(ends[0].result, 'file.txt');
  assert.equal(ends[0].isError, false);
  assert.equal(ends[0].durationMs, 400);
});

test('OpenCodeAgent: reasoning streams as thinking_delta, usage and finish map through', async () => {
  const client = fakeClient([
    [A('m1', [R('m1', 'let me think')], { tokens: { input: 10, output: 5, reasoning: 3, cache: { read: 7, write: 2 } }, finish: 'stop' })],
    [A('m1', [R('m1', 'let me think hard')], { tokens: { input: 12, output: 9, reasoning: 6, cache: { read: 8, write: 1 } }, finish: 'stop' }), IDLE()],
  ]);
  const events = [];
  for await (const e of new OpenCodeAgent({ client }).prompt('go')) events.push(e);
  const thinks = events.filter((e) => e.type === 'thinking_delta');
  assert.deepEqual(thinks.map((t) => t.text), ['let me think', ' hard']);
  const end = events.find((e) => e.type === 'turn_end');
  assert.deepEqual(end.usage, { inputTokens: 12, outputTokens: 9, reasoningTokens: 6, cacheRead: 8, cacheWrite: 1 });
});

test('OpenCodeAgent: stop reason maps finish → the sidecar vocabulary', async () => {
  for (const [finish, want] of [['stop', 'end_turn'], ['tool-calls', 'tool_use'], ['length', 'max_tokens'], ['error', 'error'], [undefined, 'end_turn']]) {
    const client = fakeClient([[A('m1', [T('m1', 'x')], { finish })], [IDLE()]]);
    let got = null;
    for await (const e of new OpenCodeAgent({ client }).prompt('go')) if (e.type === 'turn_end') got = e.stopReason;
    assert.equal(got, want, `finish ${finish}`);
  }
});

test('OpenCodeAgent: a rewritten part restarts instead of double-emitting', async () => {
  const client = fakeClient([
    [A('m1', [T('m1', 'draft AA')])],
    [A('m1', [T('m1', 'draft B')])], // model rewrote: shorter than what was already shown
    [IDLE()],
  ]);
  const events = [];
  for await (const e of new OpenCodeAgent({ client }).prompt('go')) events.push(e);
  const text = events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('');
  assert.equal(text, 'draft AAdraft B', 'a shorter rewrite emits its own full text, never a stale slice');
});

test('OpenCodeAgent: aborted signal interrupts and ends quietly', async () => {
  const client = fakeClient([[A('m1', [T('m1', 'partial')])], [A('m1', [T('m1', 'partial more')])], [IDLE()]]);
  const controller = new AbortController();
  const agent = new OpenCodeAgent({ client, signal: controller.signal });
  const events = [];
  for await (const e of agent.prompt('go')) {
    events.push(e);
    if (events.filter((x) => x.type === 'text_delta').length === 1) controller.abort();
  }
  assert.equal(client.calls.interrupts, 1, 'the running turn is stopped server-side');
  assert.ok(!events.some((e) => e.type === 'turn_end'), 'no turn_end on a stopped turn');
});

test('OpenCodeAgent: idle failed → the turn throws with V\'s message', async () => {
  const client = fakeClient([[IDLE('failed', { message: 'model unavailable' })]]);
  await assert.rejects(
    (async () => { for await (const _ of new OpenCodeAgent({ client }).prompt('go')) { /* drain */ } })(),
    /model unavailable/,
  );
});

test('OpenCodeAgent: repeated transport failures give up instead of polling forever', async () => {
  let n = 0;
  const client = {
    async createSession() { return 'ses_1'; },
    async prompt() {},
    async messages() { if (n++ === 0) return []; throw new Error('connection lost'); },
    async interrupt() {},
  };
  await assert.rejects(
    (async () => { for await (const _ of new OpenCodeAgent({ client, now: Date.now }).prompt('go')) { /* drain */ } })(),
    /connection lost/,
  );
  assert.ok(n >= 4, `tried ${n} times before failing`); // baseline + FAIL_LIMIT polls
});

test('OpenCodeAgent: an agentEvents-style claim keeps every event', async () => {
  const client = fakeClient([[A('m1', [T('m1', 'hi')])], [A('m1', [T('m1', 'hi there')])], [IDLE()]]);
  const stream = new OpenCodeAgent({ client }).prompt('go');
  const it = stream[Symbol.asyncIterator](); // agentEvents claims first…
  const settled = stream.then(() => 'done', () => 'failed'); // …then attaches then() to swallow a rejection
  const seen = [];
  for await (const e of it) seen.push(e.type);
  assert.equal(await settled, 'done');
  assert.equal(seen.filter((t) => t === 'turn_end').length, 1, 'one turn_end');
  assert.ok(seen.includes('text_delta'), `text survived the claim: ${seen.join(',')}`);
  assert.ok(seen.includes('agent_done'), 'nothing was stolen by then()');
});

test('OpenCodeAgent: a failed run rejects then() and throws at the iterator', async () => {
  const client = fakeClient([[IDLE('failed', { message: 'boom' })]]);
  const stream = new OpenCodeAgent({ client }).prompt('go');
  const it = stream[Symbol.asyncIterator]();
  await assert.rejects(stream.then(() => 'done', (e) => { throw e; }), /boom/);
  await assert.rejects((async () => { for await (const _ of it) { /* drain */ } })(), /boom/);
});

test('OpenCodeAgent: getMessages/setSignal/warm match the sidecar contract', async () => {
  const client = fakeClient([[IDLE()]]);
  const agent = new OpenCodeAgent({ client, system: 'you are jarvis' });
  agent.setSignal(new AbortController().signal);
  agent.warm();
  await agent.prompt('go');
  const msgs = agent.getMessages();
  assert.deepEqual(msgs.map((m) => m.role), ['system', 'user']);
  assert.equal(msgs[0].content, 'you are jarvis');
  assert.equal(msgs[1].content, 'go');
  agent.warm(); // second warm while idle: no throw, no second session
  assert.equal(client.calls.sessions, 1);
});
