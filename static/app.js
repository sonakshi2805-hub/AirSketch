/* AirSketch engine: tracking transport, stroke engine, history (undo/redo), settings. */
const $ = id => document.getElementById(id);
const video = $('video'), draw = $('draw'), fadeCv = $('fadeLayer'), dbg = $('dbg');
const dctx = draw.getContext('2d'), fctx = fadeCv.getContext('2d'), dbgctx = dbg.getContext('2d');
const lives = [$('live0'), $('live1')], lctx = lives.map(c => c.getContext('2d'));
const scratch = document.createElement('canvas'), sctx = scratch.getContext('2d');   // translucent-stroke compositing
scratch.width = 1920; scratch.height = 1080;   // sane size even if the camera never starts (preview still works)
const baseCv = document.createElement('canvas'), bctx = baseCv.getContext('2d');     // history older than the undo window
const pv = $('preview'), pvx = pv.getContext('2d');
const ALL = [dctx, fctx, sctx, bctx, pvx, ...lctx];
const roundAll = () => { for (const c of ALL) { c.lineCap = 'round'; c.lineJoin = 'round'; } };
roundAll();

// ---------- persistence ----------
const store = {
  ok: (() => { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return true; } catch (e) { return false; } })(),
  get(k) { try { return JSON.parse(localStorage.getItem('airsketch:' + k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('airsketch:' + k, JSON.stringify(v)); } catch (e) {} }
};
const PERSIST = ['brush', 'size', 'c1', 'c2', 'smooth', 'timer', 'eraser'], PERSIST_CHK = ['rainbow', 'fade', 'dbg-on'];
const DEFAULT_OPACITY = {pen: 100, marker: 100, calligraphy: 100, highlighter: 30, chalk: 100};
const opacity = {...DEFAULT_OPACITY};   // each brush remembers its own opacity (%)

// ---------- settings read by the engine ----------
let lastBrush = null, alphaShown = 100;
function cfg() {
  const b = $('brush').value;
  if (b !== lastBrush) {                                   // brush changed: show that brush's own opacity
    lastBrush = b; alphaShown = opacity[b]; $('alpha').value = alphaShown; syncUI();
  } else if (+$('alpha').value !== alphaShown) {           // slider moved: remember it for this brush
    alphaShown = +$('alpha').value; opacity[b] = alphaShown;
  }
  return {
    brush: b, size: +$('size').value, alpha: opacity[b] / 100, c: [$('c1').value, $('c2').value], rainbow: $('rainbow').checked,
    smooth: +$('smooth').value, fade: $('fade').checked, timer: +$('timer').value * 1000, eraser: +$('eraser').value
  };
}
const LV = (v, names, max) => names[Math.min(names.length - 1, Math.round(v / max * (names.length - 1)))];
function readouts() {
  $('smoothV').textContent = LV(+$('smooth').value, ['Off', 'Low', 'Medium', 'High'], 0.9);
  $('sizeV').textContent = ['XS', 'S', 'M', 'L', 'XL'][$('size').value - 1];
  $('alphaV').textContent = $('alpha').value + '%';
  $('timerV').textContent = $('timer').value + 's';
  $('eraserV').textContent = LV(+$('eraser').value - 20, ['Small', 'Medium', 'Large', 'XL', 'XXL'], 120);
}
function fillRanges() {
  for (const r of document.querySelectorAll('input[type=range]'))
    r.style.setProperty('--p', ((r.value - r.min) / (r.max - r.min) * 100) + '%');
}
function syncUI() { readouts(); fillRanges(); renderPreview(); }
function saveSettings() {
  cfg();
  const s = {opacity, collapsed: $('sidebar').classList.contains('collapsed')};
  for (const id of PERSIST) s[id] = $(id).value;
  for (const id of PERSIST_CHK) s[id] = $(id).checked;
  store.set('settings', s);
}
function loadSettings() {
  const s = store.get('settings'); if (!s) return;
  for (const id of PERSIST) if (s[id] != null) { const old = $(id).value; $(id).value = s[id]; if ($(id).value !== String(s[id])) $(id).value = old; }
  for (const id of PERSIST_CHK) if (s[id] != null) $(id).checked = !!s[id];
  if (s.opacity) for (const k in s.opacity) if (k in opacity) opacity[k] = s.opacity[k];
  if (s.collapsed) setCollapsed(true);
}
for (const id of ['brush', 'size', 'alpha', 'c1', 'c2', 'rainbow', 'smooth', 'timer', 'eraser'])
  for (const ev of ['input', 'change']) $(id).addEventListener(ev, syncUI);
document.addEventListener('input', saveSettings); document.addEventListener('change', saveSettings);

// ---------- sidebar ----------
const sb = $('sidebar');
function setCollapsed(on) {
  sb.classList.toggle('collapsed', on);
  sb.querySelectorAll('.label').forEach(l => { l.inert = on; });   // unreachable by mouse AND keyboard
  $('toggle').setAttribute('aria-expanded', String(!on));
}
$('toggle').onclick = () => { setCollapsed(!sb.classList.contains('collapsed')); saveSettings(); };
sb.querySelectorAll('.ico').forEach(i => i.addEventListener('click', () => {   // tap an icon to open the panel
  if (sb.classList.contains('collapsed')) { setCollapsed(false); saveSettings(); }
}));

// ---------- brush engine ----------
const SIZE_MUL = [0.5, 0.75, 1, 1.6, 2.4];
const scale = () => draw.width / 1280;
const BRUSHES = {
  pen:         {w: 3},
  marker:      {w: 10},
  calligraphy: {min: 2, max: 18, velocity: true},
  highlighter: {w: 24, comp: 'multiply'},
  chalk:       {w: 12, texture: true}
};
const patterns = new Map();
function chalkPattern(ctx, color) {
  if (!patterns.has(color)) {
    const n = document.createElement('canvas'); n.width = n.height = 128;
    const x = n.getContext('2d'), img = x.createImageData(128, 128);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b;
      img.data[i + 3] = Math.random() < 0.55 ? 100 + Math.random() * 155 : 0;
    }
    x.putImageData(img, 0, 0);
    patterns.set(color, ctx.createPattern(n, 'repeat'));
  }
  return patterns.get(color);
}
// seg.alpha is the stroke's opacity. `opaque` draws it solid (used on layers that are composited at seg.alpha later).
function drawSeg(ctx, s, fade = 1, opaque = false) {
  const b = BRUSHES[s.brush];
  ctx.save();
  ctx.globalAlpha = (opaque ? 1 : s.alpha) * fade;
  ctx.globalCompositeOperation = opaque ? 'source-over' : (b.comp || 'source-over');
  ctx.lineWidth = s.w;
  ctx.strokeStyle = b.texture ? chalkPattern(ctx, s.color) : s.color;
  ctx.beginPath();
  if (Math.abs(s.x1 - s.x0) + Math.abs(s.y1 - s.y0) + Math.abs(s.cx - s.x0) + Math.abs(s.cy - s.y0) < 0.01) {
    ctx.fillStyle = ctx.strokeStyle; ctx.arc(s.x0, s.y0, s.w / 2, 0, 7); ctx.fill();   // zero-length (finger held still): a dot
  } else {
    ctx.moveTo(s.x0, s.y0);
    ctx.quadraticCurveTo(s.cx, s.cy, s.x1, s.y1);   // control point = previous raw point, ends at midpoint
    ctx.stroke();
  }
  ctx.restore();
}
function bounds(segs) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, w = 0;
  for (const s of segs) {
    x0 = Math.min(x0, s.x0, s.cx, s.x1); x1 = Math.max(x1, s.x0, s.cx, s.x1);
    y0 = Math.min(y0, s.y0, s.cy, s.y1); y1 = Math.max(y1, s.y0, s.cy, s.y1); w = Math.max(w, s.w);
  }
  const pad = w / 2 + 2, X = Math.max(0, Math.floor(x0 - pad)), Y = Math.max(0, Math.floor(y0 - pad));
  return {x: X, y: Y, w: Math.max(1, Math.min(scratch.width, Math.ceil(x1 + pad)) - X),
                      h: Math.max(1, Math.min(scratch.height, Math.ceil(y1 + pad)) - Y)};
}
// A translucent stroke is drawn solid on a scratch layer, then composited ONCE at its opacity. Drawing each
// segment translucent would stack the overlapping round caps into dots. Only the stroke's bounding box is touched.
function drawGroup(ctx, segs, fadeOf) {
  const a = segs[0].alpha, b = BRUSHES[segs[0].brush];
  if (a < 1) {
    const r = bounds(segs);
    sctx.clearRect(r.x, r.y, r.w, r.h);
    for (const s of segs) drawSeg(sctx, s, fadeOf(s), true);
    ctx.save(); ctx.globalAlpha = a; ctx.globalCompositeOperation = b.comp || 'source-over';
    ctx.drawImage(scratch, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h); ctx.restore();
  } else for (const s of segs) drawSeg(ctx, s, fadeOf(s));
}
function groupBySid(segs) {
  const m = new Map();
  for (const s of segs) { if (!m.has(s.sid)) m.set(s.sid, []); m.get(s.sid).push(s); }
  return m.values();
}
function hslToHex(h) {
  const f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
}

