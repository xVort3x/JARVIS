// ULTRON — the server side of the /ultron page. Runs in the sidecar only; the page never sees a key.
//
//   chat   : scripted replies first (shared matcher, showcase/ultron/ultron-replies.js), then the brain.
//   tts    : Fish Audio REST  POST https://api.fish.audio/v1/tts  -> mp3, base64 back to the page.
//   status : whether Fish has a key and which brain the model answers on.
//
// Every function takes its dependencies, so test/ultron.test.mjs runs the whole thing on fakes with no network.
import replies from '../../ultron/ultron-replies.js';
import { ULTRON_SYSTEM, buildChat, cleanReply } from './ultron-prompt.mjs';

export const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
export const FISH_VOICE = 'e13fa398a7f445a685316a3de6089ce7'; // the JARVIS voice (LOOKS in sidekick.mjs)
export const FISH_MODEL = 's2.1-pro';
export const CHAT_TIMEOUT_MS = 30_000;
export const TTS_TIMEOUT_MS = 25_000;

export { replies, buildChat, cleanReply, ULTRON_SYSTEM };

/** The scripted reply for a question, or null. Same matcher the page's test matrix displays. */
export function scriptedReply(text) {
  return replies.match(text);
}

/** Plain-English text for a brain failure (auth, rate limit, timeout, network, empty). */
export function friendlyBrainError(e) {
  const raw = String(e?.message ?? e ?? '');
  const lower = raw.toLowerCase();
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timeout|timed out|aborted/.test(lower)) {
    return { code: 'timeout', error: 'The brain took too long to answer. Try again.' };
  }
  if (/\b429\b|rate.?limit|too many requests|quota/.test(lower)) {
    return { code: 'rate-limit', error: 'The brain is rate-limited right now. Give it a minute and try again.' };
  }
  if (/\b401\b|\b403\b|unauthor|invalid api key|invalid key|no api key|no key|not signed|missing.*key|api key.*missing/.test(lower)) {
    return { code: 'auth', error: 'The brain isn’t signed in. Connect a free API key (NVIDIA or OpenRouter) on the Model page, then try again.' };
  }
  if (/empty reply|empty response/.test(lower)) {
    return { code: 'empty', error: 'The brain didn’t answer that one. Try rephrasing it in a sentence or two.' };
  }
  if (/fetch failed|econnrefused|econnreset|enotfound|network|socket|dns|getaddrinfo/.test(lower)) {
    return { code: 'network', error: 'Couldn’t reach the brain. Check the internet connection and try again.' };
  }
  return { code: 'error', error: 'The brain hit an error. Try again in a moment.' };
}

/**
 * One chat turn on the brain. `run({ system, text, signal })` resolves { text, model }.
 * Returns { source: 'model', reply, model } or throws (caller maps with friendlyBrainError).
 */
export async function brainChat({ text, history = [], run, system = ULTRON_SYSTEM, timeoutMs = CHAT_TIMEOUT_MS, signal }) {
  const built = buildChat({ text, history, system });
  const signalAny = signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs);
  const r = await run({ system: built.system, text: built.prompt, signal: signalAny });
  const reply = cleanReply(r?.text);
  if (!reply) { const e = new Error('empty reply'); throw e; }
  return { source: 'model', reply, model: r?.model || null, kept: built.kept, chars: built.chars };
}

/**
 * Fish Audio REST text-to-speech: POST /v1/tts with the mp3 body the operator specified.
 * Returns { ok: true, audio: Uint8Array, mime, model } or { ok: false, status?, code, error }.
 * Never throws: 401 -> bad key, 402 -> out of credit, everything else -> a code the page can fall back on.
 */
