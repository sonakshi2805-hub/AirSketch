/* AirSketch instruction page: labelled hand diagrams + animated demos. Pure DOM/SVG, no dependencies.
   Loaded after app.js (uses its $ and store). */
let helpOpen = false;
let helpTab = 'draw';
let demoRAF = 0;

// ---------- hand diagrams ----------
const FX = [58, 78, 98, 118], FH = [78, 90, 82, 64];   // 19px-wide fingers across the 84px palm                 // finger x positions / extended heights
const POSES = {
  point: {ext: [1, 0, 0, 0], thumb: 'in',  glow: [0]},
  peace: {ext: [1, 1, 0, 0], thumb: 'in',  glow: [0, 1]},
  palm:  {ext: [1, 1, 1, 1], thumb: 'out', glow: [0, 1, 2, 3]}
};
const ANCHOR = {point: [67.5, 48], peace: [67.5, 48], palm: [100, 165]};   // the point the app follows

function handMarkup(name, glowOn = true) {
  const p = POSES[name]; let behind = '', front = '';
  behind += '<rect class="h-arm" x="72" y="198" width="56" height="72" rx="20"/>';
  if (p.thumb === 'out') behind += '<rect class="h-fin" x="52.5" y="122" width="19" height="68" rx="9.5" transform="rotate(-38 62 190)"/>';
  p.ext.forEach((e, i) => {
    const x = FX[i];
    if (e) behind += `<rect class="h-fin${glowOn && p.glow.includes(i) ? ' on' : ''}" x="${x}" y="${126 - FH[i]}" width="19" height="${FH[i] + 10}" rx="9.5"/>`;
    else front += `<rect class="h-fin curl" x="${x}" y="110" width="19" height="42" rx="9.5"/><path class="h-fold" d="M${x + 4} 138q5.5 5 11 0"/>`;
  });
  if (p.thumb !== 'out') front += '<rect class="h-fin curl" x="62" y="152" width="52" height="17" rx="8.5" transform="rotate(7 88 160)"/>';
  return `${behind}<rect class="h-palm" x="58" y="116" width="84" height="92" rx="26"/>${front}`;
}

function poseDiagram(name) {
  const A = (x, y) => [x + 14, y + 10];
  const note = (from, to, lines) => {
    const [x1, y1] = A(from[0], from[1]);
    return `<path class="lead" d="M${x1} ${y1}L${to[0] - 6} ${to[1]}"/><circle class="lead-dot" cx="${x1}" cy="${y1}" r="3.2"/>` +
      lines.map((t, i) => `<text class="note${i ? ' sub' : ''}" x="${to[0]}" y="${to[1] + 4 + i * 15}">${t}</text>`).join('');
  };
  let extra = '', notes = '';
  const tip = A(67.5, 48);
  if (name === 'point') {
    extra = `<circle class="pulse" cx="${tip[0]}" cy="${tip[1]}" r="7"/>`;
    notes = note([68, 62], [186, 44], ['Index finger', 'straight up']) +
            note([89, 128], [186, 112], ['Middle · ring · pinky', 'curled in']) +
            note([90, 162], [186, 180], ['Thumb', 'ignored']);
  } else if (name === 'peace') {
    extra = `<circle class="pulse" cx="${tip[0]}" cy="${tip[1]}" r="7"/>`;
    notes = note([89, 48], [186, 38], ['Index + middle', 'both straight up']) +
            note([117, 130], [186, 112], ['Ring · pinky', 'curled in']) +
            note([90, 162], [186, 180], ['Pen is up:', 'the tip stays put']);
  } else {
    const c = A(100, 165);
    extra = `<circle class="erase-ring" cx="${c[0]}" cy="${c[1]}" r="64"/>`;
    notes = note([68, 62], [186, 44], ['All four fingers', 'straight & open']) +
            note([100, 165], [186, 150], ['Eraser follows', 'your palm centre']);
  }
  return `<svg viewBox="0 0 340 290" role="img" aria-label="Hand pose: ${name}"><g transform="translate(14 10)">${handMarkup(name)}</g>${extra}${notes}</svg>`;
}

