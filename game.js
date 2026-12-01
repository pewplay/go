// ================================================================
//  GO — PewPlay
//  @bg #2a1e14
//  @accent #e0a95a
//  @files art.js
//  Il gioco del Go su goban 9×9 o 13×13: catture, ko, suicidio vietato,
//  punteggio ad area con komi 6,5. Computer per principianti o 2 giocatori.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store } = PP;
  const A = PP.art;

  const GAME_ID = 'go';
  const SIZES = [{ label: '9 × 9', desc: 'Quick games, about 15 minutes', n: 9 }, { label: '13 × 13', desc: 'More room for strategy', n: 13 }];
  const OPP = ['Computer', '2 players'];
  const KOMI = 6.5;

  let sizeIdx = 0, opp = 0;
  let N, board, turn, ko, caps, history, passes, over, lastMove, thinking, humanColor, terr, hover, msg;
  let geo = {}, btns = {};

  // ── REGOLE ──────────────────────────────────────
  const nb = i => { const x = i % N, y = (i / N) | 0, r = []; if (x > 0) r.push(i - 1); if (x < N - 1) r.push(i + 1); if (y > 0) r.push(i - N); if (y < N - 1) r.push(i + N); return r; };
  let NB;
  function group(b, i) {
    const c = b[i], stones = [i], libs = new Set(), seen = new Set([i]);
    for (let k = 0; k < stones.length; k++) for (const j of NB[stones[k]]) {
      if (b[j] === 0) libs.add(j);
      else if (b[j] === c && !seen.has(j)) { seen.add(j); stones.push(j); }
    }
    return { stones, libs };
  }
  // prova una mossa: restituisce il nuovo stato o null se illegale
  function tryPlay(b, i, c, koPoint) {
    if (b[i] !== 0 || i === koPoint) return null;
    const nbd = b.slice(); nbd[i] = c;
    let captured = [];
    for (const j of NB[i]) if (nbd[j] === 3 - c) { const g = group(nbd, j); if (!g.libs.size) { for (const s of g.stones) nbd[s] = 0; captured = captured.concat(g.stones); } }
    const own = group(nbd, i);
    if (!own.libs.size) return null;                        // suicidio
    const newKo = captured.length === 1 && own.stones.length === 1 && own.libs.size === 1 ? captured[0] : -1;
    return { b: nbd, captured, ko: newKo, libs: own.libs.size, size: own.stones.length };
  }

  function start() {
    N = SIZES[sizeIdx].n;
    NB = Array.from({ length: N * N }, (_, i) => nb(i));
    board = new Array(N * N).fill(0);
    turn = 1; ko = -1; caps = [0, 0, 0]; history = []; passes = 0; over = false; lastMove = -1; terr = null; msg = '';
    const g = store.get('played', 0);
    humanColor = opp === 1 ? 1 : (g % 2 === 0 ? 1 : 2);
    thinking = opp === 0 && humanColor === 2 ? 0.6 : 0;
    store.set('played', g + 1);
  }
  const isCpu = () => opp === 0 && turn !== humanColor && !over;

  function play(i) {
    const r = tryPlay(board, i, turn, ko);
    if (!r) return false;
    history.push({ board: board.slice(), turn, ko, caps: caps.slice(), passes, lastMove });
    board = r.b; ko = r.ko; caps[turn] += r.captured.length; lastMove = i; passes = 0; msg = '';
    sfx.tone(turn === 1 ? 200 : 250, 0.05, 'sine', 0.12, 140); sfx.noise(0.04, 0.08, 3500);
    if (r.captured.length) { sfx.tone(520, 0.08, 'triangle', 0.08); const p = cellXY(r.captured[0]); PP.floatText(`+${r.captured.length}`, p.x, p.y - 10, turn === 1 ? '#fff' : '#222', 18); }
    turn = 3 - turn;
    if (isCpu()) thinking = 0.5;
    return true;
  }
  function pass() {
    if (over) return;
    history.push({ board: board.slice(), turn, ko, caps: caps.slice(), passes, lastMove });
    passes++; ko = -1; lastMove = -1;
    msg = `${turn === humanColor || opp === 1 ? (opp === 1 ? (turn === 1 ? 'Black' : 'White') : 'You') : 'The computer'} passed`;
    sfx.tone(330, 0.1, 'sine', 0.06, 280);
    turn = 3 - turn;
    if (passes >= 2) return finish();
    if (isCpu()) thinking = 0.6;
  }
  function undo() {
    if (over || !history.length) return;
    const back = opp === 1 ? 1 : (turn === humanColor ? 2 : 1);
    for (let k = 0; k < back && history.length; k++) { const h = history.pop(); board = h.board; turn = h.turn; ko = h.ko; caps = h.caps; passes = h.passes; lastMove = h.lastMove; }
    msg = ''; if (isCpu()) thinking = 0.5;
  }

  // territorio: zone vuote circondate da un solo colore
  function territory(b) {
    const owner = new Array(N * N).fill(0), seen = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) {
      if (b[i] || seen[i]) continue;
      const region = [i], border = new Set(); seen[i] = 1;
      for (let k = 0; k < region.length; k++) for (const j of NB[region[k]]) { if (b[j]) border.add(b[j]); else if (!seen[j]) { seen[j] = 1; region.push(j); } }
      if (border.size === 1) { const c = [...border][0]; for (const r of region) owner[r] = c; }
    }
    return owner;
  }
  function score(b) {
    const t = territory(b);
    const s = [0, 0, 0];
    for (let i = 0; i < N * N; i++) { if (b[i]) s[b[i]]++; else if (t[i]) s[t[i]]++; }
    s[2] += KOMI;
    return s;
  }
  function finish() {
    over = true; terr = territory(board);
    const s = score(board);
    const win = s[1] > s[2] ? 1 : 2;
    const humanWon = opp === 1 || win === humanColor;
    const st = store.get('stats', { w: 0, l: 0 });
    if (opp === 0) { if (humanWon) st.w++; else st.l++; store.set('stats', st); }
    if (humanWon) sfx.win(); else sfx.lose();
    PP.game.overDelay = 1500;
    const margin = Math.abs(s[1] - s[2]);
    PP.result({
      title: opp === 1 ? `${win === 1 ? 'Black' : 'White'} wins by ${margin}` : humanWon ? `You win by ${margin}` : `The computer wins by ${margin}`,
      score: opp === 1 ? s[1] : s[humanColor], label: opp === 1 ? 'black points' : 'your points', record: false,
      text: 'Area scoring: stones on the board plus surrounded empty points. White gets 6.5 komi.',
      stats: [{ label: 'Black', value: s[1] }, { label: 'White', value: s[2] }],
    });
  }

  // ── COMPUTER (principiante ma sensato) ─────────
  function influence(b) {
    let v = 0;
    for (let i = 0; i < N * N; i++) {
      if (b[i]) continue;
      let inf = 0; const x = i % N, y = (i / N) | 0;
      for (let j = 0; j < N * N; j++) if (b[j]) { const d = Math.abs(j % N - x) + Math.abs(((j / N) | 0) - y); if (d <= 3) inf += (b[j] === 1 ? 1 : -1) * (4 - d); }
      v += Math.sign(inf);
    }
    return v;
  }
  function cpuMove() {
    const me = turn, you = 3 - turn, sign = me === 1 ? 1 : -1;
    const baseInf = influence(board) * sign;
    const myTerr = territory(board);
    let best = null, bestS = -Infinity;
    const stones = board.filter(Boolean).length;
    for (let i = 0; i < N * N; i++) {
      const r = tryPlay(board, i, me, ko);
      if (!r) continue;
      if (myTerr[i] === me && NB[i].every(j => board[j] === me || myTerr[j] === me)) continue;   // non riempire i propri occhi
      let s = r.captured.length * 14;
      if (r.libs === 1 && !r.captured.length) s -= 18 + r.size * 2;
      else if (r.libs === 2) s -= 2;
      // gruppi miei in atari salvati / gruppi avversari messi in atari
      const seen = new Set();
      for (const j of NB[i]) {
        if (board[j] === me && !seen.has(j)) { const g = group(board, j); g.stones.forEach(x => seen.add(x)); if (g.libs.size === 1 && r.libs > 1) s += 10 + g.stones.length * 4; }
        if (r.b[j] === you && !seen.has(j)) { const g = group(r.b, j); g.stones.forEach(x => seen.add(x)); if (g.libs.size === 1) s += 5 + g.stones.length * 2; }
      }
      s += (influence(r.b) * sign - baseInf) * 0.9;
      // apertura: preferisci terza e quarta linea
      if (stones < N) { const x = i % N, y = (i / N) | 0, e = Math.min(x, y, N - 1 - x, N - 1 - y); s += e === 2 || e === 3 ? 4 : e === 0 ? -6 : 0; }
      s += Math.random() * 1.5;
      if (s > bestS) { bestS = s; best = i; }
    }
    if (best === null || (bestS < 0.5 && stones > N * 2) || (passes && bestS < 3)) return pass();
    play(best);
  }

  // ── GEOMETRIA E DISEGNO ─────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 58, side = W / H > 1.45;
    const size = side ? Math.min(W - 260, H - top - 12, 800) : Math.min(W - 20, H - top - 76, 800);
    const x0 = (W - size) / 2, y0 = side ? top + (H - top - 12 - size) / 2 : top + Math.max(0, (H - top - 66 - size) / 2);
    const pad = size * (N === 9 ? 0.075 : 0.055), cell = (size - pad * 2) / (N - 1);
    geo = { W, H, size, x0, y0, pad, cell, side };
  }
  const cellXY = i => ({ x: geo.x0 + geo.pad + (i % N) * geo.cell, y: geo.y0 + geo.pad + ((i / N) | 0) * geo.cell });

  function stone(ctx, x, y, r, c, alpha = 1) {
    ctx.save(); ctx.globalAlpha = alpha;
    A.shadow(ctx, x + r * 0.15, y + r * 0.25, r * 1.05, r * 0.95, 0.4 * alpha);
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    if (c === 1) { g.addColorStop(0, '#5d5d63'); g.addColorStop(0.5, '#1c1c21'); g.addColorStop(1, '#050507'); }
    else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.6, '#ecebe6'); g.addColorStop(1, '#b9b6ad'); }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    const s = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, 0, x - r * 0.38, y - r * 0.42, r * 0.55);
    s.addColorStop(0, c === 1 ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.9)'); s.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // ciotola con le pietre catturate
  function bowl(ctx, x, y, r, c, n, label) {
    A.shadow(ctx, x, y + r * 0.55, r * 1.1, r * 0.4, 0.5);
    const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#a5733f'); g.addColorStop(1, '#4b2c12');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2a170a'; ctx.beginPath(); ctx.ellipse(x, y - r * 0.12, r * 0.78, r * 0.52, 0, 0, Math.PI * 2); ctx.fill();
    for (let k = 0; k < Math.min(n, 9); k++) stone(ctx, x + Math.cos(k * 2.4) * r * 0.42 * (k / 9 + 0.2), y - r * 0.12 + Math.sin(k * 2.4) * r * 0.25 * (k / 9 + 0.2), r * 0.18, c);
    PP.text(`${label} ${n}`, x, y + r * 0.8 + 12, 12, 'rgba(255,255,255,.8)', 'center', 750);
  }

  function draw(ctx, W, H) {
    if (!N) { N = SIZES[sizeIdx].n; NB = Array.from({ length: N * N }, (_, i) => nb(i)); }
    layout();
    A.fillTex(ctx, 'wood', { color: '#3b2a1c', rings: 6, seed: 8 }, 0, 0, W, H);
    A.vignette(ctx, W, H, 0.6);
    const { x0, y0, size, pad, cell } = geo;
    A.drop(ctx, 30, 14, 0.55, () => { ctx.fillStyle = '#d7a860'; ctx.fillRect(x0, y0, size, size); });
    A.fillTex(ctx, 'wood', { color: '#ddb06a', dark: '#b9843f', rings: 5, seed: 21 }, x0, y0, size, size);
    const lg = ctx.createLinearGradient(x0, y0, x0 + size, y0 + size);
    lg.addColorStop(0, 'rgba(255,240,210,.25)'); lg.addColorStop(1, 'rgba(60,30,0,.2)');
    ctx.fillStyle = lg; ctx.fillRect(x0, y0, size, size);
    ctx.strokeStyle = 'rgba(70,40,10,.5)'; ctx.lineWidth = 2; ctx.strokeRect(x0 + 1, y0 + 1, size - 2, size - 2);
    ctx.strokeStyle = 'rgba(40,22,6,.8)'; ctx.lineWidth = Math.max(1, cell * 0.03);
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      ctx.moveTo(x0 + pad, y0 + pad + i * cell); ctx.lineTo(x0 + pad + (N - 1) * cell, y0 + pad + i * cell);
      ctx.moveTo(x0 + pad + i * cell, y0 + pad); ctx.lineTo(x0 + pad + i * cell, y0 + pad + (N - 1) * cell);
    }
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, cell * 0.05); ctx.strokeRect(x0 + pad, y0 + pad, (N - 1) * cell, (N - 1) * cell);
    const hoshi = N === 9 ? [[2, 2], [6, 2], [4, 4], [2, 6], [6, 6]] : [[3, 3], [9, 3], [6, 6], [3, 9], [9, 9]];
    ctx.fillStyle = 'rgba(40,22,6,.85)';
    for (const [x, y] of hoshi) { const p = cellXY(y * N + x); ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.09, 0, Math.PI * 2); ctx.fill(); }
    // coordinate
    const letters = 'ABCDEFGHJKLMNOPQRST';
    for (let i = 0; i < N; i++) {
      PP.text(letters[i], x0 + pad + i * cell, y0 + pad * 0.42, Math.max(8, cell * 0.24), 'rgba(40,22,6,.55)', 'center', 700);
      PP.text(`${N - i}`, x0 + pad * 0.42, y0 + pad + i * cell, Math.max(8, cell * 0.24), 'rgba(40,22,6,.55)', 'center', 700);
    }
    if (!board) return;
    const r = cell * 0.47;
    for (let i = 0; i < N * N; i++) if (board[i]) { const p = cellXY(i); stone(ctx, p.x, p.y, r, board[i]); }
    if (lastMove >= 0) { const p = cellXY(lastMove); ctx.strokeStyle = board[lastMove] === 1 ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.42, 0, Math.PI * 2); ctx.stroke(); }
    if (terr) for (let i = 0; i < N * N; i++) if (terr[i]) { const p = cellXY(i); ctx.fillStyle = terr[i] === 1 ? 'rgba(10,10,14,.75)' : 'rgba(250,250,245,.9)'; ctx.fillRect(p.x - cell * 0.15, p.y - cell * 0.15, cell * 0.3, cell * 0.3); }
    if (hover >= 0 && !over && !isCpu() && PP.state === 'playing' && !board[hover]) { const p = cellXY(hover); stone(ctx, p.x, p.y, r, turn, tryPlay(board, hover, turn, ko) ? 0.45 : 0.15); }
    PP.drawFx();
    // ciotole
    const br = Math.min(42, cell * 0.9);
    if (geo.side) { bowl(ctx, x0 / 2, H * 0.4, br, 2, caps[1], 'Black took'); bowl(ctx, x0 + size + (W - x0 - size) / 2, H * 0.4, br, 1, caps[2], 'White took'); }
    // intestazione
    stone(ctx, 26, 30, 11, turn);
    const who = over ? 'Game over' : opp === 1 ? `${turn === 1 ? 'Black' : 'White'} to play` : isCpu() ? 'Computer is thinking…' : 'Your move';
    PP.text(msg ? `${who} · ${msg}` : who, 46, 24, 16, '#fff', 'left', 800);
    PP.text(`${N}×${N} · komi ${KOMI} · captures B ${caps[1]} / W ${caps[2]}${opp === 0 ? ` · you are ${humanColor === 1 ? 'black' : 'white'}` : ''}`, 46, 43, 11.5, 'rgba(255,255,255,.7)', 'left', 650);
    const by = geo.side ? H - 60 : Math.min(H - 52, y0 + size + 12);
    const cx = geo.side ? x0 + size + (W - x0 - size) / 2 : W / 2;
    const dis = over || isCpu();
    btns.pass = A.button(ctx, cx - 104, by, 100, 40, 'Pass', { disabled: dis, primary: passes > 0 && !dis, color: '#e0a95a' });
    btns.undo = A.button(ctx, cx + 4, by, 100, 40, 'Undo', { disabled: dis || !history.length });
    A.grain(ctx, W, H, 0.04);
  }

  // ── INPUT ───────────────────────────────────────
  function cellAt(p) {
    const x = Math.round((p.x - geo.x0 - geo.pad) / geo.cell), y = Math.round((p.y - geo.y0 - geo.pad) / geo.cell);
    if (x < 0 || y < 0 || x >= N || y >= N) return -1;
    const q = cellXY(y * N + x);
    return Math.hypot(q.x - p.x, q.y - p.y) < geo.cell * 0.7 ? y * N + x : -1;
  }
  function pointerDown(p) {
    if (!board) return;
    if (A.hit(p, btns.pass)) return pass();
    if (A.hit(p, btns.undo)) return undo();
    if (over || isCpu()) return;
    const i = cellAt(p); if (i < 0) return;
    if (!play(i)) { msg = board[i] ? '' : i === ko ? 'Ko: you cannot retake yet' : 'Suicide is not allowed'; sfx.tone(160, 0.06, 'square', 0.04); }
  }
  function pointerMove(p) { if (board) hover = cellAt(p); }
  let cursor = 40;
  function keyDown(code) {
    if (!board) return;
    if (code === 'KeyZ') return undo();
    if (code === 'KeyS') return pass();
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -N, ArrowDown: N }[code];
    if (d) { const n = cursor + d; if (n >= 0 && n < N * N && !(Math.abs(d) === 1 && ((n / N) | 0) !== ((cursor / N) | 0))) cursor = n; hover = cursor; return; }
    if ((code === 'Enter' || code === 'Space') && !over && !isCpu()) play(cursor);
  }
  function update(dt) { if (board && isCpu()) { thinking -= dt; if (thinking <= 0) cpuMove(); } }

  function demo(n) {
    start();
    humanColor = 1; thinking = 99;
    const moves = { 1: [20, 24, 22, 56, 58, 40, 30, 48, 31, 49, 39, 50], 2: [20, 24, 22, 56, 58, 40, 30, 48, 31, 49, 39, 50, 21, 32, 41, 33, 42, 23, 13, 51, 57, 59, 66], 3: [40, 30, 50] }[n] || [];
    for (const m of moves) if (!play(m)) pass();
    turn = humanColor; thinking = 99; msg = '';
  }

  function icon(c, S) {
    A.fillTex(c, 'wood', { color: '#ddb06a', dark: '#b9843f', rings: 5, seed: 21 }, 0, 0, S, S);
    const cell = S / 5;
    c.strokeStyle = 'rgba(40,22,6,.7)'; c.lineWidth = S * 0.01;
    c.beginPath(); for (let i = 0; i < 6; i++) { c.moveTo(0, i * cell + cell / 2); c.lineTo(S, i * cell + cell / 2); c.moveTo(i * cell + cell / 2, 0); c.lineTo(i * cell + cell / 2, S); } c.stroke();
    const P = (x, y) => [x * cell + cell / 2, y * cell + cell / 2];
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [3, 2], [2, 3]]) stone(c, ...P(x, y), cell * 0.47, 1);
    for (const [x, y] of [[2, 2], [3, 1], [3, 3], [4, 2], [1, 3]]) stone(c, ...P(x, y), cell * 0.47, 2);
  }

  PP.run({
    id: GAME_ID,
    title: 'Go',
    intro: 'Surround territory and capture stones on a wooden goban.\nA stone or group with no free points next to it is captured. Both players pass to end the game.',
    stats: () => { const st = store.get('stats', { w: 0, l: 0 }); return [{ label: 'Wins', value: st.w, hi: true }, { label: 'Losses', value: st.l }]; },
    choices: () => [
      { label: 'Board', style: 'cards', value: sizeIdx, options: SIZES, onChange: i => { sizeIdx = i; store.set('size', i); N = SIZES[i].n; NB = Array.from({ length: N * N }, (_, k) => nb(k)); board = null; } },
      { label: 'Opponent', value: opp, options: OPP, descs: ['A friendly computer for beginners', 'Take turns on one device'], onChange: i => { opp = i; store.set('opp', i); } },
    ],
    pauseText: () => `Captures: black ${caps[1]}, white ${caps[2]}`,
    init() { sizeIdx = store.get('size', 0); opp = store.get('opp', 0); },
    start, update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
