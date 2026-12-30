"use strict";
/* Real end-to-end check: starts the actual server as its own process on a
   free port and talks to it over real WebSocket connections.
   Run: npm test */

const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");

const ROOT = path.join(__dirname, "..");
const HEARTBEAT_MS = 400;
let passed = 0, failed = 0;

function ok(cond, label, extra) {
  if (cond) { passed++; console.log("  PASS " + label); }
  else { failed++; console.log("  FAIL " + label + (extra !== undefined ? "  -> " + JSON.stringify(extra) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* every test server gets its own throwaway data folder unless the test
   passes DATA_DIR itself (the restart checks do) */
function tmpDataDir() { return fs.mkdtempSync(path.join(os.tmpdir(), "bz-data-")); }

function startServer(env) {
  return new Promise((resolve, reject) => {
    env = Object.assign({ DATA_DIR: tmpDataDir() }, env);
    const child = spawn(process.execPath, ["server.js"], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: "0", HOST: "127.0.0.1" }, env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "", done = false;
    const srv = { child, out: () => out, exit: null, dataDir: env.DATA_DIR };
    srv.exited = new Promise((r) => child.on("exit", (code, sig) => { srv.exit = { code, sig }; r(srv.exit); }));
    child.stdout.on("data", (d) => {
      out += d;
      const m = /listening on [^:]+:(\d+)/.exec(out);
      if (m && !done) { done = true; srv.port = Number(m[1]); resolve(srv); }
    });
    child.stderr.on("data", (d) => { out += d; });
    child.on("exit", () => { if (!done) reject(new Error("server exited before listening:\n" + out)); });
    setTimeout(() => { if (!done) reject(new Error("server did not start:\n" + out)); }, 5000);
  });
}

function client(port, wsOpts) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, wsOpts || {});
  const c = { ws, inbox: [], closed: null, waiters: [] };
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    c.inbox.push(m);
    c.waiters.slice().forEach((w) => w());
  });
  c.closedP = new Promise((r) => ws.on("close", (code, reason) => { c.closed = { code, reason: reason.toString() }; r(c.closed); }));
  ws.on("error", () => {});
  c.open = new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  c.send = (o) => ws.send(typeof o === "string" ? o : JSON.stringify(o));
  /* wait for (and remove) the first message matching pred */
  c.next = (pred, ms) => new Promise((resolve) => {
    const check = () => {
      const i = c.inbox.findIndex(pred);
      if (i >= 0) { finish(c.inbox.splice(i, 1)[0]); return true; }
      return false;
    };
    let timer;
    const finish = (v) => { clearTimeout(timer); c.waiters = c.waiters.filter((w) => w !== check); resolve(v); };
    if (check()) return;
    c.waiters.push(check);
    timer = setTimeout(() => finish(null), ms || 1500);
  });
  c.waitClose = (ms) => Promise.race([c.closedP, sleep(ms || 2000).then(() => null)]);
  return c;
}

async function join(port, name, extra, wsOpts) {
  const c = client(port, wsOpts);
  await c.open;
  c.send(Object.assign({ t: "hello", v: 1, name: name }, extra || {}));
  c.welcome = await c.next((m) => m.t === "welcome");
  return c;
}

function getHealth(port) {
  return new Promise((resolve, reject) => {
    http.get("http://127.0.0.1:" + port + "/health", (res) => {
      let b = ""; res.on("data", (d) => b += d); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    }).on("error", reject);
  });
}