function angleDiagram() {
  const arc = (P, A, B, r) => {
    const a1 = Math.atan2(A[1] - P[1], A[0] - P[0]), a2 = Math.atan2(B[1] - P[1], B[0] - P[0]);
    const sweep = ((a2 - a1 + 2 * Math.PI) % (2 * Math.PI)) < Math.PI ? 1 : 0;
    return `<path class="arc" d="M${P[0] + r * Math.cos(a1)} ${P[1] + r * Math.sin(a1)} A${r} ${r} 0 0 ${sweep} ${P[0] + r * Math.cos(a2)} ${P[1] + r * Math.sin(a2)}"/>`;
  };
  const finger = (pts, cls) => `<polyline class="bone ${cls}" points="${pts.map(p => p.join(',')).join(' ')}"/>` +
    pts.map(p => `<circle class="joint" cx="${p[0]}" cy="${p[1]}" r="6"/>`).join('');
  const s = [[30, 62], [110, 62], [178, 62], [236, 62]], b = [[30, 190], [110, 190], [150, 150], [140, 108]];
  return `<svg viewBox="0 0 330 250" role="img" aria-label="Finger joint angle">
    ${finger(s, 'ok')}${arc(s[1], s[0], s[2], 28)}
    <text class="note" x="30" y="26">Straight · about 180°</text><text class="note sub" x="30" y="42">pen down (needs &gt; 160° to start)</text>
    ${finger(b, 'no')}${arc(b[1], b[0], b[2], 28)}
    <text class="note" x="184" y="168">Curled · under 140°</text><text class="note sub" x="184" y="184">pen up — lift or hover</text>
    <text class="note sub" x="30" y="222">The app measures the middle joint of each finger,</text><text class="note sub" x="30" y="238">so it works at any hand angle.</text></svg>`;
}

// ---------- animated demos ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

function scrib(cx, cy) { return `M${cx - 24} ${cy + 6} l10 -13 l10 13 l10 -13 l10 13 l10 -13`; }
const FACE = 'M240 62 A92 92 0 1 1 240 246 A92 92 0 1 1 240 62';
const ERASE_C = [[110, 118], [175, 188], [240, 112], [305, 190], [370, 122]];
const ERASE_ROUTE = [[64, 150], ...ERASE_C, [428, 150]];
const SCENES = {
  draw: {T: 7.5, ink: [['M118 208 C112 98 252 78 258 168 C262 242 168 236 182 166 C196 98 330 96 366 184', '#ff4d8d']], hands: 1,
    step(t, S) {
      const f = ease(clamp(t / 4.8, 0, 1)); S.ink(0, f);
      const p = S.pt(0, f); S.hand(0, 'point', p.x, p.y); S.ring(0, p.x, p.y, '#b6f03c');
      S.chip(f < 1 ? 'PEN DOWN · one smooth stroke' : 'DONE · loops stay in one go', f < 1 ? '#b6f03c' : '#ffffff');
    }},
  hover: {T: 12, ink: [[FACE, '#ff4d8d'], ['M200 120 L200 146', '#27d3f5'], ['M280 120 L280 146', '#27d3f5'], ['M192 178 Q240 230 288 178', '#ffa62b']], hands: 1,
    legs: [{draw: 0, dur: 3.4}, {move: 1, from: 0, dur: 1}, {draw: 1, dur: .7}, {move: 2, from: 1, dur: .8}, {draw: 2, dur: .7},
           {move: 3, from: 2, dur: 1}, {draw: 3, dur: 1.9}, {hold: 3, dur: 2.5}],
    step(t, S) {
      const L = this.legs; let acc = 0, cur = L.length - 1, u = 1;
      for (let i = 0; i < L.length; i++) { if (t < acc + L[i].dur) { cur = i; u = (t - acc) / L[i].dur; break; } acc += L[i].dur; }
      const prog = [0, 0, 0, 0]; for (let i = 0; i < cur; i++) if (L[i].draw != null) prog[L[i].draw] = 1;
      const leg = L[cur], e = ease(u); let p, pose, col, text, tv = null;
      if (leg.draw != null) { prog[leg.draw] = e; p = S.pt(leg.draw, e); pose = 'point'; col = '#b6f03c'; text = 'PEN DOWN · drawing'; }
      else if (leg.move != null) {
        const a = S.pt(leg.from, 1), b = S.pt(leg.move, 0); p = {x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e)};
        pose = 'peace'; col = '#ffffff'; text = 'PEN UP · move freely, no trail'; tv = [a, b];
      } else { p = S.pt(3, 1); pose = 'point'; col = '#ffffff'; text = 'DONE · 4 strokes, no stray lines'; prog.fill(1); }
      prog.forEach((f, i) => S.ink(i, f)); S.travel(tv);
      S.hand(0, pose, p.x, p.y); S.ring(0, p.x, p.y, col); S.chip(text, col);
    }},
  erase: {T: 7, ink: ERASE_C.map((c, i) => [scrib(c[0], c[1]), ['#ff4d8d', '#27d3f5', '#b6f03c', '#ffa62b', '#8b5cf6'][i]]), hands: 1, whole: true,
    step(t, S) {
      const u = ease(clamp(t / 4.8, 0, 1)), n = ERASE_ROUTE.length - 1, f = u * n, i = Math.min(n - 1, Math.floor(f)), k = f - i;
      const x = lerp(ERASE_ROUTE[i][0], ERASE_ROUTE[i + 1][0], k), y = lerp(ERASE_ROUTE[i][1], ERASE_ROUTE[i + 1][1], k);
      ERASE_C.forEach((c, j) => S.ink(j, f >= j + 1 - 0.1 ? 0 : 1));       // wiped once the palm reaches it
      S.hand(0, 'palm', x, y, -4); S.ring(0, x, y, '#ff5468', 42);
      S.chip(u < 1 ? 'ERASING · open palm' : 'CLEAN · close your hand to stop', '#ff5468');
    }},
  two: {T: 7.5, ink: [['M150 88 A72 72 0 1 1 150 232 A72 72 0 1 1 150 88', '#ff4d8d'], ['M268 222 C300 84 336 84 352 150 S404 236 436 104', '#27d3f5']], hands: 2,
    step(t, S) {
      const f0 = ease(clamp(t / 5.2, 0, 1)), f1 = ease(clamp((t - .5) / 5.2, 0, 1));
      S.ink(0, f0); S.ink(1, f1);
      const a = S.pt(0, f0), b = S.pt(1, f1);
      S.hand(0, 'point', a.x, a.y, -10); S.ring(0, a.x, a.y, '#ff4d8d'); S.hand(1, 'point', b.x, b.y, 8); S.ring(1, b.x, b.y, '#27d3f5');
      S.chip('TWO HANDS · each on its own', '#b6f03c');
    }}
};