// ---------- brush preview ----------
function renderPreview() {
  const c = cfg(), W = pv.width, H = pv.height, b = BRUSHES[c.brush], mul = SIZE_MUL[c.size - 1] || 1, N = 36, pts = [];
  pvx.clearRect(0, 0, W, H);
  for (let i = 0; i <= N; i++) { const t = i / N; pts.push({x: 26 + t * (W - 52), y: H / 2 + Math.sin(t * Math.PI * 2.2) * H * 0.24}); }
  const segs = []; let m0 = pts[0];
  for (let i = 1; i < N; i++) {
    const p1 = pts[i], mid = {x: (p1.x + pts[i + 1].x) / 2, y: (p1.y + pts[i + 1].y) / 2};
    let w = b.velocity ? b.min + (b.max - b.min) * (0.5 + 0.5 * Math.cos(i / N * Math.PI * 5)) : b.w;
    segs.push({brush: c.brush, sid: 0, color: c.rainbow ? hslToHex(i / N * 300) : c.c[0], alpha: c.alpha, w: w * mul * 1.5,
               x0: m0.x, y0: m0.y, cx: p1.x, cy: p1.y, x1: mid.x, y1: mid.y});
    m0 = mid;
  }
  drawGroup(pvx, segs, () => 1);
}

// ---------- toast ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