async function main() {
  console.log("== main server (heartbeat " + HEARTBEAT_MS + "ms) ==");
  const srv = await startServer({ HEARTBEAT_MS: String(HEARTBEAT_MS), TICK_MS: "50", HELLO_TIMEOUT_MS: "600", MAX_MSGS_PER_SEC: "30" });
  const port = srv.port;

  let h = await getHealth(port);
  ok(h.status === 200 && h.body.ok === true && h.body.players === 0, "health answers, 0 players", h);

  console.log("-- join");
  const a = await join(port, "Ann", { place: "park", x: 0.2, y: 0.6, look: { hair: "#402010", shirt: "#ff9ec4" } });
  ok(a.welcome && typeof a.welcome.id === "string" && a.welcome.room === "town", "A gets welcome with an id and room town", a.welcome);
  ok(a.welcome && a.welcome.players.length === 0, "A sees an empty town");
  ok(a.welcome && a.welcome.you.place === "park" && a.welcome.you.x === 0.2 && a.welcome.you.look.shirt === "#ff9ec4", "A's start place, spot and look are kept", a.welcome && a.welcome.you);

  const b = await join(port, "Bo");
  ok(b.welcome && b.welcome.players.length === 1 && b.welcome.players[0].id === a.welcome.id && b.welcome.players[0].name === "Ann", "B's welcome lists A", b.welcome);
  ok(b.welcome && b.welcome.id !== a.welcome.id, "A and B have different ids");
  const aj = await a.next((m) => m.t === "join");
  ok(aj && aj.player.id === b.welcome.id && aj.player.name === "Bo" && aj.player.place === "downtown", "A is told B joined", aj);
  h = await getHealth(port);
  ok(h.body.players === 2, "health shows 2 players", h.body);

  console.log("-- move");
  a.send({ t: "move", x: 0.31, y: 0.72, face: "left" });
  let st = await b.next((m) => m.t === "state");
  ok(st && st.players.length === 1 && st.players[0].id === a.welcome.id && st.players[0].x === 0.31 && st.players[0].y === 0.72 && st.players[0].face === "left", "B receives A's new position", st);
  await sleep(150);
  ok(!a.inbox.some((m) => m.t === "state"), "A is not sent its own position back", a.inbox);

  a.send({ t: "move", x: 5, y: -3 });
  st = await b.next((m) => m.t === "state");
  ok(st && st.players[0].x === 1 && st.players[0].y === 0, "out-of-range position is clamped to the stage", st);

  a.send({ t: "move", x: 0.4, y: 0.7, action: "dance", place: "club" });
  st = await b.next((m) => m.t === "state");
  ok(st && st.players[0].action === "dance" && st.players[0].place === "club", "action and place change reach B", st);

  /* many moves inside one tick collapse to the latest */
  for (let i = 1; i <= 5; i++) b.send({ t: "move", x: i / 10, y: 0.5 });
  st = await a.next((m) => m.t === "state");
  await sleep(150);
  ok(st && st.players[0].x === 0.5 && !a.inbox.some((m) => m.t === "state"), "5 moves in one tick arrive as one update with the latest spot", st);

  console.log("-- bad input");
  a.send({ t: "move", x: "nope", y: 0.5 });
  let er = await a.next((m) => m.t === "error");
  ok(er && er.code === "bad_xy", "non-number position is refused with an error", er);
  a.send({ t: "move", x: 0.9, y: 0.9, face: "sideways" });
  er = await a.next((m) => m.t === "error");
  ok(er && er.code === "bad_face", "bad facing is refused", er);
  a.send("this is not json");
  er = await a.next((m) => m.t === "error");
  ok(er && er.code === "bad_json", "non-JSON is refused", er);
  await sleep(150);
  ok(!b.inbox.some((m) => m.t === "state"), "refused messages moved nobody (B heard nothing)", b.inbox);
  a.send({ t: "hello", v: 1, name: "Again" });
  er = await a.next((m) => m.t === "error");
  ok(er && er.code === "already_joined", "a second hello is refused", er);

  console.log("-- ping");
  a.send({ t: "ping", ts: 12345 });
  const pg = await a.next((m) => m.t === "pong");
  ok(pg && pg.ts === 12345 && typeof pg.now === "number", "ping gets a pong with the same ts", pg);

  console.log("-- names");
  const n1 = await join(port, "  <b>WayTooLongNameForATag</b>\u0007  ");
  ok(n1.welcome && n1.welcome.you.name === "bWayTooLongNameF", "name is stripped of < > and control chars and cut to 16", n1.welcome && n1.welcome.you.name);
  const n2 = await join(port, "");
  ok(n2.welcome && n2.welcome.you.name === "Bug", "empty name falls back to Bug", n2.welcome && n2.welcome.you.name);
  n1.send({ t: "leave" }); n2.send({ t: "leave" });
  await n1.waitClose(); await n2.waitClose();
  a.inbox = a.inbox.filter((m) => m.t !== "join" && m.t !== "leave");
  b.inbox = b.inbox.filter((m) => m.t !== "join" && m.t !== "leave");

  console.log("-- leave");
  b.send({ t: "leave" });
  let lv = await a.next((m) => m.t === "leave");
  ok(lv && lv.id === b.welcome.id && lv.reason === "left", "A is told B left (reason left)", lv);
  const bc = await b.waitClose();
  ok(bc && bc.code === 1000, "B's socket closes normally (1000)", bc);

  const d = await join(port, "Dropper");
  await a.next((m) => m.t === "join");
  d.ws.terminate();   /* pull the plug, no goodbye */
  lv = await a.next((m) => m.t === "leave");
  ok(lv && lv.id === d.welcome.id && lv.reason === "dropped", "a pulled-plug player is reported as dropped", lv);

  console.log("-- heartbeat");
  const t0 = Date.now();
  const q = await join(port, "Quiet", null, { autoPong: false });   /* never answers pings */
  await a.next((m) => m.t === "join");
  lv = await a.next((m) => m.t === "leave", HEARTBEAT_MS * 3 + 500);
  const took = Date.now() - t0;
  ok(lv && lv.id === q.welcome.id && lv.reason === "timeout", "a silent player is removed with reason timeout", lv);
  ok(took >= HEARTBEAT_MS && took <= HEARTBEAT_MS * 2 + 400, "timeout lands between 1 and 2 heartbeats (took " + took + "ms)", took);
  const qc = await q.waitClose();
  ok(qc && qc.code === 1006, "the silent player's socket is cut (1006)", qc);
  ok(a.ws.readyState === 1 && a.closed === null, "A, who answers pings, is still connected after " + (Date.now() - t0) + "ms");
  h = await getHealth(port);
  ok(h.body.players === 1, "health shows 1 player left", h.body);

  /* a player who just stands there (sends nothing, answers pings) stays in */
  const idle = await join(port, "Idle");
  await sleep(HEARTBEAT_MS * 4 + 100);
  ok(idle.ws.readyState === 1 && idle.closed === null, "a player standing still for 4+ heartbeats is not kicked");
  idle.send({ t: "leave" }); await idle.waitClose();

  /* a player who answers no pings but keeps sending moves stays in */
  const busy = await join(port, "Busy", null, { autoPong: false });
  const busyTimer = setInterval(() => { if (busy.ws.readyState === 1) busy.send({ t: "move", x: Math.random(), y: 0.5 }); }, 100);
  await sleep(HEARTBEAT_MS * 3);
  clearInterval(busyTimer);
  ok(busy.ws.readyState === 1, "a player who keeps moving counts as alive without pongs");
  busy.send({ t: "leave" }); await busy.waitClose();

  console.log("-- gate keeping");
  const nh = client(port); await nh.open;
  const nhc = await nh.waitClose(1500);
  ok(nhc && nhc.code === 4001, "no hello within the limit closes with 4001", nhc);

  const bv = client(port); await bv.open;
  bv.send({ t: "hello", v: 99, name: "Old" });
  const bvc = await bv.waitClose();
  ok(bvc && bvc.code === 4002, "wrong protocol version closes with 4002", bvc);

  const pre = client(port); await pre.open;
  pre.send({ t: "move", x: 0.1, y: 0.1 });
  er = await pre.next((m) => m.t === "error");
  ok(er && er.code === "hello_first", "move before hello is refused", er);
  pre.ws.terminate();

  const fl = await join(port, "Flood");
  for (let i = 0; i < 60; i++) fl.send({ t: "move", x: 0.5, y: 0.5 });
  const flc = await fl.waitClose();
  ok(flc && flc.code === 4008, "60 messages at once (limit 30/s) closes with 4008", flc);

  const big = await join(port, "Big");
  big.send(JSON.stringify({ t: "move", x: 0.5, y: 0.5, pad: "x".repeat(6000) }));
  const bigc = await big.waitClose();
  ok(bigc && bigc.code === 1009, "a 6 KB message (cap 4 KB) closes with 1009", bigc);

  const junk = await join(port, "Junk");
  for (let i = 0; i < 5; i++) junk.send({ t: "whatever" });
  const junkc = await junk.waitClose();
  ok(junkc && junkc.code === 4007, "5 bad messages closes with 4007", junkc);

  await sleep(200);
  h = await getHealth(port);
  ok(h.body.players === 1, "after all that only A is still in town", h.body);
  ok(srv.exit === null, "server process is still running");

  console.log("-- shutdown");
  srv.child.kill("SIGTERM");
  const bye = await a.next((m) => m.t === "bye");
  ok(bye && bye.reason === "shutdown", "SIGTERM tells players goodbye first", bye);
  const ac = await a.waitClose();
  ok(ac && ac.code === 1001, "players are closed with 1001", ac);
  const ex = await Promise.race([srv.exited, sleep(4000).then(() => null)]);
  ok(ex && ex.code === 0, "server exits cleanly (code 0)", ex);

  console.log("== chat (5 lines per 1200ms) ==");
  const s4 = await startServer({ CHAT_WINDOW_MS: "1200", TICK_MS: "50" });
  const isChat = (m) => m.t === "chat";
  const quiet = async (c, label) => { await sleep(250); ok(!c.inbox.some(isChat), label, c.inbox.filter(isChat)); };

  const preChat = client(s4.port); await preChat.open;
  preChat.send({ t: "chat", text: "hi before hello" });
  er = await preChat.next((m) => m.t === "error");
  ok(er && er.code === "hello_first", "chat before hello is refused", er);
  preChat.ws.terminate();

  const ca = await join(s4.port, "Ann", { place: "cafe" });
  const cb = await join(s4.port, "Bo", { place: "cafe" });
  const cc = await join(s4.port, "Cy", { place: "park" });
  ok(ca.welcome && ca.welcome.chat && ca.welcome.chat.maxLen === 200 && ca.welcome.chat.max === 5 && ca.welcome.chat.windowMs === 1200, "welcome tells the client the chat limits", ca.welcome && ca.welcome.chat);

  console.log("-- same place hears it, other place does not");
  const before = Date.now();
  ca.send({ t: "chat", text: "hello cafe" });
  let ch = await cb.next(isChat);
  ok(ch && ch.id === ca.welcome.id && ch.name === "Ann" && ch.place === "cafe" && ch.text === "hello cafe", "B (same place) receives A's line with A's id, name and place", ch);
  ok(ch && typeof ch.ts === "number" && ch.ts >= before - 5 && ch.ts <= Date.now() + 5, "the line carries the server's time", ch);
  ok(ch && Object.keys(ch).sort().join(",") === "id,name,place,t,text,ts", "chat message has exactly t,id,name,place,text,ts", ch && Object.keys(ch));
  let echo = await ca.next(isChat);
  ok(echo && echo.id === ca.welcome.id && echo.text === "hello cafe" && echo.ts === ch.ts, "A gets its own line echoed back, same as B saw", echo);
  await quiet(cc, "C (other place) hears nothing");
  cb.send({ t: "chat", text: "hi Ann" });
  ch = await ca.next(isChat);
  ok(ch && ch.id === cb.welcome.id && ch.name === "Bo" && ch.text === "hi Ann", "A receives B's reply", ch);
  await cb.next(isChat);
  cc.send({ t: "chat", text: "anyone in the park?" });
  echo = await cc.next(isChat);
  ok(echo && echo.place === "park" && echo.text === "anyone in the park?", "C alone in the park still gets its own echo", echo);
  await quiet(ca, "A (cafe) does not hear the park");
  await quiet(cb, "B (cafe) does not hear the park");

  console.log("-- moving place changes who hears");
  cc.send({ t: "move", x: 0.5, y: 0.8, place: "cafe" });
  await ca.next((m) => m.t === "state");
  ca.inbox = ca.inbox.filter((m) => m.t !== "state"); cb.inbox = cb.inbox.filter((m) => m.t !== "state");
  await sleep(1250);   /* let the chat window empty */
  ca.send({ t: "chat", text: "welcome Cy" });
  ch = await cc.next(isChat);
  ok(ch && ch.id === ca.welcome.id && ch.place === "cafe" && ch.text === "welcome Cy", "after C walks into the cafe, C hears A", ch);
  await ca.next(isChat); await cb.next(isChat);
  cb.send({ t: "move", x: 0.2, y: 0.8, place: "park" });
  await ca.next((m) => m.t === "state");
  ca.send({ t: "chat", text: "Bo left" });
  ch = await cc.next(isChat);
  ok(ch && ch.text === "Bo left", "C (still in the cafe) hears the next line", ch);
  await ca.next(isChat);
  await quiet(cb, "B, who walked out to the park, no longer hears the cafe");
  /* place is taken from the sender at send time, in the same breath as a move */
  cb.send({ t: "move", x: 0.3, y: 0.8, place: "cafe" });
  cb.send({ t: "chat", text: "back" });
  ch = await ca.next(isChat);
  ok(ch && ch.id === cb.welcome.id && ch.place === "cafe" && ch.text === "back", "a line sent right after a move uses the new place", ch);
  await cb.next(isChat); await cc.next(isChat);

  console.log("-- spoofing");
  await sleep(1250);
  cb.send({ t: "chat", text: "it is me", id: ca.welcome.id, name: "Ann", place: "park", ts: 1, to: cc.welcome.id });
  ch = await ca.next(isChat);
  ok(ch && ch.id === cb.welcome.id && ch.name === "Bo" && ch.place === "cafe" && ch.ts > 1000, "id, name, place and ts typed in by the client are ignored", ch);
  ok(ch && ch.to === undefined, "extra client fields are not passed on", ch);
  await cb.next(isChat); await cc.next(isChat);

  console.log("-- text rules");
  const refused = async (payload, code, label) => {
    ca.send(payload);
    const e = await ca.next((m) => m.t === "error");
    ok(e && e.code === code, label, e);
  };
  await refused({ t: "chat", text: "" }, "chat_empty", "empty text is refused (chat_empty)");
  await refused({ t: "chat", text: "   \n\t  " }, "chat_empty", "only spaces and line breaks is refused (chat_empty)");
  await refused({ t: "chat", text: "\u0007\u0000\u001b" }, "chat_empty", "only control characters is refused (chat_empty)");
  await refused({ t: "chat", text: "x".repeat(201) }, "chat_too_long", "201 characters is refused (chat_too_long)");
  await refused({ t: "chat", text: 42 }, "chat_bad_text", "a number as text is refused (chat_bad_text)");
  await refused({ t: "chat", text: ["hi"] }, "chat_bad_text", "a list as text is refused (chat_bad_text)");
  await refused({ t: "chat" }, "chat_bad_text", "missing text is refused (chat_bad_text)");
  await refused({ t: "chat", text: null }, "chat_bad_text", "null text is refused (chat_bad_text)");
  await sleep(250);
  ok(!cb.inbox.some(isChat) && !ca.inbox.some(isChat), "none of the 8 refused lines reached anyone", cb.inbox);
  ok(ca.ws.readyState === 1 && ca.closed === null, "8 refused lines in a row did not disconnect the sender");
  /* refused lines must not use up the flood allowance either */
  ca.send({ t: "chat", text: "  a\u0007b\u0000c\nd\te\u009f  " });
  ch = await cb.next(isChat);
  ok(ch && ch.text === "abc d e", "control characters are stripped, line break and tab become a space, ends trimmed", ch);
  await ca.next(isChat); await cc.next(isChat);
  ca.send({ t: "chat", text: "y".repeat(200) });
  ch = await cb.next(isChat);
  ok(ch && ch.text.length === 200, "exactly 200 characters is accepted", ch && ch.text.length);
  await ca.next(isChat); await cc.next(isChat);
  const emoji = "\u{1F41B}".repeat(200);   /* 200 bugs = 400 UTF-16 units, 800 bytes */
  ca.send({ t: "chat", text: emoji });
  ch = await cb.next(isChat);
  ok(ch && ch.text === emoji, "200 emoji count as 200 characters and arrive intact", ch && ch.text.length);
  await ca.next(isChat); await cc.next(isChat);
  ca.send({ t: "chat", text: "<b>hi</b> & \"quotes\" \u{1F468}\u200D\u{1F469}\u200D\u{1F467}" });
  ch = await cb.next(isChat);
  ok(ch && ch.text === "<b>hi</b> & \"quotes\" \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "markup-looking text and joined emoji pass through untouched (client must draw it as text)", ch);
  await ca.next(isChat); await cc.next(isChat);

  console.log("-- flood limit");
  await sleep(1250);
  for (let i = 1; i <= 7; i++) ca.send({ t: "chat", text: "spam " + i });
  await sleep(300);
  let got = cb.inbox.filter(isChat).map((m) => m.text);
  ok(got.length === 5 && got[0] === "spam 1" && got[4] === "spam 5", "7 lines at once: only the first 5 are delivered", got);
  let rate = ca.inbox.filter((m) => m.t === "error");
  ok(rate.length === 2 && rate.every((m) => m.code === "chat_rate"), "the 2 extra lines each get error chat_rate", rate);
  ok(ca.inbox.filter(isChat).length === 5, "the sender's echoes match what was delivered (5)", ca.inbox.filter(isChat).length);
  ok(ca.ws.readyState === 1 && ca.closed === null, "going over the chat limit does not disconnect");
  cb.send({ t: "chat", text: "Bo can still talk" });
  ch = await ca.next((m) => isChat(m) && m.id === cb.welcome.id);
  ok(ch && ch.text === "Bo can still talk", "the limit is per player: B is not blocked by A's flood", ch);
  await cb.next((m) => isChat(m) && m.id === cb.welcome.id);   /* B's own echo */
  await cc.next((m) => isChat(m) && m.id === cb.welcome.id);
  ca.inbox = []; cb.inbox = []; cc.inbox = [];
  await sleep(1300);
  ca.send({ t: "chat", text: "calm again" });
  ch = await cb.next(isChat);
  ok(ch && ch.id === ca.welcome.id && ch.text === "calm again", "after the window passes A can chat again", ch);
  h = await getHealth(s4.port);
  ok(h.body.players === 3 && h.body.version === "0.3.0", "all 3 players still connected, server reports 0.3.0", h.body);
  s4.child.kill("SIGTERM"); await s4.exited;

  console.log("== full town (MAX_PLAYERS=2) ==");
  const s2 = await startServer({ MAX_PLAYERS: "2" });
  const f1 = await join(s2.port, "One"); const f2 = await join(s2.port, "Two");
  const f3 = client(s2.port); await f3.open;
  f3.send({ t: "hello", v: 1, name: "Three" });
  er = await f3.next((m) => m.t === "error");
  const f3c = await f3.waitClose();
  ok(er && er.code === "room_full" && f3c && f3c.code === 4003, "third player into a 2-player town is refused (4003)", { er, f3c });
  f1.send({ t: "leave" }); await f1.waitClose();
  const f4 = await join(s2.port, "Four");
  ok(f4.welcome && f4.welcome.players.length === 1, "a spot opens up once someone leaves", f4.welcome);
  ok(f2.ws.readyState === 1, "the player already inside was not disturbed");
  s2.child.kill("SIGTERM"); await s2.exited;

  console.log("== origin allow-list ==");
  const s3 = await startServer({ ALLOWED_ORIGINS: "file://,http://town.example" });
  const good = client(s3.port, { origin: "file://" });
  const goodOpen = await good.open.then(() => true, () => false);
  ok(goodOpen, "allowed origin connects");
  const bad = client(s3.port, { origin: "http://evil.example" });
  const badOpen = await bad.open.then(() => true, () => false);
  ok(!badOpen, "other origin is refused");
  s3.child.kill("SIGTERM"); await s3.exited;

  console.log("== bad config ==");
  const bc2 = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: "banana" }), stdio: "pipe" });
  const bcExit = await new Promise((r) => bc2.on("exit", (code) => r(code)));
  ok(bcExit === 2, "nonsense PORT stops with a clear config error (exit 2)", bcExit);

  await require("./char.js").charTests();

  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
}

module.exports = { ok, sleep, startServer, client, join, getHealth, tmpDataDir, ROOT, counts: () => ({ passed, failed }) };

if (require.main === module) main().catch((e) => { console.error("TEST RUN CRASHED:", e); process.exit(1); });