function demoMarkup(kind) {
  const sc = SCENES[kind];
  const hand = id => `<g id="dh${id}" class="dhand">` + ['point', 'peace', 'palm'].map(p =>
    `<g class="pose-${p}" style="display:none"><g transform="scale(.34) translate(${-ANCHOR[p][0]} ${-ANCHOR[p][1]})">${handMarkup(p, false)}</g></g>`).join('') + '</g>';
  const guides = sc.ink.map(([d]) => `<path class="guide" d="${d}"/>`).join('');
  const inks = sc.ink.map(([d, c], i) => `<path class="ink" data-i="${i}" d="${d}" pathLength="1" stroke="${c}"/>`).join('');
  const rings = Array.from({length: sc.hands}, (_, i) => `<circle id="dr${i}" class="ring" r="10"/>`).join('');
  const hands = Array.from({length: sc.hands}, (_, i) => hand(i)).join('');
  const legend = kind === 'two' ? '<g class="legend"><circle cx="30" cy="278" r="5" fill="#ff4d8d"/><text x="42" y="282">Hand 1</text><circle cx="110" cy="278" r="5" fill="#27d3f5"/><text x="122" y="282">Hand 2</text></g>' : '';
  return `<svg id="demo-svg" viewBox="0 0 480 300" role="img" aria-label="Animated demo">
    <defs><linearGradient id="dm-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#171338"/><stop offset="1" stop-color="#211a50"/></linearGradient>
      <pattern id="dm-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="rgba(255,255,255,.05)"/></pattern></defs>
    <rect class="dbg" width="480" height="300"/><rect width="480" height="300" fill="url(#dm-grid)"/>
    ${guides}${inks}<line id="dtravel" class="travel" x1="0" y1="0" x2="0" y2="0" opacity="0"/>${rings}${hands}
    <g transform="translate(16 16)"><rect class="dchip" id="dchip" width="268" height="28" rx="14"/><circle id="dchip-dot" cx="16" cy="14" r="5"/><text id="dchip-t" class="dchip-t" x="30" y="19"></text></g>${legend}</svg>`;
}

