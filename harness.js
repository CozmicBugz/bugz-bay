// Verify: Cafe worker flow + menu clamp @ redesign/flat-engine tip (2c974f4 stack)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = '/home/hatch/workspace/.scratch/verify-worker';
const OUT = '/home/hatch/workspace/bugzville/screenshots';
app.setPath('userData', '/home/hatch/workspace/.scratch/verify-worker/profile');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
let win;

async function shot(name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, name), img.toPNG());
}
async function js(code) { return win.webContents.executeJavaScript(code); }
async function stagePoint(fx, fy) {
  return js(`(() => { const r = document.getElementById('stage').getBoundingClientRect();
    return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) }; })()`);
}
async function clickAt(x, y, button = 'left') {
  win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1 });
  await sleep(90);
  win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 });
}
async function clickButton(re) {
  return js(`(() => { const b = [...document.querySelectorAll('button')]
    .find(el => ${re}.test(el.textContent || '') && el.getClientRects().length > 0);
    if (!b) return false; b.click(); return true; })()`);
}

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1300, height: 860, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true } });
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 3) errors.push(msg); });
  win.webContents.on('render-process-gone', (e, d) => errors.push('RENDER GONE: ' + d.reason));

  await win.loadURL('file://' + ROOT + '/index.html');
  await sleep(1500);
  await js(`localStorage.setItem('yoworld-wallet', JSON.stringify({coins: 1500})); 'seeded'`);
  await win.loadURL('file://' + ROOT + '/index.html');
  await sleep(2500);

  const report = {};
  report.playClicked = await clickButton(/Play/);
  await sleep(1500);
  report.startClicked = await clickButton(/Start playing/);
  await sleep(3000);
  await shot('verify-worker-0-town.png');

  // travel like a player: click Downtown's Cafe door zone (0.145, 0.655)
  let p = await stagePoint(0.145, 0.655);
  await clickAt(p.x, p.y);
  await sleep(5000);
  await shot('verify-worker-1-cafe.png');
  report.walletBefore = await js(`JSON.parse(localStorage.getItem('yoworld-wallet') || '{}').coins`);
  report.posAfterDoor = await js(`window.__bzPos ? JSON.stringify(window.__bzPos()) : 'no hook'`).catch(() => 'err');

  // click the worker (0.782, 0.72)
  p = await stagePoint(0.782, 0.72);
  await clickAt(p.x, p.y);
  await sleep(4000);
  await shot('verify-worker-2-talk.png');
  report.pageTextHasCoffee = await js(`document.body.innerText.includes('Coffee')`);
  report.talkText = await js(`(() => { const t = document.body.innerText.replace(/\\s+/g, ' ');
    const i = t.indexOf('Café worker'); return i >= 0 ? t.slice(i, i + 120) : t.slice(0, 120); })()`);

  // click the Order button on the Coffee row (row container holds the name)
  report.coffeeClicked = await js(`(() => { const rows = [...document.querySelectorAll('.sheet-body *, .sheet *')];
    const row = rows.find(el => /Coffee/.test(el.textContent || '') && el.querySelector && el.querySelector('button'));
    const b = row ? [...row.querySelectorAll('button')].find(x => /Order/i.test(x.textContent || '')) : null;
    if (!b) return false; b.click(); return true; })()`);
  await sleep(2500);
  await shot('verify-worker-3-ordered.png');
  report.walletAfter = await js(`JSON.parse(localStorage.getItem('yoworld-wallet') || '{}').coins`);
  report.afterOrderText = await js(`(() => { const t = document.body.innerText.replace(/\\s+/g, ' ');
    const i = t.indexOf('coming right up'); return i >= 0 ? t.slice(Math.max(0, i - 40), i + 60) : 'no serve line'; })()`);

  // close the sheet, then right-click the worker: menu clamp check
  await clickButton(/✕/);
  await sleep(800);
  p = await stagePoint(0.782, 0.72);
  await clickAt(p.x, p.y, 'right');
  await sleep(1200);
  await shot('verify-worker-4-menu.png');
  report.menuBox = await js(`(() => { const m = document.querySelector('.ctxmenu');
    if (!m || m.getClientRects().length === 0) return null;
    const r = m.getBoundingClientRect();
    return { bottom: Math.round(r.bottom), vh: innerHeight, overflow: Math.round(r.bottom - innerHeight), text: m.innerText.replace(/\\s+/g, ' ').slice(0, 80) }; })()`);

  report.consoleErrors = errors;
  console.log('REPORT ' + JSON.stringify(report, null, 1));
  app.quit();
}).catch(e => { console.log('HARNESS FAIL: ' + e.message); app.quit(); });