// ---------- history: undo / redo ----------
// The drawing is a list of operations (stroke / erase / clear). Undo pops one and replays the rest.
// Operations older than HISTORY_MAX are baked into baseCv so memory stays bounded.
const HISTORY_MAX = 40;
const hist = {ops: [], redo: [], baked: false};
function applyOp(ctx, op) {
  if (op.type === 'stroke') drawGroup(ctx, op.segs, () => 1);
  else if (op.type === 'erase') {
    ctx.save(); ctx.globalCompositeOperation = 'destination-out';
    for (const c of op.circles) { ctx.beginPath(); ctx.arc(c[0], c[1], c[2], 0, 7); ctx.fill(); }
    ctx.restore();
  } else if (op.type === 'clear') ctx.clearRect(0, 0, draw.width, draw.height);
}
function replay() {
  dctx.clearRect(0, 0, draw.width, draw.height);   // user-initiated (undo): the drawing is rebuilt from history
  dctx.drawImage(baseCv, 0, 0);
  for (const op of hist.ops) applyOp(dctx, op);
}
function pushOp(op) {
  hist.ops.push(op); hist.redo.length = 0;
  while (hist.ops.length > HISTORY_MAX) {
    const old = hist.ops.shift(); applyOp(bctx, old);
    if (old.type === 'stroke') hist.baked = true; else if (old.type === 'clear') hist.baked = false;
  }
  histUI();
}
const OP_NAME = {stroke: 'stroke', erase: 'erase', clear: 'clear'};
function doUndo() {
  const op = hist.ops.pop(); if (!op) return false;
  hist.redo.push(op); replay(); histUI(); toast('Undid ' + OP_NAME[op.type]); return true;
}
function doRedo() {
  const op = hist.redo.pop(); if (!op) return false;
  hist.ops.push(op); applyOp(dctx, op); histUI(); toast('Redid ' + OP_NAME[op.type]); return true;
}
function histUI() {
  $('undo').disabled = !hist.ops.length; $('redo').disabled = !hist.redo.length;
  $('undo').title = 'Undo (Ctrl+Z)' + (hist.ops.length ? ' · ' + hist.ops.length + ' step' + (hist.ops.length > 1 ? 's' : '') : '');
  $('redo').title = 'Redo (Ctrl+Y)' + (hist.redo.length ? ' · ' + hist.redo.length + ' step' + (hist.redo.length > 1 ? 's' : '') : '');
}
$('undo').onclick = doUndo; $('redo').onclick = doRedo;
// Ink that can still be on the canvas: only operations after the most recent clear count.
function inkSinceClear() {
  let i = hist.ops.length; while (i > 0 && hist.ops[i - 1].type !== 'clear') i--;
  return {ops: i ? hist.ops.slice(i) : hist.ops, baked: hist.baked && i === 0};
}
function hasInk() { const k = inkSinceClear(); return k.baked || k.ops.some(o => o.type === 'stroke') || fadeSegs.length > 0; }
function clearAll() {
  const had = hasInk();
  dctx.clearRect(0, 0, draw.width, draw.height); fadeSegs.length = 0;      // explicit clear: the only manual clearRect
  fctx.clearRect(0, 0, fadeCv.width, fadeCv.height);
  for (const x of lctx) x.clearRect(0, 0, draw.width, draw.height);
  for (const h of Object.values(hands)) { h.segs = []; h.hist = []; h.liveUsed = false; h.eraseOp = null; h.sm = h.p1 = h.m0 = h.w = h.raw = h.last = null; }
  if (had) { pushOp({type: 'clear'}); toast('Canvas cleared · Ctrl+Z to undo'); }
}
$('clear').onclick = clearAll;
$('fade').addEventListener('change', () => { if (!$('fade').checked) flushFade(); });

