// Verify: Park pond splash via right-click menu @ 43e454f (ellipse fix)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = '/home/hatch/workspace/.scratch/verify-worker';
const OUT = '/home/hatch/workspace/bugzville/screenshots';
app.setPath('userData', '/home/hatch/workspace/.scratch/verify-worker/profile-park3');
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
const pos = () => js(`window.__bzPos ? JSON.stringify(window.__bzPos()) : 'no hook'`).catch(() => 'err');

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1300, height: 860, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true } });
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 3) errors.push(msg); });
  win.webContents.on('render-process-gone', (e, d) => errors.push('RENDER GONE: ' + d.reason));

  await win.loadURL('file://' + ROOT + '/index.html');
  await sleep(2000);
  const report = {};
  await clickButton(/Play/);
  await sleep(1200);
  await clickButton(/Start playing/);
  await sleep(3000);

  let p = await stagePoint(0.995, 0.72);
  await clickAt(p.x, p.y);
  await sleep(5000);
  report.posInPark = await pos();

  // right-click ON the painted pond (ellipse center)
  p = await stagePoint(0.683, 0.588);
  await clickAt(p.x, p.y, 'right');
  await sleep(1500);
  report.menu = await js(`(() => { const ms = [...document.querySelectorAll('div,ul')]
    .filter(el => el.getClientRects().length > 0 && /Splash/.test(el.textContent || '') && el.textContent.length < 300);
    return ms.length ? ms[0].textContent.replace(/\\s+/g, ' ').slice(0, 160) : null; })()`);
  await shot('verify-park-3-menu.png');

  // click the Splash entry in the menu
  report.splashClicked = await js(`(() => { const el = [...document.querySelectorAll('div,li,button,span')]
    .filter(e => e.getClientRects().length > 0)
    .find(e => /^\\s*💦?\\s*Splash\\s*$/.test(e.textContent || '') || (e.textContent || '').trim() === '💦 Splash');
    if (!el) return false; el.click(); return true; })()`);
  await sleep(4500);
  report.posAfterSplash = await pos();
  await shot('verify-park-4-splash.png');

  report.consoleErrors = errors;
  console.log('REPORT ' + JSON.stringify(report, null, 1));
  app.quit();
}).catch(e => { console.log('HARNESS FAIL: ' + e.message); app.quit(); });