export async function fishTts({ text, key, voice = FISH_VOICE, model = FISH_MODEL, speed = 1, fetchImpl = fetch, url = FISH_TTS_URL, timeoutMs = TTS_TIMEOUT_MS } = {}) {
  const body = String(text ?? '').trim().slice(0, 4000);
  if (!body) return { ok: false, code: 'empty', error: 'Nothing to say.' };
  if (!key) return { ok: false, code: 'no-key', error: 'No Fish Audio key saved.' };
  const sp = Math.min(1.5, Math.max(0.75, Number(speed) || 1));
  const payload = {
    text: body,
    reference_id: voice,
    format: 'mp3',
    mp3_bitrate: 128,
    latency: 'balanced',
    normalize: true,
    prosody: { speed: Number(sp.toFixed(2)) },
  };
  let r;
  try {
    r = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        model: String(model),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const t = e?.name === 'TimeoutError' || /timeout/i.test(String(e?.message ?? ''));
    return { ok: false, code: t ? 'timeout' : 'network', error: t ? 'Fish Audio took too long to answer.' : 'Couldn’t reach Fish Audio.' };
  }
  if (r.status === 401 || r.status === 403) return { ok: false, status: 401, code: 'auth', error: 'Fish Audio rejected the saved key.' };
  if (r.status === 402) return { ok: false, status: 402, code: 'credit', error: 'Fish Audio account is out of credit.' };
  if (r.status === 429) return { ok: false, status: 429, code: 'rate-limit', error: 'Fish Audio is rate-limiting right now.' };
  if (!r.ok) return { ok: false, status: r.status, code: 'http', error: `Fish Audio returned ${r.status}.` };
  let bytes;
  try {
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch {
    return { ok: false, code: 'read', error: 'Couldn’t read the Fish Audio reply.' };
  }
  if (!bytes.length) return { ok: false, code: 'empty', error: 'Fish Audio returned no audio.' };
  return { ok: true, audio: bytes, mime: 'audio/mpeg', model: String(model) };
}

/**
 * Wire the page's three sidecar messages. `send` writes one JSON line to stdout; `run` is oneShot on the side
 * route with low-latency thinking off; `getFishKey` resolves the secret (never sent to the page).
 */
export function createUltron({ send, run, getFishKey, getFishVoice = () => FISH_VOICE, getFishModel = () => FISH_MODEL, brain = null, fetchImpl = fetch } = {}) {
  const out = (msg) => { try { send({ type: 'ultron', msg }); } catch { /* stdout closed */ } };

  async function chat({ id, text, history }) {
    const t = String(text ?? '').trim().slice(0, 4000);
    if (!t) { out({ kind: 'reply', id, error: 'Say something first.', code: 'empty' }); return; }
    const hit = scriptedReply(t);
    if (hit) {
      out({ kind: 'reply', id, source: 'scripted', text: hit.reply, test: hit.test, scriptedId: hit.id });
      return;
    }
    try {
      const r = await brainChat({ text: t, history, run });
      out({ kind: 'reply', id, source: 'model', text: r.reply, model: r.model });
    } catch (e) {
      const f = friendlyBrainError(e);
      out({ kind: 'reply', id, error: f.error, code: f.code });
    }
  }

  async function tts({ id, text, speed }) {
    let key = null;
    try {
      const k = await getFishKey?.();
      key = Array.isArray(k) ? k[0] : k;
    } catch { key = null; }
    const r = await fishTts({ text, key, voice: getFishVoice(), model: getFishModel(), speed, fetchImpl });
    if (!r.ok) {
      out({ kind: 'tts', id, ok: false, status: r.status ?? null, code: r.code, error: r.error });
      return;
    }
    out({ kind: 'tts', id, ok: true, mime: r.mime, model: r.model, audio: Buffer.from(r.audio).toString('base64') });
  }

  async function status() {
    let fish = false;
    try {
      const k = await getFishKey?.();
      fish = !!(Array.isArray(k) ? k[0] : k);
    } catch { fish = false; }
    let brainName = null, brainNote = null;
    try {
      const b = typeof brain === 'function' ? await brain() : brain;
      if (b && b.ok) brainName = b.model || 'connected';
      else brainNote = b?.note || 'not connected';
    } catch (e) {
      brainNote = friendlyBrainError(e).error;
    }
    out({ kind: 'status', fish, fishModel: fish ? getFishModel() : null, brain: brainName, brainNote });
  }

  return { chat, tts, status };
}
