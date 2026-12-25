// vlink.mjs — the J.A.R.V.I.S ↔ OpenCode (V) bridge. A coding task typed into J.A.R.V.I.S runs in the
// operator's own OpenCode (V) service over its local HTTP API, and V's answer comes back as ordinary reply
// text. OpenCodeAgent has the same surface sidekick.mjs uses of gg-agent's Agent and ClaudeCodeAgent:
// prompt(content) → event stream, getMessages(), setSignal(), warm().
//
// Transport, verified against opencode-cli 2.6.6 against the live service on this machine:
//   GET  /api/info                            health + version (Basic auth, user "opencode", password from
//                                             ~/.local/state/opencode/service.json)
//   POST /api/session                         {title, location:{directory}} → {data:{id}}
//   POST /api/session/{id}/prompt             {text} → {data:{id, ...}}
//   GET  /api/session/{id}/message?order=desc&limit=50
//                                             newest page first; a message's text grows in place while the
//                                             model streams, so re-reading it IS the stream
//   POST /api/session/{id}/interrupt          stop a running turn
//
// SSE GET /api/event carries session.reasoning.delta live but (in 2.6.6) never emits session.text.*, so text
// streams by re-reading the newest message page instead: measured ~150 ms granularity, which is what the
// reply bubble needs. One local GET per poll, no auth handshake per poll.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const POLL_MS = 140;
const RUN_TIMEOUT_MS = 15 * 60_000; // one turn: V runs tools, this is the ceiling before the turn fails loudly
const START_TIMEOUT_MS = 15_000; // how long an auto-started service gets to register itself
const HEALTH_TTL_MS = 3_000;
const MAX_SEED_CHARS = 30_000;
const MAX_PAGE = 50;
const FAIL_LIMIT = 3; // consecutive poll failures before the run gives up

// ---------- discovery ----------

/** Where the running service writes its endpoint + password, newest convention first. */
export function serviceFileCandidates(env = process.env, home = os.homedir()) {
  const out = [];
  if (env.XDG_STATE_HOME) out.push(path.join(env.XDG_STATE_HOME, 'opencode', 'service.json'));
  out.push(path.join(home, '.local', 'state', 'opencode', 'service.json'));
  if (env.LOCALAPPDATA) out.push(path.join(env.LOCALAPPDATA, 'opencode', 'service.json'));
  if (env.APPDATA) out.push(path.join(env.APPDATA, 'opencode', 'service.json'));
  return out;
}

export function readServiceFile(env = process.env, home = os.homedir(), read = fs.readFileSync, exists = fs.existsSync) {
  for (const file of serviceFileCandidates(env, home)) {
    try {
      if (!exists(file)) continue;
      const svc = JSON.parse(read(file, 'utf8'));
      if (svc?.url && svc?.password) return { ...svc, file };
    } catch { /* a half-written file: try the next candidate */ }
  }
  return null;
}

/** Every opencode-cli.exe this machine could be running, newest first. */
export function cliCandidates(env = process.env, home = os.homedir()) {
  const roots = [];
  if (env.APPDATA) {
    for (const dir of safeReaddir(env.APPDATA)) {
      if (/^rune-opencode|^ai\.opencode/i.test(dir)) roots.push(path.join(env.APPDATA, dir, 'cli'));
    }
  }
  roots.push(path.join(home, '.local', 'share', 'opencode', 'cli'));
  const out = [];
  for (const root of roots) {
    for (const ver of safeReaddir(root)) {
      const exe = path.join(root, ver, 'opencode-cli.exe');
      if (safeExists(exe)) out.push(exe);
      const bin = path.join(root, ver, 'bin', 'opencode.exe');
      if (safeExists(bin)) out.push(bin);
    }
  }
  return out;
}
const safeReaddir = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const safeExists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

export function newestCli(cands = cliCandidates(), stat = (p) => fs.statSync(p)) {
  let best = null, bestMtime = -1;
  for (const c of cands) {
    try {
      const m = stat(c).mtimeMs;
      if (m > bestMtime) { bestMtime = m; best = c; }
    } catch { /* raced with an update */ }
  }
  return best;
}