// ---------- save ----------
function savePNG() {
  const out = document.createElement('canvas'); out.width = draw.width; out.height = draw.height;
  const x = out.getContext('2d');
  x.translate(out.width, 0); x.scale(-1, 1);                    // the view is mirrored; save what you see
  x.drawImage(draw, 0, 0); x.drawImage(fadeCv, 0, 0);
  for (const l of lives) { x.globalAlpha = parseFloat(l.style.opacity || '1'); x.drawImage(l, 0, 0); }
  out.toBlob(b => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'airsketch-' + Date.now() + '.png';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('Saved PNG (transparent background)');
  }, 'image/png');
}
$('save').onclick = savePNG;

// ---------- keyboard ----------
addEventListener('keydown', e => {
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
  else if (mod && k === 'y') { e.preventDefault(); doRedo(); }
  else if (mod && k === 's') { e.preventDefault(); savePNG(); }
  else if (!mod && (e.key === '?' || k === 'h') && typeof toggleHelp === 'function') { toggleHelp(); }
  else if (k === 'escape' && typeof closeHelp === 'function') closeHelp();
});

// ---------- per-hand state (keyed by tracker slot) ----------
const hands = {};
const newHand = idx => ({idx, sm: null, raw: null, p1: null, m0: null, w: null, hue: 0, sid: 0, brush: 'pen', alpha: 1,
  segs: [], liveUsed: false, hist: [], last: null, lastFade: false, missed: 0, eraseOp: null});
const fadeSegs = [];
const TRIM_MAX = 4;      // max segments dropped from a stroke's end (finger-lift hook)
const SEED_MAX = 3;      // max frames recovered at a stroke's start (lost to the on-debounce)
const MISS_GRACE = 6;    // frames a hand may vanish mid-stroke before the stroke is ended
let strokeCounter = 0;

function strokeWidth(b, h, p0, p1, mul) {
  const s = scale();
  if (!b.velocity) return b.w * s * mul;
  const speed = Math.hypot(p1.x - p0.x, p1.y - p0.y) / s;         // px per frame, resolution independent
  const target = Math.max(b.min, b.max - speed * 0.35) * s * mul;   // fast = thin, slow = thick
  h.w = h.w == null ? target : h.w * 0.7 + target * 0.3;
  return h.w;
}

