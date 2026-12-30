// Verify: Park painted scene @ redesign/flat-engine tip — travel, walk, pond splash
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = '/home/hatch/workspace/.scratch/verify-worker';
const OUT = '/home/hatch/workspace/bugzville/screenshots';
app.setPath('userData', '/home/hatch/workspace/.scratch/verify-worker/profile-park2');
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
  report.playClicked = await clickButton(/Play/);
  await sleep(1200);
  report.startClicked = await clickButton(/Start playing/);
  await sleep(3000);
  report.posStart = await pos();

  // Downtown east edge -> Park: click at the far east edge, twice if needed
  let p = await stagePoint(0.995, 0.72);
  await clickAt(p.x, p.y);
  await sleep(5000);
  report.posAfterEast1 = await pos();
  if (!/"park"/.test(report.posAfterEast1 || '')) {
    p = await stagePoint(0.995, 0.6);
    await clickAt(p.x, p.y);
    await sleep(5000);
    report.posAfterEast2 = await pos();
  }
  await shot('verify-park-1.png');

  // click-to-walk inside the Park
  const before = await pos();
  p = await stagePoint(0.3, 0.72);
  await clickAt(p.x, p.y);
  await sleep(3500);
  report.walkFrom = before;
  report.walkTo = await pos();

  // pond click at the painted ellipse center (0.683, 0.588)
  p = await stagePoint(0.683, 0.588);
  await clickAt(p.x, p.y);
  await sleep(3500);
  report.posAfterPond = await pos(); p = await stagePoint(0.683, 0.588); await clickAt(p.x, p.y); await sleep(2500); report.posAfterPond2 = await pos();
  await shot('verify-park-2-pond.png');

  report.consoleErrors = errors;
  console.log('REPORT ' + JSON.stringify(report, null, 1));
  app.quit();
}).catch(e => { console.log('HARNESS FAIL: ' + e.message); app.quit(); });
