// Stage the web game files into www/ for the Capacitor (Android) build.
// The desktop/Electron build uses the repo-root files directly; this only
// copies what the Android app needs and stamps the current version.
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const www = join(root, 'www');

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

const files = [
  'index.html', 'styles.css', 'game.js',
  'home.html', 'rooms.css', 'script.js',
  'android-update.js',
];
for (const f of files) cpSync(join(root, f), join(www, f));
cpSync(join(root, 'assets'), join(www, 'assets'), { recursive: true });

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(www, 'version.json'), JSON.stringify({ version: pkg.version }));
console.log(`staged www/ @ ${pkg.version}`);
