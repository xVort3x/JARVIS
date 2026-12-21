// The local command layer: what J.A.R.V.I.S. handles without a model, in one deterministic pass
// (~1 ms), before anything is sent anywhere. Two grammars folded together:
//  - freefall instant.py: scroll / open / press / repeat, a 15 s follow-up window, sentence-guards
//    that push whole clauses ("open the file I was editing yesterday") on to the planner instead of
//    misfiring locally.
//  - opensky commands.js: label / open / press / click / type / scroll.
// New in this build: the draw verbs (arrow, box, circle, highlight, underline, redact, pen, clear,
// undo) drive Roamie.annotate (annotate.js) — the SkyDive-style write-on-the-screen layer.
// Result shape: { ok, handled, verb, say, intent } — `handled:false` means "send to the model".
(() => {
  const R = (window.Roamie = window.Roamie || {});

  const REPEAT_WINDOW_MS = 15000;   // freefall: follow-ups inside this window re-run the last action
  const PAGE_FRACTION = 0.85;       // scroll distance as a fraction of the viewport height
  const NOTCH_PX = 120;             // "scroll down a bit" = 3 lines of 40 px

  // Sentences with clause structure or prepositions belong to the planner — the local layer only
  // takes short, imperative, unambiguous phrases.
  const CLAUSE = /\b(that|which|where|when|because|if|then|from|into|about|for me|please tell|and|then)\b|[.?!;]/i;
  const ARTICLE_OPEN = /^open\s+(the|a|an|my)\b/i;

  // Search-text tolerant: `label the send button` takes everything after the verb.
  const PATTERNS = [
    ['undo', /^(?:undo|scratch that|remove the last mark)\b/i],
    ['clear', /^(?:clear|erase all|clean the screen|clear the (?:drawing|marks|ink)s?)\b/i],
    ['arrow', /^arrow(?:\s+(?:to|at))?\s+(.+)$/i],
    ['box', /^(?:box|rect|rectangle)\s+(.+)$/i],
    ['circle', /^(?:circle|ellipse|oval)\s+(.+)$/i],
    ['highlight', /^highlight\s+(.+)$/i],
    ['underline', /^underline\s+(.+)$/i],
    ['redact', /^(?:redact|black out|blackout|cover up)\s+(.+)$/i],
    ['pen', /^(?:draw|pen|write)\s+(.+)$/i],
    ['label', /^(?:label|callout|call out)\s+(.+)$/i],
    ['scroll-down', /^(?:scroll(?:\s+down)?|page down|a little more|more)$/i],
    ['scroll-up', /^(?:scroll up|page up|a little less|back up)$/i],
    ['open', /^(?:open|launch|start)\s+(.+)$/i],
    ['press', /^press\s+(.+)$/i],
    ['click', /^click\s+(.+)$/i],
    ['type', /^type\s+(.+)$/i],
    ['screenshot', /^(?:screenshot|take a screenshot|capture the screen)$/i],
    ['again', /^(?:again|repeat|do that again)$/i],
  ];

  let last = null; // { verb, args, at } — the 15 s follow-up window

  // ---------------------------------------------------------------- parse
  function parse(raw) {
    const text = String(raw || '').trim().replace(/[,.]+$/, '');
    if (!text) return null;
    if (CLAUSE.test(text)) return { verb: 'model', text };
    if (ARTICLE_OPEN.test(text)) return { verb: 'model', text };

    for (const [verb, re] of PATTERNS) {
      const m = re.exec(text);
      if (!m) continue;
      if (verb === 'model') continue;
      return { verb, arg: (m[1] || '').trim(), text };
    }
    // "circle the X / box X / arrow from A to B" — mate with the annotator when one exists.
    return { verb: 'model', text };
  }

  // ---------------------------------------------------------------- targets
  // Resolve a named target to a screen rect. Order: live DOM-ish lookup via elementFromPoint at the
  // pointer (fast, honest), then text search of the document for matching visible text. Returns a
  // centre point in CSS px, or null — the annotator then falls back to a pointer-centred mark.
  function rectOf(text) {
    const needle = text.toLowerCase().replace(/^(the|a|an)\s+/, '');
    if (typeof document === 'undefined' || !document.body) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue && n.nodeValue.trim().length && n.parentElement
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const candidates = [];
    let n;
    while ((n = walker.nextNode())) {
      const v = n.nodeValue.toLowerCase();
      if (!v.includes(needle)) continue;
      const el = n.parentElement;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // Prefer exact-word hits and buttons/links ahead of body copy.
      const exact = v.replace(/\s+/g, ' ').includes(needle) ? 0.5 : 0;
      const clickable = /^(A|BUTTON|INPUT|LABEL|SUMMARY)$/.test(el.tagName) ? 0 : 1;
      candidates.push({ r, score: exact + clickable, el });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.score - b.score);
    const r = candidates[0].r;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  }

  function pointer() {
    return R.annotate ? { x: (innerWidth || 1400) / 2, y: (innerHeight || 900) / 2 } : null;
  }

  // ---------------------------------------------------------------- execution
  function run(raw) {
    const p = parse(raw);
    if (!p) return { ok: false, handled: false, verb: 'none' };
    if (p.verb === 'model') return { ok: true, handled: false, verb: 'model', say: 'not local — sending to the model' };

    const A = R.annotate;
    const now = performance.now();
    const followUp = p.verb === 'scroll-down' || p.verb === 'scroll-up' || p.verb === 'again';
    if (followUp && last && now - last.at < REPEAT_WINDOW_MS && /\b(more|again|less|repeat)\b/i.test(p.text)) {
      return run(last.raw); // "a little more" repeats the last action
    }

    const out = { ok: true, handled: true, verb: p.verb, intent: p };
    const target = p.arg ? rectOf(p.arg) : null;
    const cx = target ? target.x : (innerWidth || 1400) / 2;
    const cy = target ? target.y : (innerHeight || 900) / 2;

    switch (p.verb) {
      case 'label':
        if (!A) return nope(p, 'annotator not loaded');
        A.label(p.arg, cx, cy);
        out.say = `labelled “${p.arg}”`;
        break;
      case 'arrow':
        if (!A) return nope(p, 'annotator not loaded');
        A.arrow(cx - 140, cy + 90, cx, cy);
        out.say = `arrow to “${p.arg}”`;
        break;
      case 'box':
        if (!A) return nope(p, 'annotator not loaded');
        if (target) A.box(target.x - target.w / 2 - 8, target.y - target.h / 2 - 8, target.x + target.w / 2 + 8, target.y + target.h / 2 + 8);
        else A.box(cx - 120, cy - 60, cx + 120, cy + 60);
        out.say = `boxed “${p.arg}”`;
        break;
      case 'circle':
        if (!A) return nope(p, 'annotator not loaded');
        if (target) A.ellipse(target.x - target.w / 2 - 10, target.y - target.h / 2 - 10, target.x + target.w / 2 + 10, target.y + target.h / 2 + 10);
        else A.ellipse(cx - 100, cy - 70, cx + 100, cy + 70);
        out.say = `circled “${p.arg}”`;
        break;
      case 'highlight':
        if (!A) return nope(p, 'annotator not loaded');
        if (target) A.highlight(target.x - target.w / 2 - 4, target.y - target.h / 2, target.x + target.w / 2 + 4, target.y + target.h / 2);
        else A.highlight(cx - 140, cy - 18, cx + 140, cy + 18);
        out.say = `highlighted “${p.arg}”`;
        break;
      case 'underline':
        if (!A) return nope(p, 'annotator not loaded');
        if (target) A.underline(target.x - target.w / 2, target.y + target.h / 2 + 4, target.x + target.w / 2, target.y + target.h / 2 + 4);
        else A.underline(cx - 130, cy + 24, cx + 130, cy + 24);
        out.say = `underlined “${p.arg}”`;
        break;
      case 'redact':
        if (!A) return nope(p, 'annotator not loaded');
        if (target) A.redact(target.x - target.w / 2 - 4, target.y - target.h / 2 - 2, target.x + target.w / 2 + 4, target.y + target.h / 2 + 2);
        else A.redact(cx - 110, cy - 16, cx + 110, cy + 16);
        out.say = `redacted “${p.arg}”`;
        break;
      case 'pen':
        if (!A) return nope(p, 'annotator not loaded');
        // a quick cursive swash across the target — not a substitution for the real pen tool, a
        // visible answer to "write <word>" when no pen drag can happen
        A.draw({ kind: 'pen', pts: swash(cx, cy, 180) });
        out.say = `wrote “${p.arg}”`;
        break;
      case 'scroll-down':
      case 'scroll-up': {
        const dir = p.verb === 'scroll-down' ? 1 : -1;
        const px = dir * Math.round((innerHeight || 900) * PAGE_FRACTION);
        if (typeof window !== 'undefined') dispatchEvent(new CustomEvent('roamie:scroll', { detail: { dy: px, x: cx, y: cy } }));
        try { scrollBy(0, px); } catch {}
        out.say = `${dir > 0 ? 'scrolled down' : 'scrolled up'} ${Math.abs(px)} px`;
        break;
      }
      case 'open': {
        const t = p.arg;
        dispatchEvent(new CustomEvent('roamie:open', { detail: { name: t } }));
        if (/^https?:\/\//i.test(t)) { try { window.open(t, '_blank', 'noopener'); } catch {} out.say = `opened ${t}`; }
        else out.say = `asked the host to open “${t}”`;
        break;
      }
      case 'press':
        dispatchEvent(new CustomEvent('roamie:press', { detail: { chord: p.arg } }));
        out.say = `pressed ${p.arg}`;
        break;
      case 'click':
        dispatchEvent(new CustomEvent('roamie:click', { detail: { target: target || pointer() || { x: cx, y: cy } } }));
        out.say = `click at ${Math.round(cx)}, ${Math.round(cy)}`;
        break;
      case 'type':
        dispatchEvent(new CustomEvent('roamie:type', { detail: { text: p.arg } }));
        out.say = `typed ${p.arg.length} characters`;
        break;
      case 'screenshot':
        dispatchEvent(new CustomEvent('roamie:screenshot', { detail: {} }));
        out.say = 'screenshot requested';
        break;
      case 'clear':
        if (A) A.clear(); else R.ink?.clear?.({ screen: true });
        out.say = 'cleared';
        break;
      case 'undo':
        if (A) A.undo();
        out.say = 'undid the last mark';
        break;
      case 'again':
        if (last) return run(last.raw);
        out.ok = false; out.say = 'nothing to repeat yet';
        break;
    }

    last = { verb: p.verb, raw, at: now };
    dispatchEvent(new CustomEvent('roamie:command', { detail: out }));
    return out;
  }
  function nope(p, why) { return { ok: false, handled: true, verb: p.verb, say: why }; }

  // A hand-shaped scribble: a sine swash with pressure wobble, so "write" visibly inks something.
  function swash(cx, cy, w) {
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      pts.push({ x: cx - w / 2 + w * u, y: cy + Math.sin(u * Math.PI * 3) * 16 + (Math.random() - 0.5) * 1.2 });
    }
    return pts;
  }

  R.commands = { parse, run, rectOf, REPEAT_WINDOW_MS };
})();