// A stroke lives on its hand's live layer until the pen lifts, so its tail can still be trimmed.
// Fade strokes go straight to the fade list (and are trimmed from there).
function emit(h, seg, fade) {
  seg.live = !fade;
  h.segs.push(seg);
  if (fade) fadeSegs.push(seg);
  else {
    const k = Math.min(h.idx, 1);
    lives[k].style.opacity = seg.alpha;
    drawSeg(lctx[k], seg, 1, true);
    h.liveUsed = true;
  }
  h.last = seg; h.lastFade = fade;
}

function onDraw(i, h, tip, c, down) {
  const p = {x: tip[0] * draw.width, y: tip[1] * draw.height};
  const move = h.raw ? Math.hypot(p.x - h.raw.x, p.y - h.raw.y) : 0;   // raw finger travel this frame
  if (move > draw.width * 0.2) endStroke(h);    // tracking teleport: never join across a big gap
  h.raw = p;
  // adaptive smoothing: steady when slow (kills jitter), responsive when fast (kills lag)
  const k = c.smooth * (1 - Math.min(0.85, move / (draw.width * 0.03)));
  h.sm = h.sm ? {x: h.sm.x * k + p.x * (1 - k), y: h.sm.y * k + p.y * (1 - k)} : p;
  if (!h.p1) { h.p1 = h.sm; h.m0 = h.sm; h.sid = ++strokeCounter; h.brush = c.brush; h.alpha = c.alpha; return; }
  const mid = {x: (h.p1.x + h.sm.x) / 2, y: (h.p1.y + h.sm.y) / 2};
  let color = c.c[Math.min(i, 1)];
  if (c.rainbow) { h.hue = (h.hue + 4) % 360; color = hslToHex(h.hue); }
  const b = BRUSHES[h.brush];                    // brush and opacity are fixed for the whole stroke
  emit(h, {brush: h.brush, alpha: h.alpha, sid: h.sid, color, down, w: strokeWidth(b, h, h.p1, h.sm, SIZE_MUL[c.size - 1]),
           x0: h.m0.x, y0: h.m0.y, cx: h.p1.x, cy: h.p1.y, x1: mid.x, y1: mid.y, t: performance.now()}, c.fade);
  h.p1 = h.sm; h.m0 = mid;
}
function commitStroke(h) {
  const live = h.segs.filter(s => s.live);
  if (h.liveUsed) lctx[Math.min(h.idx, 1)].clearRect(0, 0, draw.width, draw.height);   // transient buffer, not the drawing
  if (live.length) { drawGroup(dctx, live, () => 1); pushOp({type: 'stroke', segs: live}); }
  h.segs = []; h.liveUsed = false;
}
function endStroke(h) {
  if (h.p1 && h.m0 && h.last) {
    // Lifting a finger moves the tip while the pen is still 'down' for a few debounce frames.
    // Drop that hook: trailing segments recorded after the strict pen-down test failed.
    let n = 0;
    while (n < TRIM_MAX && h.segs.length && h.segs[h.segs.length - 1].down === false) {
      const sg = h.segs.pop(); n++;
      if (!sg.live) { const j = fadeSegs.lastIndexOf(sg); if (j >= 0) fadeSegs.splice(j, 1); }
    }
    if (n === 0 && (h.m0.x !== h.p1.x || h.m0.y !== h.p1.y)) {   // finish the half-segment still pending
      const a = h.m0, b = h.p1;
      emit(h, {...h.last, x0: a.x, y0: a.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, x1: b.x, y1: b.y,
               t: performance.now(), down: true}, h.lastFade);
    }
  }
  commitStroke(h);
  h.sm = h.p1 = h.m0 = h.w = h.raw = h.last = null;
}
// Frames just before the stroke officially started that already passed the strict pen-down test.
function seedPoints(h) {
  const out = [];
  for (let k = h.hist.length - 2; k >= 0 && out.length < SEED_MAX; k--) {
    if (!h.hist[k].down) break;
    out.unshift(h.hist[k]);
  }
  return out;
}

