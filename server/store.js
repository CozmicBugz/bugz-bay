"use strict";
/* Character storage (added in v1.2): one JSON file per character.

   data/chars/<charId>.json       the character
   data/chars/<charId>.json.bak   the version before the last write
   data/ledger/gems.jsonl         every gem change, one line each, append-only
   data/backup/<date>/            a daily copy of chars/ and ledger/, last 7 kept

   Writes are safe: the new text goes to <id>.json.tmp, is flushed to disk,
   the current file is copied to .bak, then the .tmp is renamed over the
   real file. A crash at any point leaves a whole file behind.

   The secret key (token) is never stored: only its SHA-256 hash is. */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const L = require("./looks");

const CHAR_ID_RE = /^c_[0-9a-f]{8}$/;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const START_COINS = 1500;
const START_GEMS = 10;
const BACKUPS_KEPT = 7;

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token), "utf8").digest("hex");
}

function newRecord(charId, name, look, now) {
  return {
    charId: charId, name: name, createdAt: now, admin: false,
    look: look,
    coins: START_COINS, gems: 0, tickets: 0, xp: 0, energy: 100,
    owned: [], cars: [], activeCar: null, catchBag: {},
    ash: { owned: false, bond: 0, pet: { treats: 0, ball: false, collars: ["red"], collar: "red" } },
    placed: {}, build: {}, walls: {}, floors: {},
    daily: { day: 0, bonus: false, quests: {} }, cooldowns: {},
  };
}

/* What a client is allowed to see of its own character: everything except
   the key hash. */
function publicRecord(rec) {
  const out = {};
  for (const k of Object.keys(rec)) if (k !== "tokenHash") out[k] = rec[k];
  return out;
}

