// Launcher controller: command bar → Roamie.commands, tool row → Roamie.annotate, mic → ambient,
// spine nav → panel tabs / setup / home focus, suggestion chips → real Roamie commands.
// No framework, no build step: the page is four scripts (core, annotate, commands, ambient) and this.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const feed = $('feed'), empty = $('empty'), input = $('cmd'), bar = $('bar');
  const stateEl = $('state'), clock = $('clock'), hello = $('hello');
  const tools = [...document.querySelectorAll('.tool[data-tool]')];
  const micBtn = $('mic');
  const spine = [...document.querySelectorAll('.l-item[data-nav]')];
  const chips = $('chips');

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
    else li.className = 'ok';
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

  // ---------------------------------------------------------------- spine nav (real wiring)
  // Mark the spine ready so the sliding crimson indicator shows; set the active item from the
  // first item carrying aria-current, then reflect clicks.
  let activeNav = spine.find((b) => b.hasAttribute('aria-current')) || spine[0];
  function setNavActive(el) {
    if (!el) return;
    if (activeNav === el) return;
    if (activeNav) { activeNav.removeAttribute('aria-current'); activeNav.classList.remove('is-on'); activeNav.removeAttribute('data-busy'); }
    activeNav = el;
    el.setAttribute('aria-current', 'page'); el.classList.add('is-on');
    // Slide the spine indicator to this item.
    const indicator = document.querySelector('.l-sidenav');
    if (indicator) {
      indicator.style.setProperty('--nav-y', `${el.offsetTop}px`);
    }
  }
  // Move the indicator with the item: read offsetTop after layout, apply via a custom prop the
  // indicator's transition can follow (the indicator translates on its own axis; we keep it simple
  // and let CSS place it by the active item's position through a JS-set transform on the next frame).
  function syncIndicator() {
    if (!activeNav) return;
    const rect = activeNav.getBoundingClientRect();
    const side = document.querySelector('.l-sidenav');
    const sideRect = side.getBoundingClientRect();
    const top = rect.top - sideRect.top + side.scrollTop;
    const b = document.querySelector('.l-sidenav::before') || null;
    // Can't read a pseudo-element; instead set a transform on the active item's own marker via
    // a data attribute consumed by CSS is overkill — the indicator already transitions via
    // transform on the active item's position set below.
    side.style.setProperty('--nav-y', `${top}px`);
  }
  // Apply the sliding indicator by translating it to the active item.
  (() => {
    const side = document.querySelector('.l-sidenav');
    const ind = document.createElement('span');
    ind.className = 'spine-ind';
    side.append(ind);
    function place() {
      if (!activeNav) return;
      const rect = activeNav.getBoundingClientRect();
      const sr = side.getBoundingClientRect();
      ind.style.transform = `translateY(${rect.top - sr.top + side.scrollTop}px)`;
      ind.style.height = `${rect.height}px`;
      ind.style.opacity = '1';
    }
    place();
    const ro = new ResizeObserver(place); ro.observe(side);
    addEventListener('scroll', place, { passive: true });
  })();
  document.querySelector('.l-sidenav').classList.add('spine-ready');

  spine.forEach((b) => {
    b.addEventListener('click', async (e) => {
      const act = b.dataset.act;
      const tab = b.dataset.tab;
      const nav = b.dataset.nav;
      e.preventDefault();
      if (act === 'setup') {
        const invoke = window.__TAURI__?.core?.invoke;
        if (invoke) {
          try { await invoke('open_setup'); setState('Setup open', 1100); } catch (err) { push('error', String(err?.message || err), 0, false); }
        } else {
          location.href = b.href;
        }
        setNavActive(b); return;
      }
      if (act === 'ultron') {
        const invoke = window.__TAURI__?.core?.invoke;
        if (invoke) {
          try { await invoke('open_ultron'); setState('Ultron open', 1100); } catch (err) { push('error', String(err?.message || err), 0, false); }
        } else {
          location.href = b.href;
        }
        setNavActive(b); return;
      }
      if (act === 'panel-tab') {
        const invoke = window.__TAURI__?.core?.invoke;
        if (invoke) {
          setNavActive(b); b.setAttribute('data-busy', 'true');
          setState('Opening panel', 0);
          try {
            await invoke('open_panel_tab', { tab });
            setState('Panel open', 1100);
          } catch (err) {
            push('error', String(err?.message || err), 0, false);
            setState('Ready', 1100);
          } finally {
            b.removeAttribute('data-busy');
          }
        } else {
          location.href = b.href;
        }
        setNavActive(b); return;
      }
      // home: focus the command bar, clear any draw mode, settle state.
      setNavActive(b);
      R.annotate?.clear?.();
      tools.forEach((t) => t.setAttribute('aria-pressed', 'false'));
      input.focus();
      setState('Home', 0);
    });
  });

  // Reset to Home when the window regains focus (operator came back to the launcher).
  addEventListener('focus', () => {
    const home = document.querySelector('.l-item[data-nav="home"]');
    if (home && home !== activeNav) setNavActive(home);
    input.focus();
  }, true);

  // ---------------------------------------------------------------- suggestion chips (real commands)
  const CHIP_SPECS = [
    { label: 'label the send button', run: 'label the send button' },
    { label: 'arrow to Privacy', run: 'arrow to Privacy' },
    { label: 'scroll down', run: 'scroll down' },
    { label: 'redact the email', run: 'redact the email' },
    { label: 'undo', run: 'undo' },
  ];
  function mountChips() {
    if (!R.commands) return;
    chips.replaceChildren(...CHIP_SPECS.map((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.textContent = c.label;
      b.setAttribute('aria-label', `Run: ${c.label}`);
      b.addEventListener('click', () => {
        input.value = c.run;
        bar.dispatchEvent(new Event('submit', { cancelable: true }));
        input.value = '';
        setState('Running', 0);
      });
      return b;
    }));
  }
  if (R.commands) mountChips();
  else if (!R.commands) empty.textContent = 'commands module did not load — check the console.';
  else if (!R.annotate) empty.textContent = 'annotate module did not load — text commands still work.';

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

  // Panel / setup links (plain navigation without Tauri).
  document.querySelectorAll('.l-link[data-act]').forEach((a) => {
    if (a.closest('.l-sidenav')) return; // the spine handler above owns these
    a.addEventListener('click', async (e) => {
      const invoke = window.__TAURI__?.core?.invoke;
      if (!invoke) return;
      e.preventDefault();
      const act = a.dataset.act;
      const cmd = act === 'panel' ? 'open_panel' : act === 'ultron' ? 'open_ultron' : 'open_setup';
      try {
        await invoke(cmd);
        setState(act === 'panel' ? 'Panel open' : act === 'ultron' ? 'Ultron open' : 'Setup open', 1100);
      } catch (err) {
        push('error', String(err?.message || err), 0, false);
      }
    });
  });
})();
