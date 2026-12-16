// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// go online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('go:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3000);

  const info = async p => p.evaluate(() => ({
    hudTurn: document.getElementById('hud-turn').textContent,
    hudCaps: document.getElementById('hud-caps').textContent,
    hudSize: document.getElementById('hud-size').textContent,
    result: document.getElementById('result').textContent,
    black: document.querySelectorAll('#board .pt.b').length,
    white: document.querySelectorAll('#board .pt.w').length,
    cells: document.querySelectorAll('#board .pt').length,
    passDisabled: document.getElementById('btn-pass').disabled,
    passText: document.getElementById('btn-pass').textContent,
    panel: !document.getElementById('overlay').classList.contains('hidden'),
    ovText: document.getElementById('ov-text').textContent,
    primary: document.getElementById('ov-primary').textContent,
  }));
  const show = async label => console.log(label, 'HOST', JSON.stringify(await info(host)), 'GUEST', JSON.stringify(await info(guest)));
  await show('join');
  const j = await info(guest);
  const joinOk = j.cells === 81 && j.black === 0 && j.white === 0 && /Rival/.test(j.hudTurn)
    && /Black/.test(j.hudTurn) && /Captures ● 0 · ○ 0/.test(j.hudCaps) && j.passDisabled;
  console.log('join ok', joinOk);

  async function waitFor(fn, label, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { if (await fn()) return true; await sleep(200); }
    console.log('TIMEOUT', label); await show(label);
    return false;
  }
  async function play(page, i, eb, ew, label) {
    await page.click(`#board .pt[data-i="${i}"]`);
    return waitFor(async () => {
      const h = await info(host), g = await info(guest);
      return h.black === eb && h.white === ew && g.black === eb && g.white === ew;
    }, label + ' i=' + i);
  }
  async function pass(page, label, check) {
    await page.click('#btn-pass');
    return waitFor(check, label);
  }
  // match1: host Black. B1(i=1), W corner(i=0), B(i=9) captures white corner, W center(40), pass, pass.
  let ok1 = joinOk;
  ok1 = await play(host, 1, 1, 0, 'm1 B1') && ok1;
  ok1 = await play(guest, 0, 1, 1, 'm1 W corner') && ok1;
  ok1 = await play(host, 9, 2, 0, 'm1 B capture') && ok1;
  const cap = await info(guest);
  console.log('guest caps after capture:', cap.hudCaps, '| result:', cap.result);
  ok1 = /Captures ● 1 · ○ 0/.test(cap.hudCaps) && ok1;
  ok1 = await play(guest, 40, 2, 1, 'm1 W center') && ok1;
  ok1 = await pass(host, 'm1 host pass', async () => {
    const g = await info(guest);
    return !g.passDisabled && g.passText === 'Pass & count' && /Rival passes/.test(g.result);
  }) && ok1;
  ok1 = await pass(guest, 'm1 guest pass count', async () => {
    const h = await info(host), g = await info(guest);
    return h.panel && g.panel && /White/.test(h.hudTurn) && /White/.test(g.hudTurn)
      && /7\.5/.test(h.ovText) && /7\.5/.test(g.ovText);
  }) && ok1;
  await show('match1 over');
  console.log('match1 ok', ok1);

  let ok2 = false;
  if (ok1) {
    await guest.click('#ov-primary');
    await sleep(800);
    await host.click('#ov-primary');
    const started = await waitFor(async () => {
      const h = await info(host), g = await info(guest);
      return !h.panel && !g.panel && h.black + h.white === 0 && g.black + g.white === 0
        && /Your turn/.test(g.hudTurn) && /Black/.test(g.hudTurn) && !g.passDisabled
        && /Captures ● 0 · ○ 0/.test(g.hudCaps) && /Rival/.test(h.hudTurn);
    }, 'rematch start guest black');
    await show('rematch');
    console.log('rematch started guest black first:', started);
    if (started) {
      ok2 = true;
      ok2 = await play(guest, 40, 1, 0, 'm2 guest B center') && ok2;
      ok2 = await play(host, 41, 1, 1, 'm2 host W') && ok2;
      ok2 = await pass(guest, 'm2 guest pass', async () => {
        const h = await info(host);
        return !h.passDisabled && h.passText === 'Pass & count';
      }) && ok2;
      ok2 = await pass(host, 'm2 host pass count', async () => {
        const h = await info(host), g = await info(guest);
        return h.panel && g.panel && /White/.test(h.hudTurn) && /White/.test(g.hudTurn)
          && /7\.5/.test(h.ovText) && /7\.5/.test(g.ovText);
      }) && ok2;
      await show('match2 over');
      console.log('match2 ok', ok2);
    }
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 15).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !ok1 || !ok2 ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 15).forEach(l => console.log(l)); process.exit(1); });
