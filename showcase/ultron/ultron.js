// ULTRON — page logic. The orb, the voice in/out, the transcript, the settings drawer, the scripted-test matrix.
// Brain + Fish Audio run in the sidecar (keys never reach this page): chat -> {type:'ultron_chat'}, voice ->
// {type:'ultron_tts'}, status -> {type:'ultron_status'}; the sidecar answers through window.__ultron({kind,...}).
// Without the Tauri bridge (opening the file directly) scripted replies still answer, so the page is testable.
(() => {
  'use strict';

  const R = window.UltronReplies;
  const bridge = window.__TAURI__?.core?.invoke || null;
  const $ = (id) => document.getElementById(id);

  const orb = $('orbScene'), orbTilt = $('orbTilt');
  const statePill = $('statePill'), stateText = $('stateText');
  const muteBtn = $('muteBtn'), gearBtn = $('gearBtn'), settings = $('settings'), closeSet = $('closeSet');
  const speed = $('speed'), speedVal = $('speedVal'), muteChk = $('muteChk');
  const fishState = $('fishState'), brainState = $('brainState'), srState = $('srState');
  const matrixEl = $('matrix'), probesEl = $('probes'), matrixCount = $('matrixCount'), matrixNow = $('matrixNow');
  const matchLine = $('matchLine'), caption = $('caption'), log = $('log'), logEmpty = $('logEmpty');
  const micBtn = $('micBtn'), voiceBtn = $('voiceBtn'), interruptBtn = $('interruptBtn');
  const form = $('form'), ask = $('ask'), toastEl = $('toast');

  // ---------------------------------------------------------------- persisted preferences
  const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* storage off: keep in memory */ } };
  const clampSpeed = (n) => { const x = Number(n); return Number.isFinite(x) ? Math.min(1.5, Math.max(0.75, Math.round(x * 20) / 20)) : 1.1; };

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  const S = {
    phase: 'idle',
    muted: read('ultron.mute', '0') === '1',
    speed: clampSpeed(read('ultron.speed', '1.1')),
    voiceMode: false,
    speaking: false,
    turn: 0,
    idc: 0,
    history: [],          // last 24 turns, model-shaped {role, content}
    chatWait: new Map(),  // id -> { resolve?, timer }
    ttsWait: new Map(),   // id -> { resolve, timer }
    recog: null,
    recogActive: false,
    recogFinal: '',
    recogError: null,
    audioCtx: null,
    analyser: null,
    source: null,
    stopSpeech: null,
    lastBot: null,
    relistenTimer: null,
    toastTimer: null,
  };
  window.__ultronState = S; // read by the verification harness only

  // ---------------------------------------------------------------- small UI helpers
  function toast(text, warn = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('warn', !!warn);
    toastEl.hidden = false;
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => { toastEl.hidden = true; }, warn ? 6500 : 3600);
  }

  function setPhase(p) {
    S.phase = p;
    orb.dataset.state = p;
    statePill.dataset.state = p;
    stateText.textContent = p;
    interruptBtn.hidden = p !== 'speaking';
    caption.textContent =
      p === 'idle' ? (S.voiceMode ? 'voice mode on — speak, or press Esc to end it' : 'say something, or press the mic')
      : p === 'listening' ? 'listening…'
      : p === 'thinking' ? 'thinking…'
      : 'speaking — click the orb or press Esc to interrupt';
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // Screen text: Fish's <angle> cues stripped, [delivery] tags kept and lit as signals.
  function renderSpeech(el, raw) {
    const shown = R.visibleText(raw);
    const html = esc(shown).replace(/\[([^\[\]\n]{1,32})\]/g, '<span class="u-tag">[$1]</span>');
    el.innerHTML = html.replace(/\n/g, '<br>');
  }

  function addMsg(kind, raw) {
    logEmpty.hidden = true;
    const li = document.createElement('li');
    li.className = `u-msg ${kind}`;
    if (kind === 'bot') renderSpeech(li, raw);
    else li.textContent = raw;
    log.append(li);
    log.scrollTop = log.scrollHeight;
    return li;
  }

  function addChip(el, text, cls = '') {
    let meta = el.querySelector('.u-msg-meta');
    if (!meta) { meta = document.createElement('div'); meta.className = 'u-msg-meta'; el.append(meta); }
    const chip = document.createElement('span');
    chip.className = `u-chip ${cls}`.trim();
    chip.textContent = text;
    meta.append(chip);
  }

  // ---------------------------------------------------------------- the level ref (0..1 -> CSS var every frame)
  const timeBuf = new Uint8Array(256);
  let levelNow = 0;

  function audioLevel() {
    const an = S.analyser;
    if (!an) return 0;
    an.getByteTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) { const v = (timeBuf[i] - 128) / 128; sum += v * v; }
    const rms = Math.sqrt(sum / timeBuf.length);
    return Math.min(1, rms * 3.2);
  }

  function frame(ts) {
    let target;
    if (S.phase === 'speaking') {
      target = S.analyser ? audioLevel() : (0.34 + 0.26 * Math.abs(Math.sin(ts / 190)) + 0.1 * Math.sin(ts / 71));
    } else if (S.phase === 'listening') {
      target = 0.18 + 0.10 * Math.sin(ts / 230) + 0.05 * Math.sin(ts / 97);
    } else if (S.phase === 'thinking') {
      target = 0.30 + 0.18 * Math.abs(Math.sin(ts / 150));
    } else {
      target = 0.06 + 0.04 * Math.sin(ts / 1100);
    }
    levelNow += (target - levelNow) * 0.18;
    orb.style.setProperty('--level', levelNow.toFixed(3));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- settings: mute + speed
  function paintMute() {
    muteBtn.setAttribute('aria-pressed', String(S.muted));
    muteChk.setAttribute('aria-checked', String(S.muted));
    muteBtn.title = S.muted ? 'Unmute voice (M)' : 'Mute voice (M)';
  }
  function setMuted(on) {
    S.muted = !!on;
    write('ultron.mute', S.muted ? '1' : '0');
    paintMute();
    if (S.muted && S.speaking) interrupt('muted');
  }
  function setSpeed(v) {
    S.speed = clampSpeed(v);
    speed.value = String(S.speed);
    speedVal.textContent = `${S.speed.toFixed(2)}×`;
    write('ultron.speed', S.speed);
  }
  muteBtn.addEventListener('click', () => setMuted(!S.muted));
  muteChk.addEventListener('click', () => setMuted(!S.muted));
  speed.addEventListener('input', () => setSpeed(speed.value));
  paintMute();
  setSpeed(S.speed);

  // ---------------------------------------------------------------- settings drawer
  function setDrawer(open) {
    settings.classList.toggle('open', open);
    settings.setAttribute('aria-hidden', String(!open));
    gearBtn.setAttribute('aria-pressed', String(open));
    if (open) speed.focus({ preventScroll: true });
  }
  gearBtn.addEventListener('click', () => setDrawer(!settings.classList.contains('open')));
  closeSet.addEventListener('click', () => setDrawer(false));

  // ---------------------------------------------------------------- the scripted-test matrix
  function paintMatrix(text) {
    const m = R.matrix(text);
    const q = String(text || '').trim();
    matrixCount.textContent = `${R.TESTS.length} tests · ${R.PROBES.length} probes`;

    matrixEl.replaceChildren(...m.tests.map((t) => {
      const li = document.createElement('li');
      li.className = t.matched ? 'hit' : 'miss';
      if (q) li.dataset.probe = '1';
      const label = document.createElement('span'); label.textContent = `“${t.test}”`;
      const flag = document.createElement('b'); flag.textContent = t.matched ? 'matches' : 'no match';
      li.append(label, flag);
      return li;
    }));

    const norm = R.normalize(q);
    probesEl.replaceChildren(...m.probes.map((p) => {
      const pn = R.normalize(p.test);
      const on = !!norm && (norm === pn || (` ${norm} `).includes(` ${pn} `));
      const li = document.createElement('li');
      li.className = on ? 'hit' : '';
      const label = document.createElement('span'); label.textContent = `“${p.test}”`;
      const flag = document.createElement('b'); flag.textContent = on ? 'to brain' : 'probe';
      li.append(label, flag);
      return li;
    }));

    if (!norm) {
      matrixNow.textContent = 'Type a question to see which tests match.';
      matchLine.textContent = '';
      matchLine.classList.remove('hit');
    } else if (m.hit) {
      const hit = R.SCRIPTED.find((e) => e.id === m.hit);
      matrixNow.textContent = `Matches the scripted test “${hit.test}” — answered without a model call.`;
      matchLine.textContent = `scripted · test “${hit.test}”`;
      matchLine.classList.add('hit');
    } else {
      const probe = m.probes.find((p) => { const pn = R.normalize(p.test); return norm === pn || (` ${norm} `).includes(` ${pn} `); });
      matrixNow.textContent = probe
        ? `No scripted test matches — “${probe.test}” falls through to the brain.`
        : 'No scripted test matches — this question goes to the brain.';
      matchLine.textContent = 'no scripted match → brain';
      matchLine.classList.remove('hit');
    }
  }
  ask.addEventListener('input', () => paintMatrix(ask.value));

  // ---------------------------------------------------------------- audio: unlock, decode, play
  function ensureAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!S.audioCtx) { try { S.audioCtx = new AC(); } catch { return null; } }
    if (S.audioCtx.state === 'suspended') S.audioCtx.resume().catch(() => {});
    return S.audioCtx;
  }
  const unlock = () => ensureAudio();
  addEventListener('pointerdown', unlock, { once: true, capture: true });
  addEventListener('keydown', unlock, { once: true, capture: true });

  function decodeB64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  async function playMp3(b64) {
    const ctx = ensureAudio();
    if (!ctx) throw new Error('no audio context');
    const buf = await ctx.decodeAudioData(decodeB64(b64));
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      an.smoothingTimeConstant = 0.72;
      src.connect(an); an.connect(ctx.destination);
      S.analyser = an; S.source = src;
      let done = false;
      const finish = (interrupted) => {
        if (done) return;
        done = true;
        if (S.source === src) { S.source = null; S.analyser = null; }
        try { src.disconnect(); an.disconnect(); } catch { /* already gone */ }
        resolve({ interrupted });
      };
      src.onended = () => finish(false);
      S.stopSpeech = () => { try { src.stop(); } catch { /* not started */ } finish(true); };
      src.start();
    });
  }

  // Browser fallback voice: the spoken text keeps neither <angle> cues nor [delivery] tags.
  function browserSay(raw) {
    const text = R.visibleText(raw).replace(/\[[^\[\]\n]{1,32}\]\s*/g, '').replace(/\s+/g, ' ').trim();
    return new Promise((resolve) => {
      const ss = window.speechSynthesis;
      if (!ss || !window.SpeechSynthesisUtterance || !text) { resolve({ interrupted: false, unavailable: true }); return; }
      try { ss.cancel(); } catch { /* nothing queued */ }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = S.speed;
      u.pitch = 0.82;
      const voices = ss.getVoices?.() || [];
      const pick = voices.find((v) => /en[-_]US/i.test(v.lang) && /google|natural|guy|david|ryan|christopher/i.test(v.name)) || voices.find((v) => /^en/i.test(v.lang));
      if (pick) u.voice = pick;
      let done = false;
      const finish = (interrupted) => { if (done) return; done = true; clearInterval(poll); resolve({ interrupted }); };
      const poll = setInterval(() => { if (!ss.speaking && !ss.pending && !done) finish(false); }, 300);
      u.onend = () => finish(false);
      u.onerror = () => finish(false);
      S.stopSpeech = () => { try { ss.cancel(); } catch { /* nothing queued */ } finish(true); };
      ss.speak(u);
    });
  }

  // ---------------------------------------------------------------- speech in (Web Speech API)
  function micProblem(err) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      if (window.isSecureContext === false) return 'The page can’t use the microphone because it isn’t served from the app (secure context). Open ULTRON from J.A.R.V.I.S, not a file.';
      return 'The microphone is blocked. Allow microphone access for J.A.R.V.I.S in Windows Settings → Privacy & security → Microphone (and in your browser), then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Plug one in and try again.';
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'The microphone is busy in another app. Close whatever is using it and try again.';
    return `The microphone couldn’t start (${name || 'unknown error'}). Try again.`;
  }

  async function checkMic() {
    if (!navigator.mediaDevices?.getUserMedia) return { ok: true };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return { ok: true };
    } catch (e) { return { ok: false, text: micProblem(e) }; }
  }

  function recogProblem(code) {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Speech recognition was blocked. Allow microphone access for J.A.R.V.I.S (Windows Settings → Privacy & security → Microphone), then try again. Type your question if it stays blocked.';
      case 'audio-capture':
        return 'No microphone was found. Plug one in and try again.';
      case 'network':
        return 'Speech recognition couldn’t reach its service. Check your internet connection, or type your question instead.';
      case 'language-not-supported':
        return 'Speech recognition doesn’t support English on this machine. Type your question instead.';
      case 'no-speech':
        return 'I didn’t catch anything. Try again.';
      default:
        return `Speech recognition stopped (${code}). Try again, or type your question.`;
    }
  }

  function stopListening() {
    if (S.recog) { try { S.recog.abort(); } catch { /* already stopped */ } }
  }

  async function listen() {
    if (!SR) {
      toast('This window can’t listen to speech (Web Speech API isn’t available here). Type your question instead.', true);
      return;
    }
    if (S.recogActive) return;
    setPhase('listening');
    const chk = await checkMic();
    if (!chk.ok) {
      toast(chk.text, true);
      setPhase('idle');
      if (S.voiceMode) endVoiceMode(true);
      return;
    }
    if (S.phase !== 'listening' && !S.voiceMode) return; // a newer action took over while the mic check ran

    let rec;
    try { rec = new SR(); } catch (e) { toast(recogProblem(String(e?.message || e)), true); setPhase('idle'); return; }
    rec.lang = 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    S.recog = rec;
    S.recogActive = true;
    S.recogFinal = '';
    S.recogError = null;

    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) S.recogFinal += r[0].transcript;
        else interim += r[0].transcript;
      }
      ask.value = (S.recogFinal + interim).slice(0, 4000);
      paintMatrix(ask.value);
    };
    rec.onerror = (ev) => { S.recogError = ev.error || 'error'; };
    rec.onend = () => {
      S.recogActive = false;
      S.recog = null;
      micBtn.setAttribute('aria-pressed', 'false');
      const text = S.recogFinal.trim();
      const code = S.recogError;
      S.recogFinal = ''; S.recogError = null;
      if (text) {
        ask.value = '';
        if (S.voiceMode && /\bend voice mode\b/i.test(text)) { endVoiceMode(); return; }
        submit(text);
        return;
      }
      if (code && code !== 'aborted') {
        toast(recogProblem(code), code !== 'no-speech');
        if (S.phase === 'listening') setPhase('idle');
        if (S.voiceMode && code === 'no-speech') scheduleListen(500);
        else if (S.voiceMode) endVoiceMode(true);
        return;
      }
      if (S.phase === 'listening') setPhase('idle');
      if (S.voiceMode) scheduleListen(320);
    };

    micBtn.setAttribute('aria-pressed', 'true');
    try { rec.start(); } catch (e) {
      S.recogActive = false; S.recog = null; micBtn.setAttribute('aria-pressed', 'false');
      toast(recogProblem(String(e?.message || e)), true);
      setPhase('idle');
    }
  }

  function scheduleListen(delay = 320) {
    clearTimeout(S.relistenTimer);
    S.relistenTimer = setTimeout(() => {
      if (S.voiceMode && !S.speaking && !S.recogActive && S.phase === 'idle') listen();
    }, delay);
  }

  // ---------------------------------------------------------------- voice mode
  function startVoiceMode() {
    S.voiceMode = true;
    voiceBtn.setAttribute('aria-pressed', 'true');
    ensureAudio();
    toast('Voice mode on. Say “end voice mode” or press Esc to stop.');
    setPhase('listening');
    listen();
  }
  function endVoiceMode(quiet = false) {
    S.voiceMode = false;
    voiceBtn.setAttribute('aria-pressed', 'false');
    clearTimeout(S.relistenTimer);
    stopListening();
    if (!quiet) toast('Voice mode off.');
    if (!S.speaking && S.phase !== 'idle') setPhase('idle');
    else if (S.phase === 'idle') setPhase('idle');
  }
  micBtn.addEventListener('click', () => {
    if (S.recogActive) { stopListening(); return; }
    if (S.speaking) interrupt('mic');
    setPhase('listening');
    listen();
  });
  voiceBtn.addEventListener('click', () => { if (S.voiceMode) endVoiceMode(); else startVoiceMode(); });

  // ---------------------------------------------------------------- interrupt
  function interrupt(why = 'interrupt') {
    if (!S.speaking) return false;
    S.turn += 1; // a later step of the interrupted delivery sees the stale turn and stops
    const stop = S.stopSpeech; S.stopSpeech = null;
    try { stop?.(); } catch { /* already stopped */ }
    try { window.speechSynthesis?.cancel(); } catch { /* no synth */ }
    S.speaking = false;
    S.analyser = null; S.source = null;
    if (S.lastBot) S.lastBot.classList.add('interrupted');
    setPhase('idle');
    if (S.voiceMode) scheduleListen(360);
    if (why !== 'muted') toast('Interrupted.');
    return true;
  }
  interruptBtn.addEventListener('click', () => interrupt());
  orb.addEventListener('click', () => interrupt());
  orb.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); interrupt(); } });

  // ---------------------------------------------------------------- chat: send, receive, speak
  function submit(text) {
    const t = String(text || '').trim().slice(0, 4000);
    if (!t) return;
    if (S.speaking) interrupt('new-question');
    ask.value = '';
    paintMatrix(t);
    addMsg('user', t);
    if (S.recogActive) stopListening();

    S.turn += 1;
    const turn = S.turn;
    S.history.push({ role: 'user', content: t });
    if (S.history.length > 24) S.history = S.history.slice(-24);
    const prior = S.history.slice(0, -1).slice(-24);
    setPhase('thinking');

    const id = ++S.idc;
    if (!bridge) {
      const hit = R.match(t);
      const timer = setTimeout(() => {
        S.chatWait.delete(id);
        if (hit) window.__ultron({ kind: 'reply', id, source: 'scripted', text: hit.reply, test: hit.test });
        else window.__ultron({ kind: 'reply', id, error: 'The brain is only wired inside J.A.R.V.I.S. Scripted replies still answer in this preview.', code: 'no-bridge' });
      }, 260);
      S.chatWait.set(id, { timer, turn });
      return;
    }
    const timer = setTimeout(() => {
      if (!S.chatWait.has(id)) return;
      S.chatWait.delete(id);
      window.__ultron({ kind: 'reply', id, error: 'ULTRON took too long to answer. Check the connection and try again.', code: 'timeout' });
    }, 45000);
    S.chatWait.set(id, { timer, turn });
    bridge('sidecar_send', { msg: { type: 'ultron_chat', id, text: t, history: prior } }).catch(() => {
      clearTimeout(timer); S.chatWait.delete(id);
      window.__ultron({ kind: 'reply', id, error: 'Couldn’t reach the J.A.R.V.I.S sidecar. Try again.', code: 'bridge' });
    });
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); submit(ask.value); });

  function requestTts(text, id) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (S.ttsWait.delete(id)) resolve({ ok: false, error: 'timeout' }); }, 25000);
      S.ttsWait.set(id, { resolve, timer });
      try {
        bridge('sidecar_send', { msg: { type: 'ultron_tts', id, text, speed: S.speed } }).catch(() => {
          const w = S.ttsWait.get(id); if (!w) return;
          clearTimeout(w.timer); S.ttsWait.delete(id); w.resolve({ ok: false, error: 'bridge' });
        });
      } catch {
        clearTimeout(timer); S.ttsWait.delete(id); resolve({ ok: false, error: 'bridge' });
      }
    });
  }

  async function deliver(msg, el) {
    const turn = S.turn;
    S.speaking = true;
    S.lastBot = el;
    setPhase('speaking');

    const stopHere = (interrupted) => {
      if (turn !== S.turn) return; // a newer question or an interrupt owns the stage
      S.speaking = false;
      if (interrupted) { setPhase('idle'); return; }
      setPhase('idle');
      if (S.voiceMode) scheduleListen(340);
    };

    if (S.muted) { addChip(el, 'muted', ''); stopHere(false); return; }

    if (bridge) {
      const id = ++S.idc;
      const r = await requestTts(msg.text, id);
      if (turn !== S.turn) return;
      if (r && r.ok && r.audio) {
        try {
          const played = await playMp3(r.audio);
          addChip(el, 'fish voice', 'fish');
          if (played.interrupted) { el.classList.add('interrupted'); S.stopSpeech = null; stopHere(true); return; }
          S.stopSpeech = null;
          stopHere(false);
          return;
        } catch (e) {
          toast(`Couldn’t play the Fish Audio voice (${String(e?.message || e).slice(0, 80)}). Using the browser voice.`, true);
        }
      } else if (r && !r.ok) {
        if (r.status === 401) toast('Fish Audio rejected the saved key. Save a fresh key in the panel’s Voice settings — using the browser voice for now.', true);
        else if (r.status === 402) toast('Fish Audio says this account is out of credit. Using the browser voice for now.', true);
        else if (r.error !== 'no-key') toast('Fish Audio voice is unavailable right now. Using the browser voice.', true);
      }
      if (turn !== S.turn) return;
    }

    const said = await browserSay(msg.text);
    if (turn !== S.turn) return;
    if (said.unavailable) addChip(el, 'voice unavailable', 'model');
    else addChip(el, said.interrupted ? 'browser voice · stopped' : 'browser voice', '');
    if (said.interrupted) el.classList.add('interrupted');
    S.stopSpeech = null;
    stopHere(said.interrupted);
  }

  // Sidecar -> page: replies, tts blobs, status.
  window.__ultron = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    const kind = msg.kind || msg.type;
    if (kind === 'reply') {
      const wait = S.chatWait.get(msg.id);
      if (wait) { clearTimeout(wait.timer); S.chatWait.delete(msg.id); }
      if (msg.error) {
        addMsg('err', String(msg.error));
        S.history.pop(); // don't let a failed turn poison the context
        if (S.phase === 'thinking') setPhase('idle');
        if (S.voiceMode && !S.speaking) scheduleListen(700);
        return;
      }
      const text = String(msg.text || '');
      if (!text) return;
      S.history.push({ role: 'assistant', content: text });
      if (S.history.length > 24) S.history = S.history.slice(-24);
      const el = addMsg('bot', text);
      if (msg.source === 'scripted') addChip(el, `scripted${msg.test ? ` · test “${msg.test}”` : ''}`, 'scripted');
      else addChip(el, msg.model ? `brain · ${msg.model}` : 'brain', 'model');
      deliver(msg, el);
      return;
    }
    if (kind === 'tts') {
      const w = S.ttsWait.get(msg.id);
      if (!w) return;
      clearTimeout(w.timer); S.ttsWait.delete(msg.id);
      w.resolve(msg);
      return;
    }
    if (kind === 'status') {
      if (msg.fish) { fishState.textContent = msg.fishModel ? `Fish Audio · ${msg.fishModel}` : 'Fish Audio key saved'; fishState.className = 'ok'; }
      else { fishState.textContent = 'no Fish Audio key'; fishState.className = 'warn'; }
      if (msg.brain) { brainState.textContent = msg.brain; brainState.className = 'ok'; }
      else { brainState.textContent = msg.brainNote || 'no brain key'; brainState.className = 'warn'; }
      return;
    }
  };

  // ---------------------------------------------------------------- connection status
  function paintSr() {
    if (SR) { srState.textContent = 'Web Speech ready'; srState.className = 'ok'; }
    else { srState.textContent = 'Web Speech unavailable here'; srState.className = 'warn'; }
  }
  paintSr();
  if (bridge) {
    fishState.textContent = 'checking…'; brainState.textContent = 'checking…';
    bridge('sidecar_send', { msg: { type: 'ultron_status' } }).catch(() => {
      fishState.textContent = 'sidecar offline'; fishState.className = 'bad';
      brainState.textContent = 'sidecar offline'; brainState.className = 'bad';
    });
  } else {
    fishState.textContent = 'app only'; fishState.className = '';
    brainState.textContent = 'app only'; brainState.className = '';
  }

  // ---------------------------------------------------------------- pointer tilt + keyboard
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  orbTilt.style.transition = 'transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1)';
  addEventListener('pointermove', (e) => {
    if (reduceMotion.matches) return;
    const r = orb.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / (innerWidth * 0.5)));
    const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / (innerHeight * 0.5)));
    orbTilt.style.transform = `rotateX(${(-ny * 7).toFixed(2)}deg) rotateY(${(nx * 9).toFixed(2)}deg)`;
  }, { passive: true });

  addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    if (e.key === 'Escape') {
      if (S.speaking) { e.preventDefault(); interrupt(); return; }
      if (S.voiceMode) { e.preventDefault(); endVoiceMode(); return; }
      if (S.recogActive) { e.preventDefault(); stopListening(); setPhase('idle'); return; }
      if (settings.classList.contains('open')) { e.preventDefault(); setDrawer(false); return; }
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'm') { e.preventDefault(); setMuted(!S.muted); }
    else if (k === 's') { e.preventDefault(); setDrawer(!settings.classList.contains('open')); }
  });

  // ---------------------------------------------------------------- boot
  setPhase('idle');
  paintMatrix('');
  ask.focus({ preventScroll: true });
})();
