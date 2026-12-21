// Launcher controller: command bar → Roamie.commands, tool row → Roamie.annotate, mic → ambient.
// No framework, no build step: the page is four scripts (core, annotate, commands, ambient) and this.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const feed = $('feed'), empty = $('empty'), input = $('cmd'), bar = $('bar');
  const stateEl = $('state'), clock = $('clock'), hello = $('hello');
  const tools = [...document.querySelectorAll('.tool[data-tool]')];
  const micBtn = $('mic');

  // Roamie.* may be missing if a script failed to load — the launcher must still say so, not die.
  const R = window.Roamie || {};
  if (R.ambient) R.ambient.start();

  // ---------------------------------------------------------------- chrome
  function tickClock() {
    const d = new Date();
    clock.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function greet() {
    const h = new Date().getHours();
    hello.textContent = h < 5 ? 'Still up, sir?' : h < 12 ? 'Good morning, sir.' : h < 18 ? 'Good afternoon, sir.' : 'Good evening, sir.';
  }
  tickClock(); greet();
  setInterval(tickClock, 15000);

  let stateTimer = 0;
  function setState(text, settle = 1400) {
    stateEl.textContent = text;
    clearTimeout(stateTimer);
    if (settle) stateTimer = setTimeout(() => { stateEl.textContent = R.ambient?.source === 'mic' ? 'Listening' : 'Ready'; }, settle);
  }

  // ---------------------------------------------------------------- feed
  const MAX_FEED = 10;
  function push(verb, say, ms, ok = true) {
    empty.hidden = true;
    const li = document.createElement('li');
    if (!ok) li.className = 'fail';
    if (verb === 'model') li.classList.add('model');
    const v = document.createElement('span'); v.className = 'verb'; v.textContent = verb;
    const s = document.createElement('span'); s.className = 'say'; s.textContent = say;
    const t = document.createElement('span'); t.className = 'ms'; t.textContent = ms + ' ms';
    li.append(v, s, t);
    feed.prepend(li);
    while (feed.children.length > MAX_FEED) feed.lastElementChild.remove();
  }

  // ---------------------------------------------------------------- commands
  bar.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const t0 = performance.now();
    let out;
    try {
      out = R.commands ? R.commands.run(text) : { ok: false, handled: false, verb: 'error', say: 'commands module not loaded' };
    } catch (err) {
      out = { ok: false, handled: true, verb: 'error', say: String(err?.message || err) };
    }
    const ms = Math.round(performance.now() - t0);
    push(out.verb || 'cmd', out.say || (out.handled ? 'done' : 'sent to the model'), ms, out.ok);
    setState(out.handled ? 'Working' : 'Thinking');
    input.value = '';
  });

  // ---------------------------------------------------------------- tools
  function arm(tool) {
    const A = R.annotate;
    if (!A) { push('error', 'annotate module not loaded', 0, false); return; }
    const on = A.mode !== tool;
    A.mode = on ? tool : null;
    tools.forEach((b) => b.setAttribute('aria-pressed', String(on && b.dataset.tool === tool)));
    setState(on ? 'Drawing' : 'Ready', on ? 0 : 900);
  }
  tools.forEach((b) => b.addEventListener('click', () => arm(b.dataset.tool)));

  $('undo').addEventListener('click', () => { R.annotate?.undo(); push('undo', 'removed the last mark', 0); });
  $('clear').addEventListener('click', () => { R.annotate?.clear(); tools.forEach((b) => b.setAttribute('aria-pressed', 'false')); push('clear', 'screen cleared', 0); });

  // Tool disarms itself after one mark (annotate.js dispatches tool-off).
  addEventListener('roamie:tool-off', () => tools.forEach((b) => b.setAttribute('aria-pressed', 'false')));

  // ---------------------------------------------------------------- mic
  micBtn.addEventListener('click', async () => {
    if (!R.ambient) return;
    if (R.ambient.source === 'mic') {
      R.ambient.stopMic(); micBtn.setAttribute('aria-pressed', 'false'); setState('Ready', 0);
    } else {
      const ok = await R.ambient.startMic();
      micBtn.setAttribute('aria-pressed', String(ok));
      setState(ok ? 'Listening' : 'Mic unavailable', ok ? 0 : 1800);
    }
  });

  // ---------------------------------------------------------------- keys
  addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); input.select(); return; }
    if (e.key === '/' && !typing) { e.preventDefault(); input.focus(); return; }
    if (e.key === 'Escape') {
      if (typing) { input.blur(); return; }
      R.annotate?.clear();
      tools.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      setState('Ready', 0);
    }
  });

  // In the desktop app, Panel opens the floating panel window and Setup opens the guide window; in a plain
  // browser preview the links navigate as usual.
  document.querySelectorAll('.l-link[data-act]').forEach((a) => {
    a.addEventListener('click', async (e) => {
      const invoke = window.__TAURI__?.core?.invoke;
      if (!invoke) return;
      e.preventDefault();
      try {
        await invoke(a.dataset.act === 'panel' ? 'open_panel' : 'open_setup');
        setState(a.dataset.act === 'panel' ? 'Panel open' : 'Setup open', 1100);
      } catch (err) {
        push('error', String(err?.message || err), 0, false);
      }
    });
  });

  // Suggestion chips are not in the DOM yet; keep the launcher quiet at rest.
  if (!R.commands) empty.textContent = 'commands module did not load — check the console.';
  else if (!R.annotate) empty.textContent = 'annotate module did not load — text commands still work.';
})();