function createStore(dataDir, log, opts) {
  log = log || function () {};
  const maxChars = (opts && opts.maxChars) || 500;
  const charsDir = path.join(dataDir, "chars");
  const ledgerDir = path.join(dataDir, "ledger");
  const backupDir = path.join(dataDir, "backup");
  const ledgerFile = path.join(ledgerDir, "gems.jsonl");
  fs.mkdirSync(charsDir, { recursive: true });
  fs.mkdirSync(ledgerDir, { recursive: true });

  /* a write that was cut off leaves a .tmp behind: it is never the real file */
  for (const f of fs.readdirSync(charsDir)) {
    if (f.endsWith(".tmp")) { fs.unlinkSync(path.join(charsDir, f)); log("removed leftover " + f); }
  }

  function fileOf(id) { return path.join(charsDir, id + ".json"); }
  function count() {
    return fs.readdirSync(charsDir).filter((f) => /^c_[0-9a-f]{8}\.json$/.test(f)).length;
  }

  function parseFile(file, id) {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch (e) { return { missing: true }; }
    try {
      const rec = JSON.parse(text);
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) throw new Error("not an object");
      if (rec.charId !== id) throw new Error("charId does not match the file name");
      if (typeof rec.tokenHash !== "string" || typeof rec.name !== "string") throw new Error("missing fields");
      if (!rec.look || typeof rec.look !== "object") throw new Error("missing look");
      if (!Number.isInteger(rec.coins) || !Number.isInteger(rec.gems)) throw new Error("bad wallet");
      return { rec: rec };
    } catch (e) { return { bad: e.message }; }
  }

  /* Reads a character from disk. Returns { rec } or { error }.
     A main file that will not parse is moved aside (never deleted, never
     overwritten) and the .bak is used instead when it is good. */
  function read(id) {
    if (typeof id !== "string" || !CHAR_ID_RE.test(id)) return { error: "char_not_found" };
    const file = fileOf(id);
    const main = parseFile(file, id);
    if (main.rec) return { rec: main.rec };
    const bak = parseFile(file + ".bak", id);
    if (main.missing && !bak.rec) return { error: "char_not_found" };
    if (main.bad) {
      const aside = file + ".corrupt-" + Date.now();
      try { fs.renameSync(file, aside); } catch (e) { /* leave it where it is */ }
      log("CHARACTER FILE DAMAGED " + id + " (" + main.bad + "), kept as " + path.basename(aside));
    }
    if (!bak.rec) { log("CHARACTER " + id + " has no usable backup"); return { error: "char_corrupt" }; }
    log("CHARACTER " + id + " restored from its .bak");
    writeFile(bak.rec, true);
    return { rec: bak.rec };
  }

  function writeFile(rec, skipBak) {
    const file = fileOf(rec.charId);
    const tmp = file + ".tmp";
    const fd = fs.openSync(tmp, "w", 0o600);
    try { fs.writeSync(fd, JSON.stringify(rec, null, 1) + "\n"); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    if (!skipBak && fs.existsSync(file)) fs.copyFileSync(file, file + ".bak");
    fs.renameSync(tmp, file);
  }

  function save(rec) {
    if (!rec || !CHAR_ID_RE.test(rec.charId)) throw new Error("save: bad character id");
    writeFile(rec, false);
  }

  /* THE ONLY WAY GEMS CHANGE. Writes the ledger line first (flushed to
     disk), then the character. amount is a whole number, plus or minus;
     reason is a short word chosen by server code, never by a client.
     Returns { ok, balance } or { error }. */
  function gemChange(rec, amount, reason) {
    if (!Number.isInteger(amount) || amount === 0) return { error: "bad_amount" };
    if (typeof reason !== "string" || !/^[a-z0-9_:-]{1,32}$/.test(reason)) return { error: "bad_reason" };
    const balance = rec.gems + amount;
    if (!Number.isInteger(balance) || balance < 0) return { error: "no_gems" };
    const line = JSON.stringify({ ts: Date.now(), char: rec.charId, amount: amount, reason: reason, balance: balance }) + "\n";
    const fd = fs.openSync(ledgerFile, "a", 0o600);
    try { fs.writeSync(fd, line); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    rec.gems = balance;
    save(rec);
    return { ok: true, balance: balance };
  }

  /* Makes a new character. look must already be checked. Returns
     { rec, token } or { error }. The token is returned this once and is
     not kept anywhere on the server. */
  function create(name, look) {
    if (count() >= maxChars) return { error: "char_limit" };
    let id;
    do { id = "c_" + crypto.randomBytes(4).toString("hex"); } while (fs.existsSync(fileOf(id)) || fs.existsSync(fileOf(id) + ".bak"));
    const token = crypto.randomBytes(32).toString("hex");
    const rec = newRecord(id, name, look, Date.now());
    rec.tokenHash = hashToken(token);
    save(rec);
    gemChange(rec, START_GEMS, "start");
    return { rec: rec, token: token };
  }

  /* Loads a character for the holder of its key. */
  function load(id, token) {
    const r = read(id);
    if (r.error) return r;
    if (typeof token !== "string" || !TOKEN_RE.test(token)) return { error: "char_bad_token" };
    const a = Buffer.from(hashToken(token), "hex"), b = Buffer.from(String(r.rec.tokenHash), "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: "char_bad_token" };
    return { rec: r.rec };
  }

  /* One copy of chars/ and ledger/ per day, the last 7 days kept. */
  function dailyBackup() {
    try {
      const day = new Date().toISOString().slice(0, 10);
      const dest = path.join(backupDir, day);
      if (fs.existsSync(dest)) return false;
      if (count() === 0) return false;   /* nothing to copy yet */
      fs.mkdirSync(path.join(dest, "chars"), { recursive: true });
      fs.mkdirSync(path.join(dest, "ledger"), { recursive: true });
      for (const f of fs.readdirSync(charsDir)) {
        if (/^c_[0-9a-f]{8}\.json$/.test(f)) fs.copyFileSync(path.join(charsDir, f), path.join(dest, "chars", f));
      }
      if (fs.existsSync(ledgerFile)) fs.copyFileSync(ledgerFile, path.join(dest, "ledger", "gems.jsonl"));
      const days = fs.readdirSync(backupDir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
      while (days.length > BACKUPS_KEPT) fs.rmSync(path.join(backupDir, days.shift()), { recursive: true, force: true });
      log("daily backup written: " + day);
      return true;
    } catch (e) { log("daily backup failed: " + e.message); return false; }
  }

  return { create, load, read, save, gemChange, dailyBackup, count, charsDir, ledgerFile, backupDir };
}

module.exports = { createStore, publicRecord, hashToken, newRecord, CHAR_ID_RE, TOKEN_RE, START_COINS, START_GEMS };