// ---------- eraser ----------
// Would an eraser circle touch any ink? Checked against stroke geometry (no pixel read-back), so an erase
// over empty canvas does not create a do-nothing undo step.
function eraseHits(x, y, r) {
  const k = inkSinceClear();
  if (k.baked) return true;
  for (const op of k.ops) if (op.type === 'stroke')
    for (const s of op.segs) if (Math.hypot(s.x1 - x, s.y1 - y) < r + s.w / 2) return true;
  return false;
}
function onErase(center, c, h) {
  const x = center[0] * draw.width, y = center[1] * draw.height, r = c.eraser * scale();
  dctx.save(); dctx.globalCompositeOperation = 'destination-out';
  dctx.beginPath(); dctx.arc(x, y, r, 0, 7); dctx.fill(); dctx.restore();
  if (h.eraseOp && hist.ops[hist.ops.length - 1] !== h.eraseOp) h.eraseOp = null;   // something newer happened: start a new step
  if (!h.eraseOp && eraseHits(x, y, r)) { h.eraseOp = {type: 'erase', circles: []}; pushOp(h.eraseOp); }
  if (h.eraseOp) h.eraseOp.circles.push([x, y, r]);
  for (let k = fadeSegs.length - 1; k >= 0; k--)
    if (Math.hypot(fadeSegs[k].x1 - x, fadeSegs[k].y1 - y) < r) fadeSegs.splice(k, 1);
}

// ---------- fade layer ----------
function flushFade() {
  for (const segs of groupBySid(fadeSegs)) { drawGroup(dctx, segs, () => 1); pushOp({type: 'stroke', segs}); }
  fadeSegs.length = 0;
  fctx.clearRect(0, 0, fadeCv.width, fadeCv.height);
}
let lastFadeDraw = 0;
function renderFade(ts = performance.now()) {
  if ((fadeSegs.length || fadeCv.dataset.dirty) && ts - lastFadeDraw >= 33) {   // ~30 Hz is plenty for a fade
    lastFadeDraw = ts;
    fctx.clearRect(0, 0, fadeCv.width, fadeCv.height);   // clears only because segments expire
    const now = performance.now(), life = cfg().timer;
    for (let k = fadeSegs.length - 1; k >= 0; k--)
      if (now - fadeSegs[k].t >= life) { fadeSegs.splice(0, k + 1); break; }   // time-ordered
    for (const segs of groupBySid(fadeSegs)) drawGroup(fctx, segs, s => 1 - (now - s.t) / life);
    fadeCv.dataset.dirty = fadeSegs.length ? '1' : '';
  }
  requestAnimationFrame(renderFade);
}

// ---------- tracking overlay (diagnostic) ----------
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
let dbgDirty = false;
function drawDebug(msg) {
  const on = $('dbg-on').checked;
  if (!on && !dbgDirty) return;
  dbgctx.clearRect(0, 0, dbg.width, dbg.height); dbgDirty = on;
  if (!on) return;
  const W = dbg.width, H = dbg.height;
  for (const hd of msg.hands) {
    if (!hd.lm) continue;
    const col = hd.mode === 'draw' ? '#b6f03c' : hd.mode === 'erase' ? '#ff5468' : '#ffffff';
    dbgctx.strokeStyle = col; dbgctx.fillStyle = col; dbgctx.lineWidth = 3 * scale();
    dbgctx.beginPath();
    for (const [a, b] of BONES) { dbgctx.moveTo(hd.lm[a][0] * W, hd.lm[a][1] * H); dbgctx.lineTo(hd.lm[b][0] * W, hd.lm[b][1] * H); }
    dbgctx.stroke();
    for (const p of hd.lm) { dbgctx.beginPath(); dbgctx.arc(p[0] * W, p[1] * H, 4 * scale(), 0, 7); dbgctx.fill(); }
  }
}

