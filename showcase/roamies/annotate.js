// J.A.R.V.I.S on-screen ink: the user's own Layer (SkyDive/Freefall-style "write on the screen").
// Separate from ink.js — that one plays marks the model computed; this one is where YOU draw: freehand
// pen, arrow, box, ellipse, highlight, underline, label and redact, in screen space, self-erasing.
// Shape contract is folded into `draw(shape)` so commands.js, the launcher and any pointer gesture
// produce the same marks. Coordinates are CSS px inside the overlay; `toGrid` maps 0..1000 for callers
// (the opensky 0-1000 convention) so marks survive display scaling.
(() => {
  const R = (window.Roamie = window.Roamie || {});
  if (typeof document === 'undefined') return;

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const LOOK = {
    stroke: '#ff1744',        // highlight red — the mark must read on black, grey and white
    strokeDim: '#dc143c',
    edge: 'rgba(10,2,4,0.72)', // dark outline so the stroke reads over a white page too
    glow: 'rgba(255,23,68,0.55)',
    labelBg: 'rgba(14,12,13,0.88)',
    labelLine: 'rgba(255,23,68,0.55)',
    labelInk: '#f5f5f5',
    redact: '#111111',
    width: 3.2,
    labelW: 420, labelH: 34,   // label chip max size (text wraps inside)
    ttl: 7000,                 // opensky MARK-2: marks clear after 7 s
    ttlRedact: 12000,          // redaction blocks live longer — they hide something
    arrive: 380,               // draw-on duration ms (shape reveals along its length)
    fade: 420,
    labelGap: 38,              // opensky placeLabel offset
    edgeClamp: 8,              // keep chips 8 px inside the frame
  };

  // ---------------------------------------------------------------- state
  let cv = null, ctx = null, raf = 0, layer = null;
  let marks = [], seq = 0;
  let mode = null;              // null | 'pen' | 'arrow' | 'box' | 'ellipse' | 'highlight' | 'underline' | 'redact'
  let drafting = null;          // stroke being dragged right now
  let enabled = false;
  let interactive = false;      // pointer capture; when false the canvas is click-through
  let lastTick = 0;

  // ---------------------------------------------------------------- coordinates
  const toGrid = (x, y) => ({
    x: Math.round(clamp(x, 0, innerWidth) / Math.max(1, innerWidth) * 1000),
    y: Math.round(clamp(y, 0, innerHeight) / Math.max(1, innerHeight) * 1000),
  });
  const fromGrid = (gx, gy) => ({ x: gx / 1000 * innerWidth, y: gy / 1000 * innerHeight });

  // ---------------------------------------------------------------- canvas plumbing
  function mount() {
    if (cv) return;
    layer = document.createElement('div');
    layer.id = 'jv-ink-layer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
    cv = document.createElement('canvas');
    cv.id = 'jv-ink';
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    layer.appendChild(cv);
    document.documentElement.appendChild(layer);
    ctx = cv.getContext('2d');
    addEventListener('resize', size);
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    size();
  }
  function size() {
    if (!cv) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = Math.round(innerWidth * dpr);
    cv.height = Math.round(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    requestFrame();
  }
  function setInteractive(on) {
    interactive = !!on;
    if (cv) cv.style.pointerEvents = interactive ? 'auto' : 'none';
    if (layer) layer.style.pointerEvents = interactive ? 'auto' : 'none';
    if (cv) cv.style.cursor = interactive ? (mode === 'pen' ? 'crosshair' : 'cell') : 'default';
    R.annotateHit = interactive ? (x, y) => marks.some((m) => hit(m, x, y)) : null;
  }

  // ---------------------------------------------------------------- geometry helpers
  function hit(m, x, y) {
    const pad = 10;
    if (m.kind === 'label') {
      const r = labelRect(m);
      return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
    }
    if (m.kind === 'box' || m.kind === 'ellipse' || m.kind === 'highlight' || m.kind === 'redact') {
      const [x1, y1, x2, y2] = normRect(m);
      return x >= x1 - pad && x <= x2 + pad && y >= y1 - pad && y <= y2 + pad;
    }
    return false;
  }
  function normRect(m) {
    const a = m.pts[0], b = m.pts[m.pts.length - 1];
    return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  }
  // Label chip measured once: bubble text wraps to labelW, and the chip flips below a target near the
  // top edge (opensky label.js:33) or clamps 8 px inside the frame (label.js:1) so it never covers its
  // target and never falls off screen.
  function labelRect(m) {
    if (m._rect) return m._rect;
    ctx.save();
    ctx.font = '600 13px "Inter", system-ui, sans-serif';
    const words = String(m.text || '').split(/\s+/);
    const lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > LOOK.labelW - 24 && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    const lh = 18;
    const w = Math.min(LOOK.labelW, Math.max(60, ...lines.map((l) => ctx.measureText(l).width + 24)));
    const h = lines.length * lh + 14;
    ctx.restore();
    const tx = m.x + (m.dx || 0), ty = m.y + (m.dy || 0);
    let x = tx - w / 2;
    let y = ty - h - LOOK.labelGap;
    if (y < LOOK.edgeClamp) y = ty + LOOK.labelGap;          // flip below when the target sits high
    x = clamp(x, LOOK.edgeClamp, innerWidth - w - LOOK.edgeClamp);
    y = clamp(y, LOOK.edgeClamp, innerHeight - h - LOOK.edgeClamp);
    return (m._rect = { x, y, w, h, lines, lh });
  }

  // ---------------------------------------------------------------- shapes → marks
  const shape = (kind, pts, extra = {}) => {
    const m = {
      id: ++seq, kind, pts, born: performance.now(), ttl: kind === 'redact' ? LOOK.ttlRedact : LOOK.ttl,
      color: LOOK.stroke, width: LOOK.width, ...extra,
    };
    if (kind === 'underline' || kind === 'highlight') m.ttl = 7000;
    return m;
  };
  function add(m) {
    mount();
    marks.push(m);
    requestFrame();
    dispatchEvent(new CustomEvent('roamie:annotation', { detail: { id: m.id, kind: m.kind } }));
    return m;
  }

  const API = {
    // ---- programmatic shapes (all accept screen px; `grid: true` takes 0..1000 instead)
    draw(s) {
      const p = s.grid ? s.pts.map((q) => fromGrid(q.x, q.y)) : s.pts;
      return add(shape(s.kind || 'pen', p, s));
    },
    pen(pts, extra) { return add(shape('pen', pts, extra)); },
    arrow(x1, y1, x2, y2, extra) { return add(shape('arrow', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    box(x1, y1, x2, y2, extra) { return add(shape('box', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    ellipse(x1, y1, x2, y2, extra) { return add(shape('ellipse', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    highlight(x1, y1, x2, y2, extra) { return add(shape('highlight', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    underline(x1, y1, x2, y2, extra) { return add(shape('underline', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    redact(x1, y1, x2, y2, extra) { return add(shape('redact', [{ x: x1, y: y1 }, { x: x2, y: y2 }], extra)); },
    label(text, x, y, extra) { return add(shape('label', [{ x, y }], { text, x, y, ...extra })); },

    clear() { marks = []; if (drafting) drafting = null; requestFrame(); },
    undo() { const m = marks.pop(); requestFrame(); return m; },
    get count() { return marks.length; },
    set mode(m) { mode = m; if (m && !enabled) API.enable(); setInteractive(!!m || interactive); },
    get mode() { return mode; },
    // Pointer capture: switch the layer interactive so a drag reaches this canvas (the panel/launcher
    // turns it on while a draw tool is picked; desktop.html never has to).
    enable() { mount(); enabled = true; setInteractive(true); },
    disable() { setInteractive(false); mode = null; },
    get enabled() { return enabled; },
    toGrid, fromGrid,
    LOOK,
  };

  // ---------------------------------------------------------------- pointer drawing
  function local(e) { return { x: e.clientX, y: e.clientY }; }
  function onDown(e) {
    if (!mode || e.button !== 0) return;
    e.preventDefault();
    const p = local(e);
    if (mode === 'pen') drafting = shape('pen', [p]);
    else if (mode === 'arrow') drafting = shape('arrow', [p, p]);
    else drafting = shape(mode, [p, p]);
    cv.setPointerCapture?.(e.pointerId);
  }
  function onMove(e) {
    if (!drafting) return;
    const p = local(e);
    if (drafting.kind === 'pen') drafting.pts.push(p);
    else drafting.pts[1] = p;
    requestFrame();
  }
  function onUp(e) {
    if (!drafting) return;
    const m = drafting; drafting = null;
    const [a, b] = m.pts.length > 1 ? [m.pts[0], m.pts[m.pts.length - 1]] : [m.pts[0], m.pts[0]];
    const far = Math.hypot(b.x - a.x, b.y - a.y) > 6 || m.pts.length > 4;
    if (!far) { requestFrame(); return; }
    add(m);
    if (mode !== 'pen') { mode = null; setInteractive(false); dispatchEvent(new CustomEvent('roamie:tool-off')); }
  }

  // ---------------------------------------------------------------- render loop
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  function requestFrame() { if (!raf) raf = requestAnimationFrame(tick); }

  function tick(now) {
    raf = 0;
    if (!ctx) return;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const alive = [];
    for (const m of marks) {
      const age = now - m.born;
      if (age > m.ttl && !m.hold) continue;
      alive.push(m);
      drawMark(m, age, now);
    }
    marks = alive;
    if (drafting) { drafting.born = now; drawMark(drafting, Math.max(age0(drafting), 0), now, true); }
    if (marks.length || drafting) raf = requestAnimationFrame(tick);
  }
  const age0 = () => 1000; // drafting marks are already "arrived"

  function drawMark(m, age, now, live = false) {
    const t = reduced ? 1 : clamp(age / LOOK.arrive, 0, 1);
    const e = easeOut(t);
    const left = m.hold ? Infinity : m.ttl - age;
    const alpha = left < LOOK.fade ? clamp(left / LOOK.fade, 0, 1) : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    const strokeStyle = (ctx2) => { ctx2.shadowColor = LOOK.glow; ctx2.shadowBlur = 10; ctx2.strokeStyle = m.color || LOOK.stroke; };

    if (m.kind === 'pen') {
      const p = partial(m.pts, e);
      trace(p);
      ctx.strokeStyle = LOOK.edge; ctx.lineWidth = (m.width || LOOK.width) + 2.4; ctx.stroke();
      strokeStyle(ctx); ctx.lineWidth = m.width || LOOK.width; ctx.stroke();
    } else if (m.kind === 'arrow') {
      const [a, b] = m.pts.slice(0, 2);
      const h = lerpPt(a, b, e);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(h.x, h.y);
      ctx.strokeStyle = LOOK.edge; ctx.lineWidth = (m.width || LOOK.width) + 2.4; ctx.stroke();
      strokeStyle(ctx); ctx.lineWidth = m.width || LOOK.width; ctx.stroke();
      arrowHead(a, h, LOOK.edge, (m.width || LOOK.width) + 2.4);
      arrowHead(a, h, m.color || LOOK.stroke, m.width || LOOK.width, true);
    } else if (m.kind === 'box' || m.kind === 'ellipse') {
      const [x1, y1, x2, y2] = normRect(m);
      const rr = rectPartial(x1, y1, x2, y2, e);
      ctx.beginPath();
      if (m.kind === 'box') roundRect(rr[0], rr[1], rr[2], rr[3], 6); else { const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2; ctx.ellipse(cx, cy, Math.max(0.01, (x2 - x1) / 2 * e), Math.max(0.01, (y2 - y1) / 2 * e), 0, 0, TAU); }
      ctx.strokeStyle = LOOK.edge; ctx.lineWidth = (m.width || LOOK.width) + 2.4; ctx.stroke();
      strokeStyle(ctx); ctx.lineWidth = m.width || LOOK.width; ctx.stroke();
    } else if (m.kind === 'highlight') {
      const [x1, y1, x2, y2] = normRect(m);
      const w = (x2 - x1) * e;
      ctx.fillStyle = 'rgba(255,23,68,0.22)';
      ctx.fillRect(x1, y1, w, y2 - y1);
      ctx.fillStyle = 'rgba(255,23,68,0.55)';
      ctx.fillRect(x1, y2 - 2, w, 2);
    } else if (m.kind === 'underline') {
      const [a, b] = m.pts.slice(0, 2);
      // hand-drawn wobble so an underline reads like a pen, not a rule
      ctx.beginPath();
      const steps = 24;
      for (let i = 0; i <= Math.round(steps * e); i++) {
        const u = i / steps, x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u + Math.sin(u * 9) * 1.6;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = LOOK.edge; ctx.lineWidth = (m.width || LOOK.width) + 2.4; ctx.stroke();
      strokeStyle(ctx); ctx.lineWidth = (m.width || LOOK.width); ctx.stroke();
    } else if (m.kind === 'redact') {
      const [x1, y1, x2, y2] = normRect(m);
      const w = (x2 - x1) * e, h = y2 - y1;
      ctx.fillStyle = LOOK.redact; ctx.fillRect(x1, y1, w, h);
      // diagonal hatch: unmistakable that the block is an intentional blackout
      ctx.save(); ctx.beginPath(); ctx.rect(x1, y1, w, h); ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1;
      for (let d = -h; d < w + h; d += 8) { ctx.beginPath(); ctx.moveTo(x1 + d, y1); ctx.lineTo(x1 + d + h, y1 + h); ctx.stroke(); }
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,23,68,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x1 + 0.5, y1 + 0.5, w - 1, h - 1);
    } else if (m.kind === 'label') {
      const r = labelRect(m);
      const s = reduced ? 1 : 0.88 + 0.12 * easeOut(clamp(age / 260, 0, 1));
      ctx.translate(m.x + r.w / 2, m.y); ctx.scale(s, s); ctx.translate(-(m.x + r.w / 2), -m.y);
      ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
      roundRect(r.x, r.y, r.w, r.h, 9); ctx.fillStyle = LOOK.labelBg; ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      ctx.strokeStyle = LOOK.labelLine; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = LOOK.labelInk; ctx.font = '600 13px "Inter", system-ui, sans-serif'; ctx.textBaseline = 'top';
      r.lines.forEach((ln, i) => ctx.fillText(ln, r.x + 12, r.y + 9 + i * r.lh));
    }
    ctx.restore();
  }

  function trace(pts) {
    ctx.beginPath();
    if (!pts.length) return;
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      ctx.quadraticCurveTo(a.x, a.y, mx, my);
    }
    const last = pts[pts.length - 1]; ctx.lineTo(last.x, last.y);
  }
  function partial(pts, e) {
    if (e >= 1) return pts;
    const n = Math.max(2, Math.ceil(pts.length * e));
    return pts.slice(0, n);
  }
  const lerpPt = (a, b, e) => ({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e });
  function rectPartial(x1, y1, x2, y2, e) {
    const w = (x2 - x1) * e, h = (y2 - y1) * e;
    return [x1, y1, w, h];
  }
  function arrowHead(a, b, color, lw, glow) {
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const len = 12 + lw * 2.2, spread = 0.5;
    ctx.save();
    if (!glow) ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - len * Math.cos(ang - spread), b.y - len * Math.sin(ang - spread));
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - len * Math.cos(ang + spread), b.y - len * Math.sin(ang + spread));
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.stroke();
    ctx.restore();
  }
  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // The overlay canvas is created lazily on the first mark so a page that never draws pays nothing.
  R.annotate = API;
  R.annotateHit = null;
})();
