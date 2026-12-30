"use strict";
/* Character checks (0.3.0, protocol v1.2): create, load by key, storage
   that survives a restart and a damaged file, look changes, the reserved
   look, and the gem ledger. Like run.js, this starts the real server as
   its own process and talks to it over real WebSocket connections.
   Run alone: node test/char.js      Run with everything: npm test */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const T = require("./run.js");
const { ok, sleep, startServer, client, join, getHealth, tmpDataDir, ROOT } = T;
const L = require(path.join(ROOT, "looks.js"));

const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const isReply = (m) => m.t === "welcome" || m.t === "error" || m.t === "no";
const stop = async (srv, sig) => { srv.child.kill(sig || "SIGTERM"); await srv.exited; };

/* connect, send one hello, return the client with .reply = the answer */
async function hello(port, extra) {
  const c = client(port);
  await c.open;
  c.send(Object.assign({ t: "hello", v: 1 }, extra || {}));
  c.reply = await c.next(isReply);
  c.welcome = c.reply && c.reply.t === "welcome" ? c.reply : null;
  return c;
}
async function bye(c) { if (c.ws.readyState === 1) { c.send({ t: "leave" }); await c.waitClose(); } }
/* send a request with a rid and wait for the ok/no carrying that rid */
async function ask(c, msg) {
  c.send(msg);
  return c.next((m) => (m.t === "ok" || m.t === "no") && m.rid === (msg.rid === undefined ? null : msg.rid));
}