const basic = (password) => `Basic ${Buffer.from(`opencode:${password}`, 'utf8').toString('base64')}`;

/** The live service, started if it is not up. Returns {url, password, version, pid, cli} or null. */
export async function opencodeRoute(options = {}) {
  const {
    start = true, timeoutMs = START_TIMEOUT_MS, fetchImpl = fetch, spawnImpl = spawn,
    env = process.env, home = os.homedir(), now = Date.now, log = () => {}, memo = globalThis.__vlinkMemo,
    read = fs.readFileSync, exists = fs.existsSync,
  } = options;
  if (memo && memo.at > now() - HEALTH_TTL_MS && memo.route) return memo.route;
  const svcFile = () => readServiceFile(env, home, read, exists);

  let route = await health(fetchImpl, svcFile());
  if (route) return remember(route, now, memo);
  if (!start) return null;

  const cli = options.cli ?? newestCli(cliCandidates(env, home));
  if (!cli) { log('vlink_start_no_cli'); return null; }
  log('vlink_start', { cli });
  try {
    spawnImpl(cli, ['serve', '--service'], { detached: true, stdio: 'ignore', windowsHide: true }).unref?.();
  } catch (e) { log('vlink_start_failed', { error: String(e?.message ?? e) }); return null; }

  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    route = await health(fetchImpl, svcFile());
    if (route) { log('vlink_started', { version: route.version, pid: route.pid }); return remember(route, now, memo); }
  }
  log('vlink_start_timeout');
  return null;
}

async function health(fetchImpl, svc) {
  if (!svc?.url || !svc?.password) return null;
  try {
    const res = await fetchImpl(`${svc.url}/api/info`, {
      headers: { authorization: basic(svc.password) },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const info = await res.json();
    return { url: svc.url, password: svc.password, version: info?.version ?? null, pid: info?.pid ?? null, cli: null, file: svc.file };
  } catch {
    return null; // service down, restarting, or the file outlived its process
  }
}
function remember(route, now, memo) {
  if (memo) { memo.route = route; memo.at = now(); }
  return route;
}

/** Status for the Integrations pane: never throws, never starts anything. */
export async function vlinkStatus(fetchImpl = fetch, svc = readServiceFile()) {
  const route = await health(fetchImpl, svc);
  return route
    ? { connected: true, url: route.url, version: route.version, pid: route.pid, cli: newestCli(cliCandidates()) }
    : { connected: false, url: svc?.url ?? null, version: null, pid: null, cli: newestCli(cliCandidates()) };
}

// ---------- client ----------

export function makeClient(route, fetchImpl = fetch) {
  const headers = () => ({ authorization: basic(route.password), 'content-type': 'application/json' });
  const call = async (method, p, body) => {
    const res = await fetchImpl(`${route.url}${p}`, {
      method, headers: headers(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* no body */ }
      throw new Error(`OpenCode ${method} ${p} → ${res.status} ${detail}`);
    }
    if (res.status === 204) return null;
    try { return await res.json(); } catch { return null; }
  };
  return {
    async info() { return (await call('GET', '/api/info'))?.data ?? null; },
    async createSession({ title, directory }) {
      const j = await call('POST', '/api/session', { title, location: { directory } });
      const id = j?.data?.id;
      if (!id) throw new Error('OpenCode create session: no id in response');
      return id;
    },
    async prompt(sessionID, text) { return call('POST', `/api/session/${sessionID}/prompt`, { text }); },
    async messages(sessionID) {
      const j = await call('GET', `/api/session/${sessionID}/message?order=desc&limit=${MAX_PAGE}`);
      return Array.isArray(j?.data) ? j.data : [];
    },
    async interrupt(sessionID) { return call('POST', `/api/session/${sessionID}/interrupt`); },
  };
}

// ---------- text shaping ----------

/** String | parts[] → the words to send. Images have no place in this bridge yet: named, not silently lost. */
export function contentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content ?? '');
  const out = [];
  for (const part of content) {
    if (part?.type === 'text') out.push(String(part.text ?? ''));
    else if (part?.type === 'image') out.push('(an attached picture was left out of this delegation)');
    else if (part != null) out.push(`(${String(part.type ?? 'attachment')} omitted)`);
  }
  return out.join('\n');
}

const roleLabel = { system: 'System', user: 'Operator', assistant: 'J.A.R.V.I.S', tool: 'Tool' };

/** The conversation as words, for the first prompt of a new V session. Newest kept, oldest dropped first. */
export function renderSeed(messages, maxChars = MAX_SEED_CHARS) {
  const entries = [];
  for (const m of messages) {
    if (m?.role === 'system') continue;
    const mine = seedEntries(m).map(([who, text]) => `${who}: ${String(text).trim()}`).filter((s) => !/:\s*$/.test(s)).join('\n\n');
    if (mine) entries.push(mine);
  }
  let start = entries.length, used = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const len = entries[i].length + 2;
    if (used + len > maxChars) break;
    used += len;
    start = i;
  }
  let kept = entries.slice(start);
  let omitted = start;
  if (!kept.length && entries.length) {
    // The newest message alone blows the budget: it still lands, trimmed, because it is the context that matters.
    kept = [entries.at(-1).slice(0, Math.max(0, maxChars))];
    omitted = entries.length - 1;
  }
  const head = omitted ? `(${omitted} earlier messages omitted)\n\n` : '';
  return head + kept.join('\n\n');
}
function seedEntries(m) {
  const label = roleLabel[m.role] ?? m.role;
  if (typeof m.content === 'string') return [[label, m.content]];
  const out = [], said = [];
  const flush = () => { if (said.length) out.push([label, said.join('\n')]); said.length = 0; };
  for (const p of m.content ?? []) {
    if (p?.type === 'text') said.push(p.text);
    else if (p?.type === 'image') said.push('(picture)');
    else if (p?.type === 'tool_call') { flush(); out.push(['Tool use', `${p.name} ${JSON.stringify(p.args ?? {})}`]); }
    else if (p?.type === 'tool_result') { flush(); out.push([p.isError ? 'Tool error' : 'Tool result', contentToText(p.content)]); }
  }
  flush();
  return out;
}

