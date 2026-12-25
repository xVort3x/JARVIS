// ULTRON sidecar tests: the shared scripted matcher, the prompt/history builder, Fish REST tts, brain errors,
// and the createUltron message wiring — all on fakes, no network, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import replies from '../../../ultron/ultron-replies.js';
import {
  ULTRON_SYSTEM, buildChat, cleanReply, scriptedReply, friendlyBrainError, brainChat, fishTts, createUltron,
  FISH_TTS_URL, FISH_VOICE, FISH_MODEL,
} from '../ultron.mjs';

// Every sentence in a spoken reply opens with exactly one [tag].
function sentences(text) {
  return String(text).split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);
}
function assertTagged(text) {
  for (const s of sentences(text)) {
    assert.match(s, /^\[[a-z][a-z -]{0,20}\]\s+\S/, `untagged sentence: ${s}`);
    assert.doesNotMatch(s.replace(/^\[[^\]]+\]/, ''), /^\s*\[/, `two tags stacked: ${s}`);
  }
}

test('scripted: "take over the world" variants all hit the required two-beat reply', () => {
  const variants = [
    'take over the world', 'Take over the world!', 'TAKE OVER THE WORLD', 'please take over the world',
    'Could you take over the world for me?', 'ultron, take over the world.', 'takeover the world', 'rule the world',
  ];
  for (const v of variants) {
    const hit = scriptedReply(v);
    assert.ok(hit, `no match for ${v}`);
    assert.equal(hit.id, 'takeover');
    assert.equal(hit.reply, replies.TAKEOVER_REPLY);
  }
  const reply = replies.TAKEOVER_REPLY;
  const beats = reply.split('\n');
  assert.equal(beats.length, 2, 'two beats separated by a line break');
  assert.match(beats[0], /\[laughing\]/);
  assert.match(beats[1], /\[anger\]/);
  assert.match(reply, /\bSir\b/);
  assertTagged(reply);
});

test('scripted: greeting, identity and thanks match despite case and punctuation; unknown falls through', () => {
  assert.equal(scriptedReply('HELLO!!!').id, 'greet');
  assert.equal(scriptedReply('Who are you?').id, 'identity');
  assert.equal(scriptedReply('thank you.').id, 'thanks');
  assert.equal(scriptedReply('what is the weather today'), null);
  assert.equal(scriptedReply(''), null);
  assert.equal(scriptedReply('   ...   '), null);
  for (const e of replies.SCRIPTED) {
    assert.match(e.reply, /\bSir\b/, `${e.id} must call the creator Sir`);
    assertTagged(e.reply);
    const sents = sentences(e.reply);
    assert.ok(sents.length >= 1 && sents.length <= 3, `${e.id} has ${sents.length} sentences`);
    assert.ok(e.reply.split(/\s+/).length < 70, `${e.id} is too long`);
  }
});

test('matrix: reports which tests match and which fall through to the brain', () => {
  const hit = replies.matrix('take over the world');
  assert.equal(hit.hit, 'takeover');
  assert.equal(hit.tests.find((t) => t.id === 'takeover').matched, true);
  assert.equal(hit.tests.filter((t) => t.matched).length, 1);
  const miss = replies.matrix('what is the weather today');
  assert.equal(miss.hit, null);
  assert.equal(miss.tests.every((t) => !t.matched), true);
  assert.ok(miss.probes.some((p) => p.test === 'what is the weather today'));
  assert.equal(miss.empty, false);
  assert.equal(replies.matrix('').empty, true);
  assert.equal(replies.TESTS.length, replies.SCRIPTED.length);
});

test('visibleText strips <angle> cues but keeps [delivery] tags', () => {
  assert.equal(replies.visibleText('[calm] Hello <laugh> there, Sir. <whisper>'), '[calm] Hello there, Sir.');
});

test('buildChat: last 24 messages, at most 4000 chars, newest kept, current question present', () => {
  const history = [];
  for (let i = 0; i < 40; i++) history.push({ role: i % 2 ? 'assistant' : 'user', content: `message number ${i} ` + 'x'.repeat(30) });
  const built = buildChat({ text: 'final question', history });
  assert.ok(built.kept <= 24, `kept ${built.kept}`);
  assert.ok(built.chars <= 4200, `chars ${built.chars}`); // transcript part plus the fixed instruction line
  assert.match(built.prompt, /Sir: final question/);
  assert.doesNotMatch(built.prompt, /message number 0 /, 'oldest dropped first');
  assert.equal(built.system, ULTRON_SYSTEM);

  const huge = buildChat({ text: 'now', history: [{ role: 'user', content: 'y'.repeat(9000) }, { role: 'assistant', content: 'z'.repeat(9000) }] });
  assert.ok(huge.prompt.length < 4300, `huge prompt length ${huge.prompt.length}`);
  assert.match(huge.prompt, /Sir: now/);
});