function bindScene() {
  const svg = $('demo-svg'), inks = [...svg.querySelectorAll('.ink')], lens = inks.map(p => p.getTotalLength());
  const hands = [0, 1].map(i => svg.querySelector('#dh' + i)), rings = [0, 1].map(i => svg.querySelector('#dr' + i));
  const chip = svg.querySelector('#dchip-t'), dot = svg.querySelector('#dchip-dot'), box = svg.querySelector('#dchip'), tv = svg.querySelector('#dtravel');
  return {
    ink(i, f) { const p = inks[i]; p.style.opacity = f <= 0.001 ? 0 : 1; p.style.strokeDasharray = '1 1'; p.style.strokeDashoffset = 1 - f; },
    pt(i, f) { return inks[i].getPointAtLength(lens[i] * clamp(f, 0, 1)); },
    hand(i, pose, x, y, rot = -10) {
      const g = hands[i]; if (!g) return;
      g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot})`);
      for (const q of ['point', 'peace', 'palm']) g.querySelector('.pose-' + q).style.display = q === pose ? '' : 'none';
    },
    ring(i, x, y, col, r = 10) { const c = rings[i]; if (!c) return; c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', r); c.style.stroke = col; c.style.fill = col + '26'; },
    chip(text, col) { chip.textContent = text; dot.style.fill = col; box.setAttribute('width', 44 + text.length * 7.6); },
    travel(seg) {
      if (!seg) { tv.setAttribute('opacity', 0); return; }
      tv.setAttribute('x1', seg[0].x); tv.setAttribute('y1', seg[0].y); tv.setAttribute('x2', seg[1].x); tv.setAttribute('y2', seg[1].y); tv.setAttribute('opacity', 1);
    }
  };
}
function startDemo(kind) {
  stopDemo();
  const S = bindScene(), sc = SCENES[kind];
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { sc.step(sc.T * 0.8, S); return; }
  const t0 = performance.now();
  const tick = now => { sc.step(((now - t0) / 1000) % sc.T, S); demoRAF = requestAnimationFrame(tick); };
  demoRAF = requestAnimationFrame(tick);
}
function stopDemo() { cancelAnimationFrame(demoRAF); demoRAF = 0; }

// ---------- content ----------
const HELP = {
  draw: {tab: '☝ Draw', title: 'Draw with one finger', pose: 'point', scene: 'draw',
    steps: ['Raise your <b>index finger</b> and curl the other three fingers in. Your thumb can do whatever is comfortable.',
            'Move your fingertip. The ring on screen turns <b>green</b> while the pen is down.',
            'Keep going in <b>one smooth motion</b> for circles, loops and closed shapes. Short tracking blips are bridged for you.'],
    tip: ['Draw slowly the first time. Smoothing and Size live in the sidebar, and the preview shows your brush.', '']},
  lift: {tab: '✌ Lift & move', title: 'Move without leaving a trail', pose: 'peace', scene: 'hover',
    steps: ['Finished a stroke? <b>Raise your middle finger</b> too (index + middle up). The pen lifts and your fingertip stays exactly where it is.',
            'Travel to the next spot. The ring is <b>white</b> while the pen is up, and nothing is drawn.',
            'Curl the middle finger again to start a new stroke right there. You can also just curl your index finger to lift.'],
    tip: ['Drawing a face? Outline, then lift, eye, lift, eye, lift, smile. Four strokes, no stray lines.', '']},
  erase: {tab: '✋ Erase', title: 'Erase with an open palm', pose: 'palm', scene: 'erase',
    steps: ['Show an <b>open palm</b> to the camera with all four fingers straight. Hold it for a moment.',
            'A <b>red circle</b> follows the centre of your palm. Sweep it over what you want gone. Size is in the sidebar.',
            'Close your hand or point again to stop. Made a mistake? <span class="kbd">Ctrl</span> <span class="kbd">Z</span> brings it back.'],
    tip: ['Waving a flat hand by accident? Erasing needs a short hold, and every erase can be undone.', 'warn']},
  two: {tab: '🙌 Two hands', title: 'Two hands, two pens', pose: 'point', scene: 'two',
    steps: ['Point with <b>both index fingers</b>. Each hand has its own colour (set in the sidebar) and its own stroke.',
            'Hands can do different jobs at once: one draws while the other erases or hovers.',
            'Keep a little space between your hands. If they cross, AirSketch tracks their direction and keeps them apart.'],
    tip: ['Turn on <b>Show tracking</b> in the sidebar to see exactly what the camera sees.', '']}
};
const SHORTCUTS = [['Undo', '<span class="kbd">Ctrl</span> <span class="kbd">Z</span>'], ['Redo', '<span class="kbd">Ctrl</span> <span class="kbd">Y</span>'],
  ['Save as PNG', '<span class="kbd">Ctrl</span> <span class="kbd">S</span>'], ['Open this page', '<span class="kbd">?</span> or <span class="kbd">H</span>'], ['Close this page', '<span class="kbd">Esc</span>']];

function paneHTML(id) {
  if (id === 'tips') {
    return `<div class="stack"><div class="card"><h3>Set-up that tracks best</h3><ul class="tips">
        <li><b>Light your hand from the front.</b> Avoid a bright window behind you.</li>
        <li><b>Sit 40–80 cm away</b> so your whole hand is in view. A fingertip at the screen edge is fine.</li>
        <li><b>Plain background wins.</b> A face right behind your hand can confuse any camera tracker. Turn on <i>Show tracking</i> to see what it sees.</li>
        <li><b>One tab only.</b> Each tab runs its own tracker.</li>
        <li><b>Smoothing:</b> raise it for steadier lines, lower it for snappier response.</li></ul></div>
      <div class="card"><h3>Shortcuts</h3><table class="keys">${SHORTCUTS.map(([a, k]) => `<tr><td>${a}</td><td>${k}</td></tr>`).join('')}</table></div></div>
      <div class="stack"><div class="card poses"><h3>How it tells draw from lift</h3>${angleDiagram()}</div>
      <div class="callout">Every stroke, erase and clear is one undo step, so experiment freely.</div></div>`;
  }
  const h = HELP[id];
  return `<div class="stack"><div class="card demo">${demoMarkup(h.scene)}</div>
      <div><h3 class="stepshead">${h.title}</h3><ol class="steps">${h.steps.map(s => `<li><span>${s}</span></li>`).join('')}</ol></div></div>
    <div class="stack"><div class="card poses"><h3>Hand pose</h3>${poseDiagram(h.pose)}</div>
      <div class="callout ${h.tip[1]}">${h.tip[0]}</div></div>`;
}

// ---------- open / close / tabs ----------
function buildHelp() {
  const ids = [...Object.keys(HELP), 'tips'], names = {...Object.fromEntries(ids.filter(i => HELP[i]).map(i => [i, HELP[i].tab])), tips: '💡 Tips & shortcuts'};
  $('help').innerHTML = `<div class="sheet">
    <header><div><h2 id="help-title">How to <em>AirSketch</em></h2><p>Draw in the air with your fingertip. Four gestures and you are set.</p></div>
      <button class="btn" id="help-close" type="button" style="width:auto">Close · Esc</button></header>
    <div class="tabs" role="tablist" id="help-tabs">${ids.map(i => `<button class="tab" role="tab" data-tab="${i}" id="tab-${i}" aria-selected="false" tabindex="-1">${names[i]}</button>`).join('')}</div>
    <div class="pane" id="help-pane" role="tabpanel"></div>
    <div class="live"><b>Try it:</b><span id="live-mode"><span class="chip">No hand in view</span></span>
      <span class="note">Drawing is paused while this page is open, so practise freely.</span>
      <button class="btn primary" id="help-go" type="button" style="width:auto">Start drawing</button></div></div>`;
  $('help-close').onclick = $('help-go').onclick = closeHelp;
  $('help-tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) selectTab(b.dataset.tab); });
  $('help-tabs').addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = [...document.querySelectorAll('.tab')], i = tabs.findIndex(t => t.dataset.tab === helpTab);
    const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; selectTab(n.dataset.tab); n.focus();
  });
  $('help').addEventListener('click', e => { if (e.target === $('help')) closeHelp(); });
}
function selectTab(id) {
  helpTab = id; stopDemo();
  document.querySelectorAll('.tab').forEach(t => { const on = t.dataset.tab === id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; });
  $('help-pane').innerHTML = paneHTML(id);
  if (HELP[id]) startDemo(HELP[id].scene);
}
function openHelp(tab) {
  if (!$('help-pane')) buildHelp();
  helpOpen = true; $('help').hidden = false; selectTab(tab || helpTab); $('tab-' + helpTab).focus();
}
function closeHelp() {
  if (!helpOpen) return;
  helpOpen = false; $('help').hidden = true; stopDemo(); $('help-open').focus();
}
function toggleHelp() { helpOpen ? closeHelp() : openHelp(); }
function helpLive(hands) {                       // called by app.js for every tracker result
  if (!helpOpen) return;
  const el = $('live-mode'); if (!el) return;
  el.innerHTML = hands.length ? hands.map(h => {
    const k = h.mode === 'draw' ? ['draw', 'Draw · pen down'] : h.mode === 'erase' ? ['erase', 'Erase'] : h.down ? ['ready', 'Pointing · ready'] : ['up', 'Pen up'];
    return `<span class="chip ${k[0]}">Hand ${h.i + 1}: ${k[1]}</span>`;
  }).join('') : '<span class="chip">No hand in view</span>';
}
$('help-open').onclick = $('help-open2').onclick = () => openHelp();
// First visit: show the guide once (skipped for automation and when storage is unavailable).
if (store.ok && !store.get('seenHelp') && !navigator.webdriver) { store.set('seenHelp', 1); openHelp(); }