async function charTests() {
  console.log("== characters (protocol v1.2) ==");
  const DATA = tmpDataDir();
  const chars = path.join(DATA, "chars"), ledger = path.join(DATA, "ledger", "gems.jsonl");
  const fileOf = (id) => path.join(chars, id + ".json");
  const onDisk = (id) => JSON.parse(fs.readFileSync(fileOf(id), "utf8"));
  const ledgerLines = () => fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const charCount = () => fs.readdirSync(chars).filter((f) => /^c_[0-9a-f]{8}\.json$/.test(f)).length;
  let srv = await startServer({ DATA_DIR: DATA, TICK_MS: "50" });
  let port = srv.port;
  let h, r, er;

  console.log("-- guests still work");
  const bo = await join(port, "Bo", { place: "cafe" });
  ok(bo.welcome && bo.welcome.char === undefined && bo.welcome.token === undefined, "a hello with no character joins as a guest: no char, no key", bo.welcome);
  ok(charCount() === 0, "a guest writes no character file");

  console.log("-- create");
  let ann = await hello(port, { create: { name: "Ann", look: { hair: L.HAIRS[1], outfit: "hoodie" } }, place: "cafe", x: 0.3, y: 0.7 });
  const w = ann.welcome;
  ok(w && w.char && /^c_[0-9a-f]{8}$/.test(w.char.charId) && w.char.name === "Ann", "create answers welcome with a character id and the name", ann.reply);
  ok(w && typeof w.token === "string" && /^[0-9a-f]{64}$/.test(w.token), "create hands back a 64-hex secret key");
  ok(w && w.char.coins === 1500 && w.char.gems === 10 && w.char.tickets === 0 && Array.isArray(w.char.owned) && w.char.owned.length === 0 && w.char.admin === false,
    "a new character starts with 1500 coins, 10 gems, nothing owned, not admin", w && w.char);
  ok(w && w.char.look.hair === L.HAIRS[1] && w.char.look.outfit === "hoodie" && w.char.look.skin === L.SKINS[0] && w.char.look.hairStyle === "classic" && w.char.look.accessory === null,
    "the look keeps what was chosen and fills the rest with the game's defaults", w && w.char.look);
  ok(w && w.you.name === "Ann" && JSON.stringify(w.you.look) === JSON.stringify(w.char.look) && w.you.place === "cafe" && w.you.x === 0.3, "the player in town wears the character's name and look", w && w.you);
  ok(w && w.char.tokenHash === undefined && !JSON.stringify(w).includes(sha256(w.token)), "the welcome does not contain the stored key hash");
  const annId = w.char.charId, annKey = w.token;
  const raw = fs.readFileSync(fileOf(annId), "utf8");
  ok(!raw.includes(annKey) && JSON.parse(raw).tokenHash === sha256(annKey), "the file holds only the hash of the key, never the key");
  let led = ledgerLines();
  ok(led.length === 1 && led[0].char === annId && led[0].amount === 10 && led[0].reason === "start" && led[0].balance === 10 && typeof led[0].ts === "number",
    "the starting 10 gems are one ledger line: when, character, amount, reason, balance after", led);
  let bj = await bo.next((m) => m.t === "join");
  ok(bj && bj.player.name === "Ann" && bj.player.look.outfit === "hoodie" && bj.player.admin === undefined, "others are told the character joined, with its look and no admin mark", bj);

  console.log("-- create cannot be talked into a wallet");
  const rich = await hello(port, { create: { name: "Rich", coins: 999999, gems: 9999, tickets: 50, admin: true, owned: ["acc-crown"], charId: "c_00000000", look: {} },
    coins: 999999, gems: 9999, admin: true });
  const rc = rich.welcome && rich.welcome.char;
  ok(rc && rc.coins === 1500 && rc.gems === 10 && rc.tickets === 0 && rc.admin === false && rc.owned.length === 0 && rc.charId !== "c_00000000",
    "coins, gems, tickets, admin, owned and id sent by the client at create are ignored", rc);
  const rd = rc && onDisk(rc.charId);
  ok(rd && rd.coins === 1500 && rd.gems === 10 && rd.admin === false && rich.welcome.you.admin === undefined, "and the file on disk says the same", rd);
  ok(ledgerLines().length === 2 && ledgerLines()[1].amount === 10, "the ledger shows only the normal starting gems for that character", ledgerLines());
  await bye(rich);

  console.log("-- create refusals write nothing");
  const n0 = charCount(); h = await getHealth(port); const p0 = h.body.players;
  const refusedCreate = async (create, type, code, label, extra) => {
    const c = await hello(port, Object.assign({ create: create }, extra || {}));
    ok(c.reply && c.reply.t === type && c.reply.code === code && c.welcome === null, label, c.reply);
    c.ws.terminate();
  };
  await refusedCreate({ name: "X", look: { hair: "#123456" } }, "error", "char_bad_look", "a hair colour the game does not have is refused (char_bad_look)");
  await refusedCreate({ name: "X", look: { skin: 5 } }, "error", "char_bad_look", "a non-string look value is refused");
  await refusedCreate({ name: "X", look: { outfit: "gown" } }, "error", "char_bad_look", "a shop-locked outfit cannot be worn at create");
  await refusedCreate({ name: "X", look: { accessory: "acc-cap" } }, "error", "char_bad_look", "an accessory cannot be worn at create (nothing is owned yet)");
  await refusedCreate({ name: "X", look: { coins: "1" } }, "error", "char_bad_look", "an unknown key inside look is refused");
  await refusedCreate({ name: "X", look: "teal" }, "error", "char_bad_look", "a look that is not an object is refused");
  await refusedCreate("Ann", "error", "char_bad_request", "create that is not an object is refused");
  await refusedCreate({ name: "X" }, "error", "bad_xy", "a bad position on a create hello is refused first", { x: "nope", y: 0.5 });
  const both = await hello(port, { create: { name: "X" }, char: { id: annId, token: annKey } });
  ok(both.reply && both.reply.code === "char_bad_request", "create and char in the same hello is refused", both.reply);
  both.ws.terminate();
  await sleep(100);
  h = await getHealth(port);
  ok(charCount() === n0 && h.body.players === p0, "none of those refusals made a file or put anyone in town", { files: charCount(), players: h.body.players });

  console.log("-- load by key");
  const again = await hello(port, { char: { id: annId, token: annKey } });
  ok(again.reply && again.reply.t === "error" && again.reply.code === "char_in_use", "a second login while the character is in town is refused (char_in_use)", again.reply);
  again.ws.terminate();
  ok(ann.ws.readyState === 1, "the first login is not disturbed by that");
  await bye(ann);
  ann = await hello(port, { char: { id: annId, token: annKey }, place: "cafe" });
  ok(ann.welcome && ann.welcome.char.charId === annId && ann.welcome.char.coins === 1500 && ann.welcome.char.look.outfit === "hoodie" && ann.welcome.you.name === "Ann",
    "after leaving, the right key loads the same character", ann.reply);
  ok(ann.welcome && ann.welcome.token === undefined, "the key is not sent again on load");
  await bo.next((m) => m.t === "join" && m.player.name === "Ann");
  const wrongKey = crypto.randomBytes(32).toString("hex");
  const refusedLoad = async (char, code, label) => {
    const c = await hello(port, { char: char });
    ok(c.reply && c.reply.t === "error" && c.reply.code === code && c.welcome === null, label, c.reply);
    c.ws.terminate();
  };
  await bye(ann);
  await refusedLoad({ id: annId, token: wrongKey }, "char_bad_token", "a wrong key is refused (char_bad_token)");
  await refusedLoad({ id: annId, token: "short" }, "char_bad_token", "a malformed key is refused");
  await refusedLoad({ id: annId }, "char_bad_token", "a missing key is refused");
  await refusedLoad({ id: annId, token: sha256(annKey) }, "char_bad_token", "the stored hash itself does not work as a key");
  await refusedLoad({ id: "c_ffffffff", token: annKey }, "char_not_found", "an unknown character id is refused (char_not_found)");
  /* a real, valid character file placed OUTSIDE chars/: an id that climbs out must not reach it */
  const outKey = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(path.join(DATA, "x.json"), JSON.stringify(Object.assign(onDisk(annId), { charId: "../x", tokenHash: sha256(outKey) })));
  await refusedLoad({ id: "../x", token: outKey }, "char_not_found", "an id that points outside the characters folder is refused");
  await refusedLoad({ id: 42, token: annKey }, "char_not_found", "an id that is not a string is refused");
  await refusedLoad("c_ffffffff", "char_bad_request", "char that is not an object is refused");
  const guesser = client(port); await guesser.open;
  for (let i = 0; i < 5; i++) guesser.send({ t: "hello", v: 1, char: { id: annId, token: crypto.randomBytes(32).toString("hex") } });
  const gc = await guesser.waitClose();
  ok(gc && gc.code === 4007, "5 wrong keys on one connection closes it (4007)", gc);
  ann = await hello(port, { char: { id: annId, token: annKey, admin: true }, place: "cafe", admin: true });
  ok(ann.welcome && ann.welcome.char.admin === false && ann.welcome.you.admin === undefined, "after all those refusals the right key still works, and admin typed in at load is ignored", ann.reply);
  bo.inbox = [];

  console.log("-- look update");
  const gemsBefore = ledgerLines().length;
  r = await ask(ann, { t: "char_update", rid: 7, look: { hairStyle: "bun", outfit: "denim", shirt: L.SHIRTS[2] } });
  ok(r && r.t === "ok" && r.rid === 7 && r.look.hairStyle === "bun" && r.look.outfit === "denim" && r.look.shirt === L.SHIRTS[2] && r.look.hair === L.HAIRS[1],
    "char_update answers ok with the same rid and the whole new look", r);
  let lk = await bo.next((m) => m.t === "look");
  ok(lk && lk.id === ann.welcome.id && lk.look.outfit === "denim" && lk.look.hairStyle === "bun" && Object.keys(lk).sort().join(",") === "id,look,t", "the other player is sent look{id,look}", lk);
  await sleep(120);
  ok(!ann.inbox.some((m) => m.t === "look"), "the changer is not sent its own look message");
  ok(onDisk(annId).look.outfit === "denim" && fs.existsSync(fileOf(annId) + ".bak"), "the new look is on disk at once, and the old file is kept as .bak");
  const cy = await join(port, "Cy");
  const seen = cy.welcome && cy.welcome.players.find((p) => p.id === ann.welcome.id);
  ok(seen && seen.look.outfit === "denim" && seen.name === "Ann", "a player who joins later sees the new look", seen);
  await bye(cy);

  console.log("-- look update cannot touch the wallet");
  r = await ask(ann, { t: "char_update", rid: 8, look: { hairStyle: "long" }, coins: 999999, gems: 500, tickets: 9, xp: 9999, energy: 1, owned: ["acc-crown"], cars: [{ id: "c1" }], admin: true, name: "Hacker", charId: "c_00000000", tokenHash: "00" });
  let d = onDisk(annId);
  ok(r && r.t === "ok" && d.look.hairStyle === "long", "an update carrying wallet fields still applies its look part", r);
  ok(d.coins === 1500 && d.gems === 10 && d.tickets === 0 && d.xp === 0 && d.energy === 100 && d.owned.length === 0 && d.cars.length === 0, "coins, gems, tickets, xp, energy, owned and cars in the message changed nothing", d);
  ok(d.admin === false && d.name === "Ann" && d.charId === annId && d.tokenHash === sha256(annKey), "admin, name, id and key hash in the message changed nothing");
  ok(r && Object.keys(r).sort().join(",") === "activeCar,collar,look,rid,t", "the ok answer carries only rid, look, collar and activeCar", r && Object.keys(r));
  r = await ask(ann, { t: "char_update", rid: 9, coins: 999999, gems: 500 });
  ok(r && r.t === "no" && r.code === "nothing_to_change" && onDisk(annId).coins === 1500 && onDisk(annId).gems === 10, "an update with only wallet fields is refused and changes nothing", r);
  ann.send({ t: "gems", amount: 100 }); er = await ann.next((m) => m.t === "error");
  ann.send({ t: "set_wallet", coins: 5 }); const er2 = await ann.next((m) => m.t === "error");
  ok(er && er.code === "unknown_type" && er2 && er2.code === "unknown_type" && onDisk(annId).gems === 10, "made-up money messages are unknown types and change nothing", { er, er2 });
  ok(ledgerLines().length === gemsBefore, "no client message in this whole section wrote a gem ledger line", ledgerLines().length);

  console.log("-- look update refusals");
  const lookBefore = JSON.stringify(onDisk(annId).look);
  const refusedUpd = async (msg, code, label) => {
    const a = await ask(ann, msg);
    ok(a && a.t === "no" && a.code === code && a.rid === (msg.rid === undefined ? null : msg.rid), label, a);
  };
  await refusedUpd({ t: "char_update", rid: 20, look: { hair: "#00ff00" } }, "char_bad_look", "a colour outside the game's list is refused (char_bad_look), rid echoed");
  await refusedUpd({ t: "char_update", rid: 21, look: { hairStyle: "spikes" } }, "char_bad_look", "an unknown hair style is refused");
  await refusedUpd({ t: "char_update", rid: 22, look: { coins: 5 } }, "char_bad_look", "an unknown key inside look is refused");
  await refusedUpd({ t: "char_update", rid: 23, look: [] }, "char_bad_look", "a look that is not an object is refused");
  await refusedUpd({ t: "char_update", rid: 24, look: { outfit: "gown" } }, "not_owned", "a shop-locked outfit that is not owned is refused (not_owned)");
  await refusedUpd({ t: "char_update", rid: 25, look: { accessory: "acc-cap" } }, "not_owned", "an accessory that is not owned is refused (not_owned)");
  await refusedUpd({ t: "char_update", rid: 26, look: { accessory: "acc-nope" } }, "char_bad_look", "an accessory the game does not have is refused");
  await refusedUpd({ t: "char_update", rid: 27, collar: "blue" }, "not_owned", "a collar that is not owned is refused");
  await refusedUpd({ t: "char_update", rid: 28, activeCar: "c1" }, "not_owned", "a car that is not owned is refused");
  await refusedUpd({ t: "char_update", look: { hairStyle: "bun" } }, "bad_rid", "an update without a rid is refused (bad_rid)");
  /* half good, half bad: nothing of it may land */
  await refusedUpd({ t: "char_update", rid: 29, look: { hairStyle: "mohawk", shirt: "#nope" } }, "char_bad_look", "an update that is half bad is refused whole");
  ok(JSON.stringify(onDisk(annId).look) === lookBefore, "none of the 11 refusals changed the look on disk", onDisk(annId).look);
  ok(ann.ws.readyState === 1 && ann.closed === null, "11 refusals in a row did not disconnect the player");
  await sleep(120);
  ok(!bo.inbox.some((m) => m.t === "look" && m.look.hairStyle !== "long"), "and the other player was told nothing");
  r = await ask(ann, { t: "char_update", rid: 30, collar: "red", activeCar: null, look: { accessory: null } });
  ok(r && r.t === "ok" && r.collar === "red" && r.activeCar === null, "the free red collar, no car and no accessory are accepted", r);
  r = await ask(bo, { t: "char_update", rid: 1, look: { hairStyle: "bun" } });
  ok(r && r.t === "no" && r.code === "no_character", "a guest cannot use char_update (no_character)", r);

  console.log("-- reserved look: teal hair + striped sweater together");
  const TEAL = L.RESERVED_HAIR, SWEATER = L.RESERVED_OUTFIT;
  const nR = charCount();
  await refusedCreate({ name: "Fake", look: { hair: TEAL, outfit: SWEATER } }, "no", "reserved_look", "create with the pair is refused for a normal player: no{code:reserved_look}");
  await refusedCreate({ name: "Fake", admin: true, look: { hair: TEAL, outfit: SWEATER } }, "no", "reserved_look", "typing admin:true into create does not get past it");
  ok(charCount() === nR, "the refused creates wrote no file");
  const tealOnly = await hello(port, { create: { name: "Teal", look: { hair: TEAL } } });
  ok(tealOnly.welcome && tealOnly.welcome.char.look.hair === TEAL && tealOnly.welcome.char.look.outfit === "tee", "teal hair alone is allowed at create", tealOnly.reply);
  const swOnly = await hello(port, { create: { name: "Sweater", look: { outfit: SWEATER } } });
  ok(swOnly.welcome && swOnly.welcome.char.look.outfit === SWEATER && swOnly.welcome.char.look.hair === L.HAIRS[0], "the striped sweater alone is allowed at create", swOnly.reply);
  const tealId = tealOnly.welcome.char.charId, swId = swOnly.welcome.char.charId;
  r = await ask(tealOnly, { t: "char_update", rid: 1, look: { outfit: SWEATER } });
  ok(r && r.t === "no" && r.code === "reserved_look" && onDisk(tealId).look.outfit === "tee", "teal hair then adding the sweater is refused, and nothing changed", r);
  r = await ask(swOnly, { t: "char_update", rid: 1, look: { hair: TEAL } });
  ok(r && r.t === "no" && r.code === "reserved_look" && onDisk(swId).look.hair === L.HAIRS[0], "the sweater then adding teal hair is refused, and nothing changed", r);
  r = await ask(ann, { t: "char_update", rid: 40, look: { hair: TEAL, outfit: SWEATER } });
  ok(r && r.t === "no" && r.code === "reserved_look", "both in one update is refused for a normal player", r);
  r = await ask(ann, { t: "char_update", rid: 41, look: { hair: TEAL, outfit: SWEATER }, admin: true });
  ok(r && r.t === "no" && r.code === "reserved_look", "typing admin:true into the update does not get past it", r);
  r = await ask(ann, { t: "char_update", rid: 42, look: { hair: TEAL } });
  ok(r && r.t === "ok" && r.look.hair === TEAL, "teal hair alone is allowed by update", r);
  r = await ask(ann, { t: "char_update", rid: 43, look: { hair: L.HAIRS[1], outfit: SWEATER } });
  ok(r && r.t === "ok" && r.look.outfit === SWEATER && r.look.hair === L.HAIRS[1], "swapping teal out and the sweater in, in one update, is allowed", r);
  const gFake = await hello(port, { name: "GuestFake", look: { hair: TEAL, outfit: SWEATER } });
  ok(gFake.reply && gFake.reply.t === "no" && gFake.reply.code === "reserved_look" && gFake.welcome === null, "a guest sending the pair is refused too", gFake.reply);
  gFake.ws.terminate();
  const gTeal = await join(port, "GuestTeal", { look: { hair: TEAL, outfit: "tee" } });
  ok(gTeal.welcome && gTeal.welcome.you.look.hair === TEAL, "a guest with teal hair alone gets in", gTeal.welcome);
  await bye(gTeal); await bye(tealOnly); await bye(swOnly);

  console.log("-- admin: set only in the file on the host");
  await bye(ann);
  const adminRec = onDisk(annId); adminRec.admin = true;
  fs.writeFileSync(fileOf(annId), JSON.stringify(adminRec, null, 1));
  bo.inbox = [];
  ann = await hello(port, { char: { id: annId, token: annKey }, place: "cafe" });
  ok(ann.welcome && ann.welcome.char.admin === true && ann.welcome.you.admin === true, "after the host edits the file, the character loads as admin", ann.reply);
  bj = await bo.next((m) => m.t === "join");
  ok(bj && bj.player.admin === true, "other players are told this player is admin", bj);
  r = await ask(ann, { t: "char_update", rid: 50, look: { hair: TEAL, outfit: SWEATER } });
  ok(r && r.t === "ok" && r.look.hair === TEAL && r.look.outfit === SWEATER, "the admin character may wear teal hair + striped sweater", r);
  lk = await bo.next((m) => m.t === "look");
  ok(lk && lk.look.hair === TEAL && lk.look.outfit === SWEATER, "and others see it", lk);

  console.log("-- restart keeps the character");
  await stop(srv);
  ok(srv.exit && srv.exit.code === 0, "server with characters exits cleanly on SIGTERM", srv.exit);
  fs.writeFileSync(path.join(chars, "c_deadbeef.json.tmp"), "{\"half\":");
  srv = await startServer({ DATA_DIR: DATA, TICK_MS: "50" }); port = srv.port;
  ok(!fs.existsSync(path.join(chars, "c_deadbeef.json.tmp")), "a leftover half-written .tmp is cleared at start");
  ann = await hello(port, { char: { id: annId, token: annKey } });
  const c2 = ann.welcome && ann.welcome.char;
  ok(c2 && c2.charId === annId && c2.name === "Ann" && c2.coins === 1500 && c2.gems === 10 && c2.admin === true && c2.look.hair === TEAL && c2.look.outfit === SWEATER && c2.look.shirt === L.SHIRTS[2],
    "after a restart the same key loads the same character: look, wallet and admin intact", ann.reply);
  const wrong2 = await hello(port, { char: { id: annId, token: wrongKey } });
  ok(wrong2.reply && wrong2.reply.t === "error" && wrong2.reply.code === "char_bad_token" && wrong2.welcome === null, "after a restart a wrong key is still refused", wrong2.reply);
  wrong2.ws.terminate();
  const today = new Date().toISOString().slice(0, 10);
  ok(fs.existsSync(path.join(DATA, "backup", today, "chars", annId + ".json")) && fs.existsSync(path.join(DATA, "backup", today, "ledger", "gems.jsonl")),
    "the day's backup copy of the characters and the ledger exists");

  console.log("-- power cut (SIGKILL) right after an ok");
  r = await ask(ann, { t: "char_update", rid: 60, look: { hairStyle: "mohawk" } });
  ok(r && r.t === "ok", "look changed to mohawk", r);
  await stop(srv, "SIGKILL");
  srv = await startServer({ DATA_DIR: DATA, TICK_MS: "50" }); port = srv.port;
  ann = await hello(port, { char: { id: annId, token: annKey } });
  ok(ann.welcome && ann.welcome.char.look.hairStyle === "mohawk", "a change the server said ok to survives the server being killed with no goodbye", ann.reply);

  console.log("-- damaged file falls back to .bak");
  r = await ask(ann, { t: "char_update", rid: 61, look: { hairStyle: "bald" } });   /* .bak now holds mohawk, main holds bald */
  ok(r && r.t === "ok" && JSON.parse(fs.readFileSync(fileOf(annId) + ".bak", "utf8")).look.hairStyle === "mohawk", "the .bak holds the version before the last change", r);
  await bye(ann);
  fs.writeFileSync(fileOf(annId), "{\"charId\":\"" + annId + "\",\"coins\":99999999,\"look\":{");   /* cut off mid-write */
  ann = await hello(port, { char: { id: annId, token: annKey } });
  ok(ann.welcome && ann.welcome.char.look.hairStyle === "mohawk" && ann.welcome.char.coins === 1500 && ann.welcome.char.gems === 10, "a damaged character file loads from its .bak instead", ann.reply);
  ok(fs.readdirSync(chars).some((f) => f.startsWith(annId + ".json.corrupt-")), "the damaged file is kept aside, not deleted", fs.readdirSync(chars));
  ok(onDisk(annId).look.hairStyle === "mohawk", "the main file is whole again");
  await bye(ann);
  fs.writeFileSync(fileOf(annId), "not json at all");
  fs.writeFileSync(fileOf(annId) + ".bak", "also broken {");
  const broken = await hello(port, { char: { id: annId, token: annKey } });
  ok(broken.reply && broken.reply.t === "error" && broken.reply.code === "char_corrupt" && broken.welcome === null, "main and .bak both damaged: refused (char_corrupt), nobody joins", broken.reply);
  broken.ws.terminate();
  ok(fs.existsSync(fileOf(annId) + ".bak") && fs.readdirSync(chars).filter((f) => f.startsWith(annId + ".json.corrupt-")).length === 2, "nothing was deleted: both damaged files are still there for the host", fs.readdirSync(chars));
  h = await getHealth(port);
  ok(h.body.version === "0.3.0" && srv.exit === null, "server reports 0.3.0 and is still running after all of that", h.body);
  await stop(srv);

  console.log("== characters: limits and switches ==");
  const s2 = await startServer({ CHAR_UPDATE_MAX: "3", CHAR_UPDATE_WINDOW_MS: "1500", MAX_CHARACTERS: "2" });
  const u = await hello(s2.port, { create: { name: "Quick" } });
  const answers = [];
  for (let i = 1; i <= 5; i++) u.send({ t: "char_update", rid: i, look: { hairStyle: L.HAIRSTYLES[i] } });
  for (let i = 1; i <= 5; i++) answers.push(await u.next((m) => (m.t === "ok" || m.t === "no") && m.rid === i));
  ok(answers.slice(0, 3).every((a) => a && a.t === "ok") && answers.slice(3).every((a) => a && a.t === "no" && a.code === "rate"), "5 look changes at once (limit 3): 3 ok, 2 refused with rate", answers);
  ok(u.ws.readyState === 1, "going over the look-change limit does not disconnect");
  await sleep(1600);
  r = await ask(u, { t: "char_update", rid: 9, look: { hairStyle: "classic" } });
  ok(r && r.t === "ok", "after the window passes look changes work again", r);
  const u2 = await hello(s2.port, { create: { name: "Two" } });
  const u3 = await hello(s2.port, { create: { name: "Three" } });
  ok(u2.welcome && u3.reply && u3.reply.t === "error" && u3.reply.code === "char_limit" && u3.welcome === null, "with MAX_CHARACTERS=2 the third create is refused (char_limit)", u3.reply);
  u3.ws.terminate();
  await stop(s2);

  const s3 = await startServer({ REQUIRE_CHARACTER: "1" });
  const g = await hello(s3.port, { name: "Guest" });
  ok(g.reply && g.reply.t === "error" && g.reply.code === "char_required" && g.welcome === null, "with REQUIRE_CHARACTER=1 a guest hello is refused (char_required)", g.reply);
  g.ws.terminate();
  const rc2 = await hello(s3.port, { create: { name: "Real" } });
  ok(rc2.welcome && rc2.welcome.char, "and creating a character still works there", rc2.reply);
  await stop(s3);

  console.log("== gem ledger (the one function that changes gems) ==");
  const { createStore } = require(path.join(ROOT, "store.js"));
  const dir = tmpDataDir();
  const st = createStore(dir, () => {});
  const made = st.create("Gem", L.defaultLook());
  const lf = path.join(dir, "ledger", "gems.jsonl");
  const first = fs.readFileSync(lf, "utf8");
  r = st.gemChange(made.rec, 5, "test");
  let text = fs.readFileSync(lf, "utf8");
  let last = JSON.parse(text.trim().split("\n").pop());
  ok(r.ok && r.balance === 15 && made.rec.gems === 15 && JSON.parse(fs.readFileSync(path.join(dir, "chars", made.rec.charId + ".json"), "utf8")).gems === 15,
    "gemChange(+5): balance 15 in memory and on disk", r);
  ok(text.startsWith(first) && text.trim().split("\n").length === 2 && last.amount === 5 && last.reason === "test" && last.balance === 15 && last.char === made.rec.charId && typeof last.ts === "number",
    "it appended one ledger line and left the earlier line byte-for-byte as it was", last);
  r = st.gemChange(made.rec, -3, "test");
  ok(r.ok && r.balance === 12 && fs.readFileSync(lf, "utf8").trim().split("\n").length === 3, "gemChange(-3): balance 12, a third line", r);
  const before = fs.readFileSync(lf, "utf8");
  const refusals = [st.gemChange(made.rec, -100, "test"), st.gemChange(made.rec, 0, "test"), st.gemChange(made.rec, 1.5, "test"), st.gemChange(made.rec, "5", "test"), st.gemChange(made.rec, 5, ""), st.gemChange(made.rec, 5, "Has Spaces")];
  ok(refusals[0].error === "no_gems" && refusals[1].error === "bad_amount" && refusals[2].error === "bad_amount" && refusals[3].error === "bad_amount" && refusals[4].error === "bad_reason" && refusals[5].error === "bad_reason",
    "going below zero, zero, a fraction, a string amount and a bad reason are all refused", refusals);
  ok(fs.readFileSync(lf, "utf8") === before && made.rec.gems === 12, "the refused changes wrote nothing and moved no gems");
  /* guard on the source: in this step no client message may lead to gems */
  const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8"), storeSrc = fs.readFileSync(path.join(ROOT, "store.js"), "utf8");
  const gemWrites = (s) => (s.match(/\.gems\s*(=(?!=)|\+=|-=|\+\+|--)/g) || []).length;
  ok(!/gemChange/.test(serverSrc) && gemWrites(serverSrc) === 0, "server.js (the part clients talk to) never calls gemChange and never assigns gems", gemWrites(serverSrc));
  ok(gemWrites(storeSrc) === 1 && (storeSrc.match(/gemChange\(/g) || []).length === 2, "store.js assigns gems in exactly one place, and calls it once (the starting gems)", gemWrites(storeSrc));
}

module.exports = { charTests };

if (require.main === module) {
  charTests().then(() => {
    const c = T.counts();
    console.log("\n" + c.passed + " passed, " + c.failed + " failed (characters only)");
    process.exit(c.failed ? 1 : 0);
  }).catch((e) => { console.error("TEST RUN CRASHED:", e); process.exit(1); });
}