export const delegationHeader = (dir) =>
  `[J.A.R.V.I.S delegation] The operator's task, relayed by the J.A.R.V.I.S desktop app. Work directory: ${dir}. `
  + 'Your reply is shown to them as it arrives, so lead with the answer itself.';

/** First prompt of a fresh session: framing + whatever conversation came before it. */
export function frameFirst(userText, seed, dir) {
  const head = delegationHeader(dir);
  const block = seed ? `\n\n<conversation_so_far>\n${seed}\n</conversation_so_far>` : '';
  return `${head}${block}\n\n<task>\n${userText}\n</task>`;
}

/** The channel signature is transport, not content: the bubble shows the answer, not the header lines. */
export function stripCarrierFraming(text) {
  const lines = String(text ?? '').split('\n').filter((l) => !/^\s*\[÷\]/.test(l));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  return lines.join('\n');
}

const titleFor = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 60) || 'J.A.R.V.I.S delegation';

// ---------- event channel ----------

class Channel {
  #items = []; #waiter; #closed = false; #failed;
  #resolve; #reject;
  #done = new Promise((res, rej) => { this.#resolve = res; this.#reject = rej; });
  constructor() { this.#done.catch(() => {}); } // the completion signal is always handled; errors surface through then()
  push(x) { if (this.#closed) return; this.#items.push(x); this.#waiter?.(); }
  end(error) {
    if (this.#closed) return;
    this.#failed = error ?? null;
    this.#closed = true;
    this.#waiter?.();
    if (error) this.#reject(error); else this.#resolve();
  }
  /** Resolves when the run ends, rejects when it fails — and never touches the queue, so a claimed
   *  iterator keeps every event (agentEvents() claims first, then attaches this to swallow a rejection). */
  done() { return this.#done; }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.#items.length) yield this.#items.shift();
      if (this.#closed) {
        if (this.#failed) throw this.#failed;
        return;
      }
      await new Promise((r) => (this.#waiter = r));
      this.#waiter = undefined;
    }
  }
}

const STOP_REASONS = { stop: 'end_turn', 'tool-calls': 'tool_use', length: 'max_tokens', 'content-filter': 'refusal', error: 'error', unknown: 'end_turn' };

/** A run's view of one assistant message: tool parts already announced, so each start/end fires once. */
class Track {
  tools = new Set();
}

// ---------- agent ----------

/**
 * options: route ({url,password}|null → discovered), client (test seam), cwd, system, priorMessages, signal,
 * resume ({sessionId}|null), onResume(state), maxSeedChars, fetch, now, log.
 */
export class OpenCodeAgent {
  #running = false;
  #turn = 0;
  #sessionP = null; // one createSession in flight, so warm() and prompt() share it
  #totalUsage = { inputTokens: 0, outputTokens: 0 };

  constructor(options = {}) {
    this.options = options;
    this.messages = [
      ...(options.system ? [{ role: 'system', content: options.system }] : []),
      ...(options.priorMessages ?? []),
    ];
    this.sessionId = options.resume?.sessionId ?? null;
    this.prefix = null; // framing + seeded history, consumed by the first prompt of a new session
    this.tracks = new Map(); // assistant message id → Track, for this run only
  }

  getMessages() { return [...this.messages]; }
  setSignal(signal) { this.options = { ...this.options, signal }; }

  /** OpenCode starts fast and the session is cheap: nothing to pre-warm but the session itself. */
  warm() {
    if (this.#running || this.sessionId) return;
    this.#ensureSession().catch(() => {});
  }

  async #client() {
    const o = this.options;
    const route = o.route ?? await opencodeRoute({ fetchImpl: o.fetch, log: o.log });
    if (!route) throw new Error("OpenCode (V) isn't running and couldn't be started. Open OpenCode, then ask again.");
    return o.client ?? makeClient(route, o.fetch);
  }

  /** One session per conversation, created at most once even if warm() and prompt() race. */
  #ensureSession() {
    if (this.sessionId) return Promise.resolve();
    if (!this.#sessionP) {
      this.#sessionP = (async () => {
        const client = await this.#client();
        if (this.sessionId) return;
        const dir = this.options.cwd ?? os.homedir();
        const seed = renderSeed(this.messages.slice(0, -1), this.options.maxSeedChars ?? MAX_SEED_CHARS);
        this.sessionId = await client.createSession({ title: titleFor(this.messages.at(-1)?.content ?? 'delegation'), directory: dir });
        // Header + history only; the task text rides the prompt itself.
        this.prefix = seed ? `${delegationHeader(dir)}\n\n<conversation_so_far>\n${seed}\n</conversation_so_far>` : delegationHeader(dir);
        this.options.onResume?.({ sessionId: this.sessionId });
      })().catch((e) => { this.#sessionP = null; throw e; });
    }
    return this.#sessionP;
  }

  prompt(content) {
    if (this.#running) throw new Error('Agent is already running');
    this.#running = true;
    const text = contentToText(content);
    this.messages.push({ role: 'user', content: text });
    const channel = new Channel();
    const gen = this.#run(text);
    // Consume the generator into the channel so prompt() returns immediately, like AgentStream does.
    (async () => {
      try {
        for await (const ev of gen) channel.push(ev);
        channel.end();
      } catch (error) {
        channel.end(error instanceof Error ? error : new Error(String(error)));
      } finally {
        this.#running = false;
      }
    })();
    return {
      [Symbol.asyncIterator]: () => channel[Symbol.asyncIterator](),
      // Completion only — resolving on finish, rejecting on failure, never draining the queue: agentEvents()
      // claims the iterator first, and a second consumer would split the events with it.
      then: (onFulfilled, onRejected) => channel.done().then(onFulfilled, onRejected),
    };
  }

  async *#run(userText) {
    const o = this.options;
    const started = (o.now ?? Date.now)();
    const client = await this.#client();
    await this.#ensureSession();
    const sessionID = this.sessionId;
    const body = this.prefix ? `${this.prefix}\n\n<task>\n${userText}\n</task>` : userText;
    this.prefix = null;
    this.tracks = new Map();

    const baseline = new Set((await client.messages(sessionID)).map((m) => m.id));
    await client.prompt(sessionID, body);

    let failures = 0, lastUsage = null, finish = null, assistantError = null;
    const seenText = new Map(); // `${msgId}#${index}` → length emitted
    const toolDone = new Set();

    for (;;) {
      if (o.signal?.aborted) {
        await client.interrupt(sessionID).catch(() => {});
        return; // sidekick sees controller.signal.aborted and treats the turn as stopped
      }
      let page;
      try {
        page = await client.messages(sessionID);
        failures = 0;
      } catch (error) {
        if (++failures >= FAIL_LIMIT) throw error;
        await sleep(POLL_MS);
        continue;
      }

      let idle = null;
      for (const msg of page) {
        if (baseline.has(msg.id)) continue;
        if (msg.type === 'assistant') {
          const track = this.#track(msg.id);
          for (let i = 0; i < (msg.content ?? []).length; i++) {
            const part = msg.content[i];
            const key = `${msg.id}#${i}`;
            if (part.type === 'text' || part.type === 'reasoning') {
              const full = String(part.text ?? '');
              const seen = seenText.get(key) ?? 0;
              const delta = full.length >= seen ? full.slice(seen) : full; // a rewritten part restarts at 0
              if (delta) {
                seenText.set(key, full.length);
                yield part.type === 'text' ? { type: 'text_delta', text: delta } : { type: 'thinking_delta', text: delta };
              }
            } else if (part.type === 'tool') {
              const state = part.state ?? {};
              if (!track.tools.has(key)) {
                track.tools.add(key);
                yield { type: 'tool_call_start', toolCallId: String(part.id ?? key), name: String(part.name ?? 'tool'), args: state.input ?? {} };
              }
              if ((state.status === 'completed' || state.status === 'error') && !toolDone.has(key)) {
                toolDone.add(key);
                const t = part.time ?? {};
                yield {
                  type: 'tool_call_end',
                  toolCallId: String(part.id ?? key),
                  result: toolResultText(state),
                  isError: state.status === 'error',
                  durationMs: t.completed && t.created ? t.completed - t.created : 0,
                };
              }
            }
          }
          lastUsage = msg.tokens ?? lastUsage;
          finish = msg.finish ?? finish;
          if (msg.error?.message) assistantError = msg.error.message;
          track.touched = true;
        } else if (msg.type === 'idle') {
          idle = msg;
        }
      }

      if (idle) {
        if (idle.outcome === 'failed') throw new Error(idle.error?.message || assistantError || 'OpenCode run failed.');
        const usage = lastUsage ?? {};
        const ev = {
          type: 'turn_end',
          turn: ++this.#turn,
          stopReason: STOP_REASONS[finish ?? 'unknown'] ?? 'end_turn',
          usage: {
            inputTokens: usage.input ?? 0,
            outputTokens: usage.output ?? 0,
            reasoningTokens: usage.reasoning ?? 0,
            cacheRead: usage.cache?.read ?? 0,
            cacheWrite: usage.cache?.write ?? 0,
          },
          timing: { startedAt: started, completedAt: (o.now ?? Date.now)() },
        };
        this.#totalUsage.inputTokens += ev.usage.inputTokens;
        this.#totalUsage.outputTokens += ev.usage.outputTokens;
        yield ev;
        yield { type: 'agent_done', totalTurns: this.#turn, totalUsage: { ...this.#totalUsage } };
        return;
      }
      if ((o.now ?? Date.now)() - started > RUN_TIMEOUT_MS) throw new Error('OpenCode run timed out.');
      await sleep(POLL_MS);
    }
  }

  #track(id) {
    let t = this.tracks.get(id);
    if (!t) { t = new Track(); this.tracks.set(id, t); }
    return t;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toolResultText(state) {
  const parts = state.content ?? [];
  const out = [];
  for (const c of parts) {
    if (c?.type === 'text') out.push(String(c.text ?? ''));
    else if (c) out.push(`(${c.type ?? 'content'})`);
  }
  if (!out.length && state.error?.message) out.push(String(state.error.message));
  return out.join('\n').slice(0, 4000);
}
