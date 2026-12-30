"use strict";
/* BugzVille town server (skeleton).
   One shared town room. Players join, their positions are passed to
   everyone else, and they leave (cleanly, by dropping, or by going quiet).
   Chat lines are passed to the players in the same place.
   Since 0.3.0 it also keeps multiplayer characters (store.js): a player
   may join as a guest, as before, or with a character the server holds.
   The client can change what a character wears (looks.js checks it) and
   nothing else: coins, gems and items are only ever changed by the server.
   Plan: ../docs/SERVER-PREP.md. Messages: PROTOCOL.md. */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const P = require("./protocol");
const L = require("./looks");
const { createStore, publicRecord } = require("./store");

const VERSION = require("./package.json").version;

function intEnv(name, def, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(name + " must be a whole number from " + min + " to " + max + " (got " + JSON.stringify(raw) + ")");
  }
  return n;
}

function readConfig() {
  return {
    port: intEnv("PORT", 8787, 0, 65535),
    host: process.env.HOST || "0.0.0.0",
    maxPlayers: intEnv("MAX_PLAYERS", 32, 1, 500),
    tickMs: intEnv("TICK_MS", 100, 20, 2000),
    heartbeatMs: intEnv("HEARTBEAT_MS", 10000, 200, 120000),
    helloTimeoutMs: intEnv("HELLO_TIMEOUT_MS", 5000, 200, 60000),
    maxMsgsPerSec: intEnv("MAX_MSGS_PER_SEC", 40, 5, 1000),
    maxPayload: intEnv("MAX_PAYLOAD_BYTES", 4096, 256, 65536),
    maxStrikes: intEnv("MAX_BAD_MESSAGES", 5, 1, 100),
    /* chat flood limit: at most chatMax lines per chatWindowMs, per player */
    chatMax: intEnv("CHAT_MAX_MSGS", 5, 1, 100),
    chatWindowMs: intEnv("CHAT_WINDOW_MS", 5000, 100, 600000),
    /* characters: where the files live, and how many may exist at all */
    dataDir: process.env.DATA_DIR || path.join(__dirname, "data"),
    maxChars: intEnv("MAX_CHARACTERS", 500, 1, 100000),
    /* 1 = a hello without a character is refused (guests off) */
    requireCharacter: process.env.REQUIRE_CHARACTER === "1",
    /* look changes: at most charUpdateMax per charUpdateWindowMs, per player */
    charUpdateMax: intEnv("CHAR_UPDATE_MAX", 10, 1, 1000),
    charUpdateWindowMs: intEnv("CHAR_UPDATE_WINDOW_MS", 10000, 100, 600000),
    /* comma list of allowed Origin headers; empty = allow all (LAN use) */
    allowedOrigins: (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    /* serve tools/debug-client.html at /debug (off unless asked for) */
    debugPage: process.env.DEBUG_PAGE === "1",
  };
}

function createTownServer(cfg) {
  const players = new Map();   /* id -> player (only after a good hello) */
  const dirty = new Set();     /* ids that moved since the last tick */
  const startedAt = Date.now();
  let closing = false;

  function log(msg) { console.log(new Date().toISOString() + " " + msg); }

  const store = createStore(cfg.dataDir, log, { maxChars: cfg.maxChars });
  const inUse = new Map();     /* charId -> player id, while that character is in town */
  store.dailyBackup();
  const backupTimer = setInterval(() => store.dailyBackup(), 60 * 60 * 1000);
  backupTimer.unref();

  const httpServer = http.createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    if (req.method === "GET" && url === "/health") {
      const body = JSON.stringify({
        ok: true, name: "bugzville-server", version: VERSION, protocol: P.PROTOCOL_VERSION,
        players: players.size, maxPlayers: cfg.maxPlayers,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      });
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(body);
      return;
    }
    if (cfg.debugPage && req.method === "GET" && url === "/debug") {
      fs.readFile(path.join(__dirname, "tools", "debug-client.html"), (err, data) => {
        if (err) { res.writeHead(500); res.end("debug page missing"); return; }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(data);
      });
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("BugzVille town server. Connect with a WebSocket.\n");
  });

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: cfg.maxPayload,
    perMessageDeflate: false,
    verifyClient: (info, done) => {
      if (!cfg.allowedOrigins.length) return done(true);
      const origin = info.origin || info.req.headers.origin || "";
      if (cfg.allowedOrigins.includes(origin)) return done(true);
      log("refused origin " + JSON.stringify(origin));
      done(false, 403, "origin not allowed");
    },
  });

  function send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }
  function broadcast(obj, exceptId) {
    const text = JSON.stringify(obj);
    for (const p of players.values()) {
      if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(text);
    }
  }

  function removePlayer(ws, reason) {
    const p = ws.bz.player;
    if (!p || !players.has(p.id)) return;
    players.delete(p.id);
    dirty.delete(p.id);
    if (p.char && inUse.get(p.char.charId) === p.id) inUse.delete(p.char.charId);
    ws.bz.player = null;
    broadcast({ t: "leave", id: p.id, reason: reason });
    log("leave " + p.id + " " + JSON.stringify(p.name) + " (" + reason + ") players=" + players.size);
  }

  function strike(ws, code) {
    ws.bz.strikes++;
    send(ws, { t: "error", code: code });
    if (ws.bz.strikes >= cfg.maxStrikes) {
      ws.bz.leaveReason = "kicked";
      ws.close(P.CLOSE.BAD_MESSAGES, "too many bad messages");
    }
  }

  function onHello(ws, m) {
    if (ws.bz.player) return strike(ws, "already_joined");
    if (m.v !== P.PROTOCOL_VERSION) {
      send(ws, { t: "error", code: "bad_version", want: P.PROTOCOL_VERSION });
      ws.close(P.CLOSE.BAD_VERSION, "protocol version mismatch");
      return;
    }
    if (players.size >= cfg.maxPlayers) {
      send(ws, { t: "error", code: "room_full", max: cfg.maxPlayers });
      ws.close(P.CLOSE.ROOM_FULL, "town is full");
      return;
    }
    const player = {
      id: crypto.randomBytes(4).toString("hex"),
      name: P.cleanName(m.name),
      look: P.cleanLook(m.look),
      place: P.DEFAULT_PLACE, x: 0.5, y: 0.78, face: "down", action: null,
      chatTimes: [],   /* send times of this player's recent chat lines */
      updateTimes: [], /* times of this player's recent look changes */
      char: null,      /* the character record, or null for a guest */
      ws: ws,
    };
    while (players.has(player.id)) player.id = crypto.randomBytes(4).toString("hex");
    const bad = P.applyPosition(player, m, false);
    if (bad) return strike(ws, bad);

    /* Who is this: a new character, a saved one, or a guest?
       A refusal here joins nobody and writes nothing. */
    let newToken = null;
    const rid = typeof m.rid === "number" && Number.isFinite(m.rid) ? m.rid : null;
    if (m.create !== undefined && m.char !== undefined) return send(ws, { t: "error", code: "char_bad_request" });
    if (m.create !== undefined) {
      const c = m.create;
      if (!c || typeof c !== "object" || Array.isArray(c)) return send(ws, { t: "error", code: "char_bad_request" });
      /* a new character owns nothing and is never admin, whatever the client says */
      const chk = L.checkLook(L.defaultLook(), c.look, [], false);
      if (chk.error === "reserved_look") return send(ws, { t: "no", rid: rid, code: "reserved_look" });
      if (chk.error) return send(ws, { t: "error", code: chk.error === "not_owned" ? "char_bad_look" : chk.error });
      let made;
      try { made = store.create(P.cleanName(c.name), chk.look); }
      catch (e) { log("create failed: " + e.message); return send(ws, { t: "error", code: "char_save_failed" }); }
      if (made.error) return send(ws, { t: "error", code: made.error });
      player.char = made.rec; newToken = made.token;
      log("character created " + made.rec.charId + " " + JSON.stringify(made.rec.name));
    } else if (m.char !== undefined) {
      const c = m.char;
      if (!c || typeof c !== "object" || Array.isArray(c)) return send(ws, { t: "error", code: "char_bad_request" });
      let got;
      try { got = store.load(c.id, c.token); }
      catch (e) { log("load failed: " + e.message); return send(ws, { t: "error", code: "char_corrupt" }); }
      /* a wrong id or key counts toward the bad-message kick, so keys cannot be guessed at speed */
      if (got.error === "char_not_found" || got.error === "char_bad_token") return strike(ws, got.error);
      if (got.error) return send(ws, { t: "error", code: got.error });
      /* one character, one connection: the second login is refused */
      if (inUse.has(got.rec.charId)) return send(ws, { t: "error", code: "char_in_use" });
      player.char = got.rec;
    } else {
      if (cfg.requireCharacter) return send(ws, { t: "error", code: "char_required" });
      /* a guest is never admin, so a guest cannot wear the reserved pair either */
      if (L.isReservedLook(player.look)) return send(ws, { t: "no", rid: rid, code: "reserved_look" });
    }
    if (player.char) {
      player.name = player.char.name;
      player.look = Object.assign({}, player.char.look);
      if (player.char.admin === true) player.admin = true;
      inUse.set(player.char.charId, player.id);
    }
    clearTimeout(ws.bz.helloTimer);
    ws.bz.player = player;
    const others = [];
    for (const p of players.values()) others.push(P.publicPlayer(p));
    players.set(player.id, player);
    const welcome = {
      t: "welcome", v: P.PROTOCOL_VERSION, id: player.id, room: "town",
      you: P.publicPlayer(player), players: others,
      tickMs: cfg.tickMs, heartbeatMs: cfg.heartbeatMs, maxPlayers: cfg.maxPlayers,
      chat: { maxLen: P.CHAT_MAX_LEN, max: cfg.chatMax, windowMs: cfg.chatWindowMs },
    };
    if (player.char) welcome.char = publicRecord(player.char);
    if (newToken) welcome.token = newToken;   /* shown this once, never again */
    send(ws, welcome);
    broadcast({ t: "join", player: P.publicPlayer(player) }, player.id);
    log("join " + player.id + " " + JSON.stringify(player.name) + (player.char ? " as " + player.char.charId : " (guest)") + " players=" + players.size);
  }

  /* char_update changes what a character WEARS and nothing else: look,
     the pet's collar, the active car. Every value is checked against the
     game's lists and against what the character owns. Anything else in
     the message (coins, gems, owned, admin ...) is never read.
     The answer is {t:"ok",rid,...} or {t:"no",rid,code}; a refusal never
     disconnects and changes nothing. */
  function onCharUpdate(p, m) {
    const rid = typeof m.rid === "number" && Number.isFinite(m.rid) ? m.rid : null;
    const no = (code) => send(p.ws, { t: "no", rid: rid, code: code });
    if (rid === null) return no("bad_rid");
    const rec = p.char;
    if (!rec) return no("no_character");
    const now = Date.now();
    while (p.updateTimes.length && now - p.updateTimes[0] >= cfg.charUpdateWindowMs) p.updateTimes.shift();
    if (p.updateTimes.length >= cfg.charUpdateMax) return no("rate");
    if (m.look === undefined && m.collar === undefined && m.activeCar === undefined) return no("nothing_to_change");
    const chk = L.checkLook(rec.look, m.look, rec.owned, rec.admin === true);
    if (chk.error) return no(chk.error);
    let collar = rec.ash.pet.collar, activeCar = rec.activeCar;
    if (m.collar !== undefined) {
      if (typeof m.collar !== "string" || !rec.ash.pet.collars.includes(m.collar)) return no("not_owned");
      collar = m.collar;
    }
    if (m.activeCar !== undefined) {
      if (m.activeCar !== null && !(typeof m.activeCar === "string" && rec.cars.some((c) => c && c.id === m.activeCar))) return no("not_owned");
      activeCar = m.activeCar;
    }
    const old = { look: rec.look, collar: rec.ash.pet.collar, activeCar: rec.activeCar };
    const lookChanged = JSON.stringify(chk.look) !== JSON.stringify(rec.look);
    rec.look = chk.look; rec.ash.pet.collar = collar; rec.activeCar = activeCar;
    try { store.save(rec); }
    catch (e) {
      rec.look = old.look; rec.ash.pet.collar = old.collar; rec.activeCar = old.activeCar;
      log("save failed for " + rec.charId + ": " + e.message);
      return no("save_failed");
    }
    p.updateTimes.push(now);
    p.look = Object.assign({}, rec.look);
    send(p.ws, { t: "ok", rid: rid, look: rec.look, collar: collar, activeCar: activeCar });
    if (lookChanged) broadcast({ t: "look", id: p.id, look: rec.look }, p.id);
  }

  /* A chat line goes to everyone standing in the sender's place right now,
     the sender included (the echo is how the client learns what was
     accepted). id, name and place come from the server's own record of the
     sender: nothing the client puts in the message besides text is read.
     A refused line is an error with no strike, so a typo never kicks. */
  function onChat(p, m) {
    const c = P.cleanChat(m.text);
    if (c.error) return send(p.ws, { t: "error", code: c.error });
    const now = Date.now();
    while (p.chatTimes.length && now - p.chatTimes[0] >= cfg.chatWindowMs) p.chatTimes.shift();
    if (p.chatTimes.length >= cfg.chatMax) return send(p.ws, { t: "error", code: "chat_rate" });
    p.chatTimes.push(now);
    const text = JSON.stringify({ t: "chat", id: p.id, name: p.name, place: p.place, text: c.text, ts: now });
    for (const q of players.values()) {
      if (q.place === p.place && q.ws.readyState === 1) q.ws.send(text);
    }
  }

  function onMessage(ws, data, isBinary) {
    ws.bz.alive = true;
    /* flood guard: a fixed one-second window per connection */
    const now = Date.now();
    if (now - ws.bz.windowStart >= 1000) { ws.bz.windowStart = now; ws.bz.windowCount = 0; }
    ws.bz.windowCount++;
    if (ws.bz.windowCount > cfg.maxMsgsPerSec) {
      ws.bz.leaveReason = "kicked";
      ws.close(P.CLOSE.RATE, "too many messages");
      return;
    }
    if (isBinary) return strike(ws, "bad_json");
    let m;
    try { m = JSON.parse(data.toString("utf8")); } catch (e) { return strike(ws, "bad_json"); }
    if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.t !== "string") return strike(ws, "bad_message");

    if (m.t === "hello") return onHello(ws, m);
    if (m.t === "ping") return send(ws, { t: "pong", ts: m.ts === undefined ? null : m.ts, now: Date.now() });

    const p = ws.bz.player;
    if (!p) return strike(ws, "hello_first");

    if (m.t === "move") {
      const bad = P.applyPosition(p, m, true);
      if (bad) return strike(ws, bad);
      dirty.add(p.id);
      return;
    }
    if (m.t === "chat") return onChat(p, m);
    if (m.t === "char_update") return onCharUpdate(p, m);
    if (m.t === "leave") {
      ws.bz.leaveReason = "left";
      removePlayer(ws, "left");
      ws.close(1000, "bye");
      return;
    }
    return strike(ws, "unknown_type");
  }

  wss.on("connection", (ws, req) => {
    ws.bz = {
      player: null, alive: true, strikes: 0, leaveReason: null,
      windowStart: Date.now(), windowCount: 0,
      helloTimer: setTimeout(() => {
        if (!ws.bz.player) ws.close(P.CLOSE.NO_HELLO, "no hello");
      }, cfg.helloTimeoutMs),
    };
    ws.on("pong", () => { ws.bz.alive = true; });
    ws.on("message", (data, isBinary) => {
      try { onMessage(ws, data, isBinary); }
      catch (e) { log("message handler error: " + (e && e.stack || e)); }
    });
    ws.on("close", () => {
      clearTimeout(ws.bz.helloTimer);
      removePlayer(ws, ws.bz.leaveReason || "dropped");
    });
    ws.on("error", (e) => {
      /* e.g. a message over the size cap; ws closes the socket itself */
      if (!ws.bz.leaveReason) ws.bz.leaveReason = "kicked";
      log("socket error: " + (e && e.message));
    });
  });

  /* position broadcast: only players who moved since the last tick, and
     nobody gets their own position sent back */
  const tickTimer = setInterval(() => {
    if (!dirty.size) return;
    const moved = [];
    for (const id of dirty) { const p = players.get(id); if (p) moved.push(P.statePlayer(p)); }
    dirty.clear();
    if (!moved.length) return;
    for (const p of players.values()) {
      const list = moved.filter((s) => s.id !== p.id);
      if (list.length) send(p.ws, { t: "state", players: list });
    }
  }, cfg.tickMs);

  /* heartbeat: ping every socket each interval; a socket that showed no
     sign of life (pong or any message) since the previous ping is cut.
     Browsers answer pings on their own, the game needs no code for it. */
  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.bz) continue;
      if (!ws.bz.alive) {
        ws.bz.leaveReason = "timeout";
        removePlayer(ws, "timeout");
        ws.terminate();
        continue;
      }
      ws.bz.alive = false;
      try { ws.ping(); } catch (e) { /* closing */ }
    }
  }, cfg.heartbeatMs);

  function listen() {
    return new Promise((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(cfg.port, cfg.host, () => {
        httpServer.removeListener("error", reject);
        resolve(httpServer.address().port);
      });
    });
  }

  function close() {
    if (closing) return Promise.resolve();
    closing = true;
    clearInterval(tickTimer);
    clearInterval(heartbeatTimer);
    clearInterval(backupTimer);
    for (const ws of wss.clients) {
      if (ws.bz) { clearTimeout(ws.bz.helloTimer); ws.bz.leaveReason = "shutdown"; }
      send(ws, { t: "bye", reason: "shutdown" });
      ws.close(1001, "server shutting down");
    }
    return new Promise((resolve) => {
      const hard = setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 1500);
      wss.close(() => { httpServer.close(() => { clearTimeout(hard); resolve(); }); });
    });
  }

  return { listen, close, players, store };
}

if (require.main === module) {
  let cfg;
  try { cfg = readConfig(); }
  catch (e) { console.error("config error: " + e.message); process.exit(2); }
  let town;
  try { town = createTownServer(cfg); }
  catch (e) { console.error("could not start: " + e.message); process.exit(1); }
  town.listen().then((port) => {
    console.log("bugzville-server " + VERSION + " listening on " + cfg.host + ":" + port +
      " (max " + cfg.maxPlayers + " players, tick " + cfg.tickMs + "ms, heartbeat " + cfg.heartbeatMs + "ms, chat " + cfg.chatMax + " per " + cfg.chatWindowMs + "ms, characters in " + cfg.dataDir + (cfg.requireCharacter ? ", guests off" : "") + ")");
  }).catch((e) => { console.error("could not start: " + e.message); process.exit(1); });
  let stopping = false;
  function stop(sig) {
    if (stopping) return;
    stopping = true;
    console.log(sig + " received, closing");
    town.close().then(() => process.exit(0));
  }
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

module.exports = { createTownServer, readConfig };