// ---------- results from the tracker ----------
function onResult(msg) {
  const c = cfg(), seen = new Set(), stageW = draw.clientWidth || 1;
  const paused = typeof helpOpen !== 'undefined' && helpOpen;          // instruction page open: detect, do not draw
  if (typeof helpLive === 'function') helpLive(msg.hands);
  drawDebug(msg);
  for (const hd of msg.hands) {
    seen.add(hd.i);
    const h = hands[hd.i] ||= newHand(hd.i);
    h.missed = 0;
    h.hist.push({x: hd.tip[0], y: hd.tip[1], down: hd.down === true});
    if (h.hist.length > 6) h.hist.shift();
    const cur = $('cur' + Math.min(hd.i, 1));
    if (hd.mode === 'draw' && !paused) {
      if (!h.p1) for (const sp of seedPoints(h)) onDraw(hd.i, h, [sp.x, sp.y], c, true);   // recover the start
      onDraw(hd.i, h, hd.tip, c, hd.down !== false);
    } else endStroke(h);
    if (hd.mode === 'erase' && !paused) onErase(hd.center, c, h); else h.eraseOp = null;
    const [px, py] = hd.mode === 'erase' ? hd.center : hd.tip;
    const r = hd.mode === 'erase' ? c.eraser * scale() * stageW / draw.width : 7;
    Object.assign(cur.style, {display: 'block', left: px * 100 + '%', top: py * 100 + '%', width: r * 2 + 'px', height: r * 2 + 'px'});
    cur.classList.toggle('erase', hd.mode === 'erase');
    cur.classList.toggle('down', hd.mode === 'draw');            // green = pen down
  }
  for (const i in hands) if (!seen.has(+i) && ++hands[i].missed > MISS_GRACE) {   // bridge short dropouts mid-stroke
    endStroke(hands[i]); hands[i].hist = []; hands[i].eraseOp = null; $('cur' + Math.min(i, 1)).style.display = 'none';
  }
}

// ---------- transport ----------
const MP_W = 960;   // bigger probe = better landmarks when the hand is small or far away
let ws, busy = false, probe, pctx, lastSend = 0, gotFirst = false;
function pump() {
  if (!ws || ws.readyState !== 1 || !probe) return;
  if (busy && performance.now() - lastSend > 2000) busy = false;   // a reply got lost: do not stall forever
  if (busy) return;
  if (video.readyState < 2) { setTimeout(pump, 30); return; }       // camera still warming up: retry
  busy = true; lastSend = performance.now();                        // one frame in flight (backpressure)
  pctx.drawImage(video, 0, 0, probe.width, probe.height);
  probe.toBlob(b => {
    if (b && ws.readyState === 1) ws.send(b);
    else { busy = false; setTimeout(pump, 30); }
  }, 'image/jpeg', 0.7);
}
setInterval(pump, 1000);                                            // watchdog
function setStatus(text, live) { const s = $('status'); s.textContent = text; s.className = live ? 'live' : ''; }
function connect() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => { setStatus('connected…'); busy = false; gotFirst = false; pump(); };
  ws.onmessage = e => {
    busy = false;
    if (!gotFirst) { gotFirst = true; setStatus('live', true); }
    onResult(JSON.parse(e.data)); pump();
  };
  ws.onclose = () => { setStatus('reconnecting…'); busy = false; setTimeout(connect, 1000); };
}
const CAM_ERR = {
  InsecureContext: 'Camera blocked: open this page as http://localhost:8000 (or use https).',
  NotAllowedError: 'Camera permission denied: allow it in the address bar, then reload.',
  NotFoundError: 'No camera found.',
  NotReadableError: 'Camera is busy: close other apps or tabs using it, then reload.'
};
async function init() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    throw Object.assign(new Error('x'), {name: 'InsecureContext'});
  const stream = await navigator.mediaDevices.getUserMedia({video: {width: {ideal: 1920}, height: {ideal: 1080}}});
  video.srcObject = stream;
  await new Promise(r => video.onloadedmetadata = r);
  const W = video.videoWidth, H = video.videoHeight;
  for (const c of [draw, fadeCv, scratch, baseCv, dbg, ...lives]) { c.width = W; c.height = H; }   // attributes = real pixel resolution
  roundAll(); syncUI(); histUI();
  probe = document.createElement('canvas'); probe.width = MP_W; probe.height = Math.round(MP_W * H / W);
  pctx = probe.getContext('2d');
  connect(); requestAnimationFrame(renderFade);
}
loadSettings(); syncUI(); histUI();
init().catch(e => setStatus(CAM_ERR[e.name] || 'Camera error: ' + e.message));