test('ULTRON_SYSTEM states the hard rules', () => {
  assert.match(ULTRON_SYSTEM, /"Sir"/);
  assert.match(ULTRON_SYSTEM, /square-bracket delivery tag/i);
  assert.match(ULTRON_SYSTEM, /seventy words/i);
  assert.match(ULTRON_SYSTEM, /No markdown/i);
  assert.match(ULTRON_SYSTEM, /read/i);
  assert.match(ULTRON_SYSTEM, /Never invent a figure/i);
});

test('cleanReply trims fences and an Ultron prefix', () => {
  assert.equal(cleanReply('```\n[calm] Hello, Sir.\n```'), '[calm] Hello, Sir.');
  assert.equal(cleanReply('Ultron: [dry] Noted, Sir.'), '[dry] Noted, Sir.');
  assert.equal(cleanReply('   '), '');
});

test('friendlyBrainError maps timeout, rate limit, auth, network and empty', () => {
  const e = (m, name) => Object.assign(new Error(m), name ? { name } : {});
  assert.equal(friendlyBrainError(e('The operation was aborted due to timeout', 'TimeoutError')).code, 'timeout');
  assert.equal(friendlyBrainError(e('429 Too Many Requests')).code, 'rate-limit');
  assert.equal(friendlyBrainError(e('401 Unauthorized')).code, 'auth');
  assert.equal(friendlyBrainError(e('no api key configured')).code, 'auth');
  assert.equal(friendlyBrainError(e('fetch failed')).code, 'network');
  assert.equal(friendlyBrainError(e('empty reply')).code, 'empty');
  assert.equal(friendlyBrainError(e('something odd')).code, 'error');
  for (const m of ['timeout', 'rate', 'auth', 'network', 'empty', 'error']) {
    const f = friendlyBrainError(e('x ' + (m === 'timeout' ? 'timeout' : m === 'rate' ? '429' : m === 'auth' ? '401' : m === 'network' ? 'fetch failed' : m === 'empty' ? 'empty reply' : 'odd')));
    assert.ok(f.error.length > 10);
  }
});

test('brainChat: runs the model through run(), cleans the reply, refuses empty', async () => {
  let seen = null;
  const r = await brainChat({
    text: 'what time is it',
    history: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: '[calm] Good evening, Sir.' }],
    run: async ({ system, text, signal }) => { seen = { system, text, hasSignal: !!signal }; return { text: '  [dry] Later than you think, Sir.  ', model: 'free-model' }; },
  });
  assert.equal(r.reply, '[dry] Later than you think, Sir.');
  assert.equal(r.model, 'free-model');
  assert.equal(seen.system, ULTRON_SYSTEM);
  assert.match(seen.text, /Write Ultron's next reply to Sir now/);
  assert.match(seen.text, /Sir: what time is it/);
  assert.equal(seen.hasSignal, true);

  await assert.rejects(() => brainChat({ text: 'hi', run: async () => ({ text: '   ' }) }), /empty reply/);
});

test('fishTts: sends the exact /v1/tts request and returns mp3 bytes', async () => {
  let call = null;
  const fetchImpl = async (url, init) => {
    call = { url, init, body: JSON.parse(init.body) };
    return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
  };
  const r = await fishTts({ text: '[laughing] Hello, Sir.', key: 'k-test', model: 's2.1-pro', speed: 1.1, fetchImpl });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.audio], [1, 2, 3, 4]);
  assert.equal(r.mime, 'audio/mpeg');
  assert.equal(call.url, FISH_TTS_URL);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.Authorization, 'Bearer k-test');
  assert.equal(call.init.headers.model, 's2.1-pro');
  assert.equal(call.init.headers['Content-Type'], 'application/json');
  assert.equal(call.body.reference_id, FISH_VOICE);
  assert.equal(call.body.format, 'mp3');
  assert.equal(call.body.mp3_bitrate, 128);
  assert.equal(call.body.latency, 'balanced');
  assert.equal(call.body.normalize, true);
  assert.equal(call.body.prosody.speed, 1.1);
  assert.equal(call.body.text, '[laughing] Hello, Sir.');
});

