// Sweep verify @ branch tip: Beach render+splash, Market render, Decorate gate matrix
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = '/home/hatch/workspace/.scratch/verify-worker';
const OUT = '/home/hatch/workspace/bugzville/screenshots';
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
async function go(fx, fy, wait = 5000) {
  const p = await stagePoint(fx, fy);
  await clickAt(p.x, p.y);
  await sleep(wait);
}
async function clickButton(re) {
  return js(`(() => { const b = [...document.querySelectorAll('button')]
    .find(el => ${re}.test(el.textContent || '') && el.getClientRects().length > 0);
    if (!b) return false; b.click(); return true; })()`);
}
const pos = () => js(`window.__bzPos ? JSON.stringify(window.__bzPos()) : 'no hook'`).catch(() => 'err');
const decor = () => js(`(() => { const b = document.querySelector('#btnDecorate');
  if (!b) return 'missing'; const cs = getComputedStyle(b);
  return (cs.display === 'none' || b.getClientRects().length === 0) ? 'hidden' : 'VISIBLE'; })()`).catch(() => 'err');

async function boot(profile) {
  app.setPath('userData', '/home/hatch/workspace/.scratch/verify-worker/' + profile);
  win = new BrowserWindow({ width: 1300, height: 860, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true } });
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 3) errors.push(msg); });
  win.webContents.on('render-process-gone', (e, d) => errors.push('RENDER GONE: ' + d.reason));
  await win.loadURL('file://' + ROOT + '/index.html');
  await sleep(2000);
  await clickButton(/Play/);
  await sleep(1200);
  await clickButton(/Start playing/);
  await sleep(3000);
}

app.whenReady().then(async () => {
  const R = {};
  // ---- Boot 1: Downtown -> Park -> Beach (splash) -> back -> Market -> Neighborhood -> Home
  await boot('profile-sweep1');
  R.startPos = await pos();
  R.decorDowntown = await decor();
  await go(0.994, 0.81); R.posPark = await pos(); R.decorPark = await decor();
  await go(0.994, 0.91); R.posBeach = await pos(); R.decorBeach = await decor();
  await shot('sweep-beach.png');
  // sea splash: right-click the sea (y<.30), then click Splash in the menu
  let p = await stagePoint(0.335, 0.2);
  await clickAt(p.x, p.y, 'right');
  await sleep(1500);
  R.beachMenu = await js(`(() => { const ms = [...document.querySelectorAll('div,ul')]
    .filter(el => el.getClientRects().length > 0 && /Splash/.test(el.textContent || '') && el.textContent.length < 300);
    return ms.length ? ms[0].textContent.replace(/\\s+/g, ' ').slice(0, 120) : null; })()`);
  R.beachSplashClicked = await js(`(() => { const el = [...document.querySelectorAll('div,li,button,span')]
    .filter(e => e.getClientRects().length > 0)
    .find(e => (e.textContent || '').trim() === '💦 Splash');
    if (!el) return false; el.click(); return true; })()`);
  await sleep(4500);
  R.posAfterBeachSplash = await pos();
  await shot('sweep-beach-splash.png');
  await go(0.006, 0.755); R.posBackPark = await pos();
  await go(0.006, 0.91); R.posBackDowntown = await pos();
  await go(0.308, 0.655); R.posMarket = await pos(); R.decorMarket = await decor();
  await shot('sweep-market.png');
  await go(0.175, 0.707); R.posBackDowntown2 = await pos();
  await go(0.006, 0.777); R.posNeighborhood = await pos();
  await go(0.311, 0.666); R.posHome = await pos(); R.decorHome = await decor();
  await shot('sweep-home.png');
  win.close();

  // ---- Boot 2 (fresh profile): Mia's house without permission -> Decorate hidden
  await boot('profile-sweep2');
  await go(0.006, 0.777);
  await go(0.55, 0.666); R.posMia = await pos(); R.decorMia = await decor();

  R.consoleErrors = errors;
  console.log('REPORT ' + JSON.stringify(R, null, 1));
  app.quit();
}).catch(e => { console.log('HARNESS FAIL: ' + e.message); app.quit(); });
