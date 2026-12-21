// Ambient reactivity for the crimson core: writes --level (0..1) on the root element every frame.
// Idle: a slow breath so the core is alive without moving much. With the mic on (one click, no
// auto-prompt): the core answers your voice — RMS of an AnalyserNode, smoothed so it flares instead
// of flickering. Reduced motion pins --level to 0 and the CSS keeps a static dot.
(() => {
  const R = (window.Roamie = window.Roamie || {});
  if (typeof document === 'undefined') return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = { level: 0, target: 0, source: 'idle', ctx: null, analyser: null, stream: null, buf: null, raf: 0, manual: null };

  function frame(t) {
    S.raf = requestAnimationFrame(frame);
    let v;
    if (S.manual != null) v = S.manual;
    else if (S.analyser) {
      S.analyser.getFloatTimeDomainData(S.buf);
      let sum = 0;
      for (let i = 0; i < S.buf.length; i++) sum += S.buf[i] * S.buf[i];
      const rms = Math.sqrt(sum / S.buf.length);
      v = Math.min(1, Math.max(0, (rms - 0.012) * 6.5)); // gate the noise floor, lift speech into 0..1
    } else {
      // breathing: ~4.2 s cycle, never fully at zero so the halo stays lit
      v = 0.10 + 0.09 * (0.5 + 0.5 * Math.sin((t / 1000) * (Math.PI * 2) / 4.2));
    }
    if (reduced) v = 0;
    // attack fast, release slow: a voice flare should snap up and ease home
    const k = v > S.level ? 0.35 : 0.06;
    S.level += (v - S.level) * k;
    document.documentElement.style.setProperty('--level', S.level.toFixed(3));
  }

  async function startMic() {
    if (S.analyser) return true;
    if (!navigator.mediaDevices?.getUserMedia) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.4;
      src.connect(analyser);
      S.stream = stream; S.ctx = ctx; S.analyser = analyser; S.buf = new Float32Array(analyser.fftSize);
      S.source = 'mic';
      return true;
    } catch { S.source = 'idle'; return false; }
  }

  function stopMic() {
    S.analyser?.disconnect();
    S.stream?.getTracks().forEach((tr) => tr.stop());
    S.ctx?.close().catch(() => {});
    S.ctx = S.analyser = S.stream = S.buf = null;
    S.source = 'idle';
  }

  function start() {
    if (S.raf) return;
    S.raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(S.raf); S.raf = 0;
    document.documentElement.style.removeProperty('--level');
  }

  R.ambient = {
    start, stop, startMic, stopMic,
    set(v) { S.manual = v == null ? null : Math.min(1, Math.max(0, v)); },
    get level() { return S.level; },
    get source() { return S.source; },
  };
})();