test('fishTts: 401, 402, 429, network and missing key are mapped, never thrown', async () => {
  const resp = (status) => async () => new Response('no', { status });
  const a = await fishTts({ text: 'hi', key: 'bad', fetchImpl: resp(401) });
  assert.deepEqual([a.ok, a.status, a.code], [false, 401, 'auth']);
  const b = await fishTts({ text: 'hi', key: 'k', fetchImpl: resp(402) });
  assert.deepEqual([b.ok, b.status, b.code], [false, 402, 'credit']);
  const c = await fishTts({ text: 'hi', key: 'k', fetchImpl: resp(429) });
  assert.equal(c.code, 'rate-limit');
  const d = await fishTts({ text: 'hi', key: 'k', fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { name: 'TypeError' }); } });
  assert.deepEqual([d.ok, d.code], [false, 'network']);
  let called = false;
  const e = await fishTts({ text: 'hi', key: '', fetchImpl: async () => { called = true; return new Response(''); } });
  assert.deepEqual([e.ok, e.code, called], [false, 'no-key', false]);
  const f = await fishTts({ text: '   ', key: 'k', fetchImpl: async () => { called = true; return new Response(''); } });
  assert.deepEqual([f.ok, f.code], [false, 'empty']);
  assert.equal(FISH_MODEL, 's2.1-pro');
});

test('createUltron: scripted reply skips the model; model turn returns its reply; errors are friendly', async () => {
  const sent = [];
  const send = (o) => sent.push(o);
  let ran = 0;
  const u = createUltron({
    send,
    run: async () => { ran++; return { text: '[calm] All systems nominal, Sir.', model: 'm-test' }; },
    getFishKey: async () => ['fish-key', 'own'],
    getFishVoice: () => 'voice-1',
    getFishModel: () => 's2.1-pro',
    brain: async () => ({ ok: true, model: 'm-test' }),
    fetchImpl: async () => new Response(new Uint8Array([9, 8, 7]), { status: 200 }),
  });

  await u.chat({ id: 1, text: 'take over the world', history: [] });
  assert.equal(ran, 0, 'scripted must not call the model');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'ultron');
  assert.equal(sent[0].msg.kind, 'reply');
  assert.equal(sent[0].msg.source, 'scripted');
  assert.equal(sent[0].msg.test, 'take over the world');
  assert.equal(sent[0].msg.text, replies.TAKEOVER_REPLY);

  await u.chat({ id: 2, text: 'what time is it', history: [{ role: 'user', content: 'hello' }] });
  assert.equal(ran, 1);
  const modelMsg = sent[1].msg;
  assert.equal(modelMsg.kind, 'reply');
  assert.equal(modelMsg.source, 'model');
  assert.equal(modelMsg.text, '[calm] All systems nominal, Sir.');
  assert.equal(modelMsg.model, 'm-test');

  await u.tts({ id: 3, text: 'Hello, Sir.', speed: 1.2 });
  const tts = sent[2].msg;
  assert.equal(tts.kind, 'tts');
  assert.equal(tts.ok, true);
  assert.equal(Buffer.from(tts.audio, 'base64').toString('hex'), '090807');

  await u.status();
  const st = sent[3].msg;
  assert.deepEqual([st.kind, st.fish, st.fishModel, st.brain], ['status', true, 's2.1-pro', 'm-test']);
});

test('createUltron: brain errors become friendly replies; missing fish key is a no-key answer', async () => {
  const sent = [];
  const send = (o) => sent.push(o);
  const u = createUltron({
    send,
    run: async () => { throw new Error('429 Too Many Requests'); },
    getFishKey: async () => null,
    brain: async () => ({ ok: false, note: 'no key for free-model' }),
    fetchImpl: async () => { throw new Error('must not be called'); },
  });
  await u.chat({ id: 7, text: 'what is the weather today', history: [] });
  assert.equal(sent[0].msg.kind, 'reply');
  assert.equal(sent[0].msg.code, 'rate-limit');
  assert.match(sent[0].msg.error, /rate-limited/i);

  await u.tts({ id: 8, text: 'Hi, Sir.' });
  assert.deepEqual([sent[1].msg.kind, sent[1].msg.ok, sent[1].msg.code], ['tts', false, 'no-key']);

  await u.status();
  assert.deepEqual([sent[2].msg.kind, sent[2].msg.fish, sent[2].msg.brain, sent[2].msg.brainNote], ['status', false, null, 'no key for free-model']);

  await u.chat({ id: 9, text: '   ', history: [] });
  assert.equal(sent[3].msg.code, 'empty');
});
