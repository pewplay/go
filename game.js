// ================================================================
//  GO — PewPlay
//  Original PewPlay game, revised: wooden goban 9x9 or 13x13,
//  captures, simple ko, no suicide, area scoring with 6.5 komi.
//  vs Computer (Easy/Normal/Hard), 2 players on one device, and
//  Online with the common lobby. Turn-based with no move clock, so
//  no pewplay-net.js, no latency rule 4a and no lag-test: the host
//  arbitrates every move and broadcasts the authoritative board.
//  Old save keys kept: go:size, go:opp, go:played, go:stats
//  ({w,l} vs Computer), go:muted (JSON).
//  Shell: kaya goban on tatami, zero bars: mode top-left, big capture
//  scoreboard top-centre, bowls of captured stones beside the board,
//  red fullscreen + pause/sound top-right (also in the menu), mini
//  ping bottom-left (online only; ping/pong probes older clients
//  simply ignore). Stones are tapped directly: no touch buttons.
// ================================================================
(function () {
  'use strict';
  var GAME_ID = 'go';
  var SIZES = [9, 13];
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  var KOMI = 6.5;
  var LETTERS = 'ABCDEFGHJKLMNOPQRST'; // Go coordinates skip I
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.max(1, (ac.sampleRate * dur) | 0);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2500;
    var g = ac.createGain(); g.gain.value = vol || 0.08;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sStone(black) { tone(black ? 200 : 250, 0.06, 'sine', 0.12, 140); noise(0.04, 0.08, 3500); }
  function sCapture() { tone(520, 0.09, 'triangle', 0.08); }
  function sPass() { tone(330, 0.11, 'sine', 0.06, 280); }
  function sBad() { tone(160, 0.07, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ENGINE START — pure rules + computer, no DOM (also used by tests) */
  var NBcache = {};
  function neighbors(n) {
    if (NBcache[n]) return NBcache[n];
    var NB = [];
    for (var i = 0; i < n * n; i++) {
      var x = i % n, y = (i / n) | 0, r = [];
      if (x > 0) r.push(i - 1);
      if (x < n - 1) r.push(i + 1);
      if (y > 0) r.push(i - n);
      if (y < n - 1) r.push(i + n);
      NB.push(r);
    }
    NBcache[n] = NB;
    return NB;
  }
  function group(b, n, i) {
    var NB = neighbors(n), c = b[i], stones = [i], libs = {}, seen = {};
    seen[i] = 1;
    for (var k = 0; k < stones.length; k++) {
      var nb = NB[stones[k]];
      for (var q = 0; q < nb.length; q++) {
        var j = nb[q];
        if (b[j] === 0) libs[j] = 1;
        else if (b[j] === c && !seen[j]) { seen[j] = 1; stones.push(j); }
      }
    }
    return { stones: stones, libs: Object.keys(libs).length };
  }
  // try a move: new state or null when illegal (occupied, ko, suicide)
  function tryPlay(b, n, i, c, koPoint) {
    if (i < 0 || i >= n * n || b[i] !== 0 || i === koPoint) return null;
    var NB = neighbors(n), nbd = b.slice();
    nbd[i] = c;
    var captured = [];
    for (var q = 0; q < NB[i].length; q++) {
      var j = NB[i][q];
      if (nbd[j] === 3 - c) {
        var g = group(nbd, n, j);
        if (!g.libs) {
          for (var s = 0; s < g.stones.length; s++) nbd[g.stones[s]] = 0;
          captured = captured.concat(g.stones);
        }
      }
    }
    var own = group(nbd, n, i);
    if (!own.libs) return null; // suicide
    var newKo = captured.length === 1 && own.stones.length === 1 && own.libs === 1 ? captured[0] : -1;
    return { b: nbd, captured: captured, ko: newKo, libs: own.libs, size: own.stones.length };
  }
  // empty regions surrounded by a single colour
  function territory(b, n) {
    var NB = neighbors(n), owner = new Array(n * n).fill(0), seen = new Uint8Array(n * n);
    for (var i = 0; i < n * n; i++) {
      if (b[i] || seen[i]) continue;
      var region = [i], border = {};
      seen[i] = 1;
      for (var k = 0; k < region.length; k++) {
        var nb = NB[region[k]];
        for (var q = 0; q < nb.length; q++) {
          var j = nb[q];
          if (b[j]) border[b[j]] = 1;
          else if (!seen[j]) { seen[j] = 1; region.push(j); }
        }
      }
      var cols = Object.keys(border);
      if (cols.length === 1) {
        var c = +cols[0];
        for (var r = 0; r < region.length; r++) owner[region[r]] = c;
      }
    }
    return owner;
  }
  function score(b, n) {
    var t = territory(b, n), s = [0, 0, 0];
    for (var i = 0; i < n * n; i++) {
      if (b[i]) s[b[i]]++;
      else if (t[i]) s[t[i]]++;
    }
    s[2] += KOMI;
    return s;
  }
  function influence(b, n) {
    // same map as the original, accumulated from each stone (faster)
    var inf = new Int16Array(n * n), v = 0;
    for (var j = 0; j < n * n; j++) if (b[j]) {
      var jx = j % n, jy = (j / n) | 0, sgn = b[j] === 1 ? 1 : -1;
      for (var dy = -3; dy <= 3; dy++) for (var dx = -3; dx <= 3; dx++) {
        var d = Math.abs(dx) + Math.abs(dy), x = jx + dx, y = jy + dy;
        if (d <= 3 && x >= 0 && x < n && y >= 0 && y < n) inf[y * n + x] += sgn * (4 - d);
      }
    }
    for (var i = 0; i < n * n; i++) if (!b[i]) v += inf[i] > 0 ? 1 : inf[i] < 0 ? -1 : 0;
    return v;
  }
  // original beginner computer, three levels around it:
  // Easy = same eyes with much more noise and occasional random moves,
  // Normal = the original, Hard = same noise with stronger capture
  // and influence weights (calibrated by self-play simulation).
  function cpuChoose(b, n, me, ko, passes, level, rand) {
    rand = rand || Math.random;
    var NB = neighbors(n), you = 3 - me, sign = me === 1 ? 1 : -1;
    var noiseAmp = [16, 1.5, 1.5][level];
    var infW = [0.5, 0.9, 1.0][level];
    var capW = [10, 14, 16][level];
    var baseInf = influence(b, n) * sign;
    var myTerr = territory(b, n);
    var stones = 0;
    for (var t = 0; t < n * n; t++) if (b[t]) stones++;
    var cands = [];
    for (var i = 0; i < n * n; i++) {
      var r = tryPlay(b, n, i, me, ko);
      if (!r) continue;
      var ownEye = myTerr[i] === me;
      if (ownEye) {
        for (var q0 = 0; q0 < NB[i].length; q0++) {
          var j0 = NB[i][q0];
          if (b[j0] !== me && myTerr[j0] !== me) { ownEye = false; break; }
        }
      }
      if (ownEye) continue; // never fill your own eyes
      var s = r.captured.length * capW;
      if (r.libs === 1 && !r.captured.length) s -= 18 + r.size * 2;
      else if (r.libs === 2) s -= 2;
      var seen = {};
      for (var q = 0; q < NB[i].length; q++) {
        var j = NB[i][q];
        if (b[j] === me && !seen[j]) {
          var g1 = group(b, n, j);
          g1.stones.forEach(function (x) { seen[x] = 1; });
          if (g1.libs === 1 && r.libs > 1) s += 10 + g1.stones.length * 4;
        }
        if (r.b[j] === you && !seen[j]) {
          var g2 = group(r.b, n, j);
          g2.stones.forEach(function (x) { seen[x] = 1; });
          if (g2.libs === 1) s += 5 + g2.stones.length * 2;
        }
      }
      s += (influence(r.b, n) * sign - baseInf) * infW;
      if (stones < n) {
        var x = i % n, y = (i / n) | 0;
        var e = Math.min(x, y, n - 1 - x, n - 1 - y);
        s += (e === 2 || e === 3) ? 4 : e === 0 ? -6 : 0;
      }
      s += rand() * noiseAmp;
      cands.push({ i: i, s: s, raw: s, r: r });
    }
    if (!cands.length) return -1;
    cands.sort(function (a, b2) { return b2.s - a.s; });
    var best = cands[0];
    if (level === 0 && rand() < 0.22 && stones > 4) {
      var pick = cands[(rand() * Math.min(cands.length, 24)) | 0];
      if (pick.s > -8) best = pick;
    }
    if ((best.raw < 0.5 && stones > n * 2) || (passes && best.raw < 3)) return -1;
    return best.i;
  }
  /* ENGINE END */

  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), boardEl = $('board');
  var hudModeEl = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var scoreEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var resultEl = $('result'), recordEl = $('record'), overlayEl = $('overlay');
  var hudTurn = $('hud-turn'), hudCaps = $('hud-caps'), hudSize = $('hud-size');
  var passBtn = $('btn-pass'), undoBtn = $('btn-undo'), hintBtn = $('btn-hint');
  var scoreBtn = $('btn-score'), resignBtn = $('btn-resign'), continueBtn = $('btn-continue');

  var sizeIdx = clamp(store('size') === null ? 0 : store('size'), 0, 1);
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var colorChoice = clamp(store('color') === null ? 0 : store('color'), 0, 2);

  var mode = 'cpu';           // cpu | duo | online
  var playing = false, paused = false, panelOpen = false;
  var S = null;               // authoritative state (local modes + online host)
  var G = null;               // guest snapshot view
  var history = [];
  var humanColor = 1;         // vs Computer
  var mySlot = 0, blackSlot = 0; // online: slot 0 host, 1 guest; blackSlot plays black
  var room = null, stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var timers = [], counted = false, showScore = false, hintAt = -1, resignArmed = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var primaryFn = null, secondaryFn = null;
  var cells = [], builtN = 0;

  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  function coord(n, i) { return LETTERS[i % n] + (n - ((i / n) | 0)); }
  function colorName(c) { return c === 1 ? 'Black' : 'White'; }
  function mark(c) { return c === 1 ? '●' : '○'; }
  function myColor() {
    if (mode === 'cpu') return humanColor;
    if (mode === 'online') return mySlot === blackSlot ? 1 : 2;
    return 0;
  }
  function view() { return mode === 'online' && room && !room.isHost ? G : S; }
  function myTurn() {
    var v = view();
    if (!v || v.over || !playing) return false;
    if (mode === 'duo') return true;
    return v.turn === myColor();
  }
  function isCpuTurn() { return mode === 'cpu' && S && !S.over && S.turn !== humanColor; }

  function newState(n) {
    return {
      n: n, board: new Array(n * n).fill(0), turn: 1, ko: -1,
      caps: [0, 0, 0], passes: 0, last: -1, over: false,
      winner: 0, scores: null, resigned: 0, moves: 0, msg: ''
    };
  }

  /* ---------- core actions (authoritative side) ---------- */
  function applyMove(i) {
    if (!S || S.over) return false;
    var r = tryPlay(S.board, S.n, i, S.turn, S.ko);
    if (!r) return false;
    history.push(JSON.parse(JSON.stringify(S)));
    S.board = r.b; S.ko = r.ko; S.caps[S.turn] += r.captured.length;
    S.last = i; S.passes = 0; S.moves++; S.msg = '';
    var mover = S.turn;
    S.turn = 3 - S.turn;
    hintAt = -1; resignArmed = false;
    sStone(mover === 1);
    if (r.captured.length) sCapture();
    afterAction(r.captured.length
      ? colorName(mover) + ' ' + mark(mover) + ' captures ' + r.captured.length + ' at ' + coord(S.n, i) + '.'
      : colorName(mover) + ' ' + mark(mover) + ' plays ' + coord(S.n, i) + '.');
    return true;
  }
  function applyPass() {
    if (!S || S.over) return false;
    history.push(JSON.parse(JSON.stringify(S)));
    var mover = S.turn;
    S.passes++; S.ko = -1; S.last = -1; S.moves++;
    S.turn = 3 - S.turn;
    hintAt = -1; resignArmed = false;
    sPass();
    if (S.passes >= 2) { finishGame(0); return true; }
    afterAction(colorName(mover) + ' ' + mark(mover) + ' passes. ' +
      colorName(S.turn) + ' to play — pass again to count the score.');
    return true;
  }
  function applyResign(c) {
    if (!S || S.over) return false;
    S.over = true; S.resigned = c; S.winner = 3 - c;
    S.scores = score(S.board, S.n);
    hintAt = -1;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = colorName(c) + ' resigns. ' + colorName(S.winner) + ' wins.';
    countResult();
    after(reduced ? 0.4 : 1.0, gameOverPanel);
    return true;
  }
  function finishGame() {
    S.over = true;
    S.scores = score(S.board, S.n);
    S.winner = S.scores[1] > S.scores[2] ? 1 : 2;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = 'Both pass. ' + colorName(S.winner) + ' wins by ' +
      Math.abs(S.scores[1] - S.scores[2]) + '.';
    countResult();
    after(reduced ? 0.4 : 1.2, gameOverPanel);
  }
  function countResult() {
    if (counted || mode !== 'cpu' || !S || !S.over) return;
    counted = true;
    var st = store('stats') || { w: 0, l: 0 };
    if (S.winner === humanColor) { st.w++; sWin(); } else { st.l++; sLose(); }
    store('stats', st);
  }
  function afterAction(text) {
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = text;
    maybeCpu();
  }
  function maybeCpu() {
    if (!isCpuTurn()) return;
    resultEl.textContent = 'Computer is thinking…';
    after(reduced ? 0.3 : 0.65, function () {
      if (!isCpuTurn() || paused) return;
      var i = cpuChoose(S.board, S.n, S.turn, S.ko, S.passes, level, Math.random);
      if (i < 0) applyPass(); else applyMove(i);
    });
  }

  /* ---------- continue save (local modes only) ---------- */
  function saveContinue() {
    if (mode === 'online' || !S) return;
    if (S.over) { store('save', null); updateContinue(); return; }
    store('save', { mode: mode, level: level, sizeIdx: sizeIdx, humanColor: humanColor, S: S, history: history.slice(-400) });
  }
  function updateContinue() {
    var sv = store('save');
    var ok = sv && sv.S && !sv.S.over && (sv.mode === 'cpu' || sv.mode === 'duo');
    continueBtn.classList.toggle('hidden', !ok);
    if (ok) continueBtn.textContent = 'Continue ' + sv.S.n + '×' + sv.S.n + ' game · move ' + (sv.S.moves + 1);
  }

  /* ---------- rendering ---------- */
  function buildBoard(n) {
    if (builtN === n && cells.length === n * n) return;
    builtN = n; cells = [];
    boardEl.innerHTML = '';
    var wrap = $('board-wrap');
    wrap.querySelectorAll('.coord-label').forEach(function (el) { el.remove(); });
    for (var ci = 0; ci < n; ci++) {
      var pct = 'calc(var(--pad) + (100% - 2 * var(--pad)) * ' + ((ci + 0.5) / n) + ')';
      [['coord-label', LETTERS[ci], pct, 'calc(var(--pad) / 2)'],
       ['coord-label', LETTERS[ci], pct, 'calc(100% - var(--pad) / 2)'],
       ['coord-label', String(n - ci), 'calc(var(--pad) / 2)', pct],
       ['coord-label', String(n - ci), 'calc(100% - var(--pad) / 2)', pct]
      ].forEach(function (spec) {
        var lab = document.createElement('span');
        lab.className = spec[0]; lab.textContent = spec[1];
        lab.style.left = spec[2]; lab.style.top = spec[3];
        lab.setAttribute('aria-hidden', 'true');
        wrap.appendChild(lab);
      });
    }
    boardEl.style.setProperty('--n', n);
    var hoshi = n === 9 ? [20, 24, 40, 56, 60] : [42, 48, 84, 120, 126];
    for (var i = 0; i < n * n; i++) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'pt empty'; b.dataset.i = i;
      if (hoshi.indexOf(i) >= 0) {
        var h = document.createElement('span'); h.className = 'hoshi'; b.appendChild(h);
      }
      var gh = document.createElement('span'); gh.className = 'ghost'; b.appendChild(gh);
      b.addEventListener('click', (function (idx, btn) {
        return function () { btn.blur(); humanMove(idx); };
      })(i, b));
      boardEl.appendChild(b);
      cells.push(b);
    }
  }
  function render() {
    var v = view();
    if (!v) return;
    buildBoard(v.n);
    boardEl.className = v.turn === 1 ? 'turn-b' : 'turn-w';
    var terr = (showScore || v.over) ? territory(v.board, v.n) : null;
    for (var i = 0; i < v.n * v.n; i++) {
      var b = cells[i], c = v.board[i];
      var cls = 'pt ' + (c === 1 ? 'b' : c === 2 ? 'w' : 'empty');
      if (!c && !v.over && tryPlay(v.board, v.n, i, v.turn, v.ko)) cls += ' legal';
      if (i === v.last) cls += ' last';
      if (b.className !== cls && !b.classList.contains('pop')) b.className = cls;
      else if (b.classList.contains('pop')) b.className = cls + ' pop';
      var stone = b.querySelector('.stone');
      if (c && !stone) {
        stone = document.createElement('span'); stone.className = 'stone'; b.appendChild(stone);
        if (i === v.last && !reduced) {
          b.classList.add('pop');
          (function (btn) { setTimeout(function () { btn.classList.remove('pop'); }, 300); })(b);
        }
      } else if (!c && stone) stone.remove();
      var tm = b.querySelector('.terr');
      if (terr && terr[i] && !c) {
        if (!tm) { tm = document.createElement('span'); b.appendChild(tm); }
        tm.className = 'terr ' + (terr[i] === 1 ? 'b' : 'w');
      } else if (tm) tm.remove();
      var km = b.querySelector('.ko');
      if (i === v.ko && !v.over) {
        if (!km) { km = document.createElement('span'); km.className = 'ko'; km.textContent = '×'; b.appendChild(km); }
      } else if (km) km.remove();
      var hm = b.querySelector('.hintmark');
      if (i === hintAt) {
        if (!hm) { hm = document.createElement('span'); hm.className = 'hintmark'; hm.textContent = '★'; b.appendChild(hm); }
      } else if (hm) hm.remove();
      b.setAttribute('aria-label', coord(v.n, i) + ', ' +
        (c ? colorName(c).toLowerCase() + ' stone' : i === v.ko ? 'ko point, cannot retake yet' : 'empty') +
        (i === v.last ? ', last move' : ''));
    }
    var mine = myTurn();
    hudTurn.textContent = v.over
      ? colorName(v.winner) + ' ' + mark(v.winner) + ' wins'
      : mode === 'duo'
        ? colorName(v.turn) + ' ' + mark(v.turn) + ' to play'
        : mine ? 'Your turn · ' + colorName(v.turn) + ' ' + mark(v.turn)
        : mode === 'cpu' ? 'Computer · ' + colorName(v.turn) + ' ' + mark(v.turn)
        : 'Rival · ' + colorName(v.turn) + ' ' + mark(v.turn);
    hudCaps.textContent = 'Captures ● ' + v.caps[1] + ' · ○ ' + v.caps[2];
    var est = score(v.board, v.n);
    hudSize.textContent = v.n + '×' + v.n + ' · komi ' + KOMI +
      (showScore || v.over ? ' · ● ' + est[1] + ' – ○ ' + est[2] : '');
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = mode === 'cpu'
      ? LEVELS[level] + ' · you are ' + colorName(humanColor) + ' ' + mark(humanColor)
      : mode === 'duo' ? 'Black vs White · one device'
      : 'You are ' + colorName(myColor()) + ' ' + mark(myColor()) + ' · ' + v.n + '×' + v.n;
    [1, 2].forEach(function (col) {
      var nm = col === 1 ? 'black' : 'white';
      var who = mode === 'duo' ? colorName(col)
        : mode === 'cpu' ? (col === humanColor ? 'You' : 'Computer')
        : (col === myColor() ? 'You' : 'Rival');
      $('sb-name-' + nm).textContent = mode === 'duo' ? colorName(col) + ' ' + mark(col) : who + ' · ' + colorName(col) + ' ' + mark(col);
      $('sb-caps-' + nm).textContent = v.caps[col];
      $('sb-side-' + nm).classList.toggle('turn', !v.over && v.turn === col);
      var discs = '';
      for (var d = 0; d < v.caps[col]; d++) discs += '<span class="bstone ' + (col === 1 ? 'w' : 'b') + '"></span>';
      $('bowl-' + nm).innerHTML = discs;
    });
    updatePing();
    var canAct = playing && !v.over && mine && !localLock;
    passBtn.disabled = !canAct;
    passBtn.textContent = v.passes ? 'Pass & count' : 'Pass';
    undoBtn.disabled = !(playing && !v.over && mode !== 'online' && history.length && (mode === 'duo' || mine));
    undoBtn.classList.toggle('hidden', mode === 'online');
    hintBtn.disabled = !(canAct && mode !== 'online');
    hintBtn.classList.toggle('hidden', mode === 'online');
    scoreBtn.setAttribute('aria-pressed', String(showScore));
    resignBtn.disabled = !(playing && !v.over && (mode === 'duo' || mode === 'online' || mine));
    resignBtn.textContent = resignArmed ? 'Tap again to resign' : 'Resign';
    resignBtn.classList.toggle('armed', resignArmed);
  }

  /* ---------- human input ---------- */
  function illegalText(i) {
    var v = view();
    if (v.board[i]) return coord(v.n, i) + ' is taken.';
    if (i === v.ko) return 'Ko: you cannot retake at ' + coord(v.n, i) + ' yet — play elsewhere first.';
    return 'Suicide is not allowed at ' + coord(v.n, i) + ': the stone would have no liberties.';
  }
  function sendIntent(m) {
    if (!room) return;
    localLock = true; render();
    if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
  }
  function humanMove(i) {
    if (!playing || paused || panelOpen) return;
    var v = view();
    if (!v || v.over || !myTurn() || localLock) return;
    if (!tryPlay(v.board, v.n, i, v.turn, v.ko)) {
      resultEl.textContent = illegalText(i); sBad(); return;
    }
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'move', i: i }); return; }
    applyMove(i);
  }
  function humanPass() {
    if (!playing || paused || panelOpen || !myTurn() || localLock) return;
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'pass' }); return; }
    applyPass();
  }
  function humanResign() {
    var v = view();
    if (!playing || paused || panelOpen || !v || v.over) return;
    if (!resignArmed) {
      resignArmed = true; render();
      resultEl.textContent = 'Tap Resign again to give up this game.';
      after(3.5, function () { resignArmed = false; render(); });
      return;
    }
    resignArmed = false;
    var c = mode === 'duo' ? v.turn : myColor();
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'resign' }); return; }
    applyResign(c);
  }
  function humanUndo() {
    if (mode === 'online' || !S || S.over || !history.length || paused || panelOpen) return;
    if (mode === 'cpu' && !myTurn()) return;
    var back = mode === 'duo' ? 1 : Math.min(2, history.length);
    for (var k = 0; k < back; k++) S = history.pop();
    hintAt = -1; resignArmed = false;
    saveContinue(); render();
    resultEl.textContent = 'Undone. ' + colorName(S.turn) + ' to play.';
    sClick();
  }
  function humanHint() {
    if (!S || S.over || !myTurn() || mode === 'online') return;
    var i = cpuChoose(S.board, S.n, S.turn, S.ko, S.passes, 2, function () { return 0.5; });
    if (i < 0) {
      hintAt = -1; render();
      resultEl.textContent = 'Hint: passing looks best now — the score counts when both pass.';
      return;
    }
    var r = tryPlay(S.board, S.n, i, S.turn, S.ko);
    hintAt = i; render();
    resultEl.textContent = 'Hint: try ' + coord(S.n, i) + ' ★' +
      (r.captured.length ? ' — it captures ' + r.captured.length + '.' :
        r.libs === 1 ? ' — careful, it leaves one liberty.' : '.');
    sClick();
  }
  passBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanPass(); });
  undoBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanUndo(); });
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanHint(); });
  scoreBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); showScore = !showScore; render(); sClick();
    if (showScore) {
      var v = view(), est = score(v.board, v.n);
      resultEl.textContent = 'Estimate now: ● ' + est[1] + ' – ○ ' + est[2] +
        ' (stones + surrounded points; dead stones still count until captured).';
    }
  });
  resignBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanResign(); });

  document.addEventListener('keydown', function (e) {
    if (!playing) return;
    var v = view();
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (panelOpen) { if (mode !== 'online') hidePanel(); }
      else pauseGame();
      return;
    }
    if (panelOpen || paused) return;
    if (e.code === 'KeyS') { humanPass(); return; }
    if (e.code === 'KeyZ') { humanUndo(); return; }
    if (e.code === 'KeyH') { humanHint(); return; }
    if (!v) return;
    var cur = cells.indexOf(document.activeElement);
    var d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -v.n, ArrowDown: v.n }[e.code];
    if (d !== undefined) {
      e.preventDefault();
      if (cur < 0) cur = v.last >= 0 ? v.last : ((v.n * v.n / 2) | 0);
      else {
        var nx = cur + d;
        if (nx >= 0 && nx < v.n * v.n && !(Math.abs(d) === 1 && ((nx / v.n) | 0) !== ((cur / v.n) | 0))) cur = nx;
      }
      if (cells[cur]) cells[cur].focus();
    }
  });

  /* ---------- panels / screens ---------- */
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden');
    panelOpen = true;
    p.focus({ preventScroll: true });
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over) return;
    var margin = Math.abs(v.scores[1] - v.scores[2]);
    var title, text;
    if (v.resigned) {
      title = mode === 'duo' ? colorName(v.winner) + ' wins'
        : v.winner === myColor() ? 'You win' : mode === 'cpu' ? 'The computer wins' : 'Rival wins';
      text = colorName(v.resigned) + ' resigned.\nFinal count: ● ' + v.scores[1] + ' – ○ ' + v.scores[2] + '.';
    } else {
      title = mode === 'duo' ? colorName(v.winner) + ' wins by ' + margin
        : v.winner === myColor() ? 'You win by ' + margin
        : mode === 'cpu' ? 'The computer wins by ' + margin : 'Rival wins by ' + margin;
      text = 'Area scoring: stones on the board plus surrounded empty points.\n' +
        '● Black ' + v.scores[1] + ' · ○ White ' + v.scores[2] + ' (with ' + KOMI + ' komi).';
    }
    showPanel('Game over', title, text,
      mode === 'online' ? 'Rematch' : 'Play again',
      mode === 'online' ? requestRematch : function () { startLocal(mode); },
      'Main menu', openMenu);
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view();
    if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Go', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Go',
        v.n + '×' + v.n + ' · captures ● ' + v.caps[1] + ' · ○ ' + v.caps[2] + ' · ' + colorName(v.turn) + ' to play.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    hudModeEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    showScore = false; hintAt = -1; resignArmed = false; history = [];
    var played = store('played') || 0;
    if (m === 'cpu') humanColor = colorChoice === 0 ? (played % 2 === 0 ? 1 : 2) : colorChoice;
    store('played', played + 1);
    store('opp', m === 'duo' ? 1 : 0);
    S = newState(SIZES[sizeIdx]);
    showStage();
    saveContinue(); render();
    resultEl.textContent = m === 'duo'
      ? 'Black ● plays first. Tap an intersection.'
      : humanColor === 1 ? 'You are Black ● and play first.'
      : 'You are White ○. The computer opens.';
    maybeCpu();
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.S) return;
    leaveOnline();
    mode = sv.mode; level = sv.level; sizeIdx = sv.sizeIdx; humanColor = sv.humanColor;
    S = sv.S; history = sv.history || [];
    playing = true; paused = false; counted = false; timers = [];
    showScore = false; hintAt = -1; resignArmed = false;
    syncSegs();
    showStage(); render();
    resultEl.textContent = 'Welcome back. ' + colorName(S.turn) + ' to play.';
    maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = [];
    hidePanel();
    stageEl.classList.add('hidden');
    hudModeEl.classList.add('hidden'); scoreEl.classList.add('hidden');
    $('btn-pause').classList.add('hidden'); updatePing();
    startEl.classList.remove('hidden');
    updateRecord(); updateContinue();
  }
  function updateRecord() {
    var st = store('stats') || { w: 0, l: 0 }, played = store('played') || 0;
    recordEl.textContent = played
      ? 'Vs Computer: ' + st.w + ' won · ' + st.l + ' lost · games started: ' + played : '';
  }

  /* ---------- mini ping (online only) ---------- */
  var pingRtt = null, pingTimer = null;
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingProbe() { pingSend({ k: 'ping', t: performance.now() }); }
  function pingReceive(m) {
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.k === 'pong') {
      if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
      return true;
    }
    return false;
  }

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, n: S.n, board: S.board, turn: S.turn, ko: S.ko,
      caps: S.caps, passes: S.passes, last: S.last, over: S.over,
      winner: S.winner, scores: S.scores, resigned: S.resigned,
      moves: S.moves, blackSlot: blackSlot
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room) return;
    if (pingReceive(m)) return;
    if (!room.isHost || !S) return;
    var gc = blackSlot === 1 ? 1 : 2; // guest slot is 1
    if (m.k === 'again') { againPeer = true; checkRematch(); return; }
    if (S.over) return;
    if (m.k === 'resign') { applyResign(gc); return; }
    if (S.turn !== gc) return; // out of turn
    if (m.k === 'move' && typeof m.i === 'number') applyMove(m.i | 0);
    else if (m.k === 'pass') applyPass();
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    var prevMoves = G ? G.moves : 0;
    appliedSeq = snap.seq; G = snap; blackSlot = snap.blackSlot;
    localLock = false; hintAt = -1;
    if (!snap.over) { againMe = false; againPeer = false; if (panelOpen) hidePanel(); }
    render();
    if (snap.moves > prevMoves && !snap.over) {
      if (snap.last >= 0) sStone(snap.board[snap.last] === 1); else sPass();
      resultEl.textContent = snap.last >= 0
        ? 'Rival plays ' + coord(snap.n, snap.last) + '. Your turn.'
        : 'Rival passes. Your turn — pass again to count the score.';
    }
    if (snap.over && !wasOver) {
      resultEl.textContent = snap.resigned
        ? colorName(snap.resigned) + ' resigns. ' + colorName(snap.winner) + ' wins.'
        : 'Both pass. ' + colorName(snap.winner) + ' wins by ' + Math.abs(snap.scores[1] - snap.scores[2]) + '.';
      if (snap.winner === myColor()) sWin(); else sLose();
      after(reduced ? 0.4 : 1.2, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) {
      if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' });
    }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch… Colours swap.',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = []; history = [];
    blackSlot = 1 - blackSlot;
    S = newState(S.n);
    broadcast(); render();
    resultEl.textContent = blackSlot === 0
      ? 'New game — you are Black ● and play first.'
      : 'New game — you are White ○, your rival opens.';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; counted = false; timers = []; history = [];
    showScore = false; hintAt = -1; resignArmed = false; localLock = false;
    againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    blackSlot = 0; // host is Black in game one
    pingRtt = null; updatePing();
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    showStage();
    if (r.isHost) {
      S = newState(SIZES[sizeIdx]);
      broadcast(); render();
      resultEl.textContent = 'You are Black ● and play first. Tap an intersection.';
    } else {
      S = null;
      resultEl.textContent = 'You are White ○. Waiting for the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, i: d.i };
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    pingProbe();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(pingProbe, 2000);
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- start screen wiring ---------- */
  function segGroup(selector, attr, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      b.addEventListener('click', function () {
        apply(+b.dataset[attr]); sClick(); syncSegs(); b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.size').forEach(function (b) {
      var on = +b.dataset.size === sizeIdx;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      var on = +b.dataset.level === level;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.col').forEach(function (b) {
      var on = +b.dataset.color === colorChoice;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  }
  segGroup('.seg-btn.size', 'size', function (v) { sizeIdx = v; store('size', v); });
  segGroup('.seg-btn.lvl', 'level', function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.col', 'color', function (v) { colorChoice = v; store('color', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  continueBtn.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Go', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  // fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSegs(); syncSound(); updateRecord(); updateContinue();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers + online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  requestAnimationFrame(frame);
})();
