#!/usr/bin/env bash
# Planted-bug run: break one thing at a time in a throwaway COPY of the
# server and confirm the test run goes red. The real files are never edited.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
before="$(sha256sum "$ROOT/server.js" "$ROOT/protocol.js" "$ROOT/looks.js" "$ROOT/store.js" | sha256sum)"
red=0; total=0
plant() {
  local label="$1" file="$2" from="$3" to="$4"
  local tmp; tmp="$(mktemp -d)"
  cp -r "$ROOT/server.js" "$ROOT/protocol.js" "$ROOT/looks.js" "$ROOT/store.js" "$ROOT/package.json" "$ROOT/test" "$tmp/"
  ln -s "$ROOT/node_modules" "$tmp/node_modules"
  python3 - "$tmp/$file" "$from" "$to" <<'PY'
import sys
p, a, b = sys.argv[1:4]
s = open(p).read()
if s.count(a) != 1:
    print("PLANT FAILED: pattern count", s.count(a)); sys.exit(3)
open(p, "w").write(s.replace(a, b))
PY
  if [ $? -ne 0 ]; then echo "  could not plant: $label"; rm -rf "$tmp"; total=$((total+1)); return; fi
  local out; out="$(cd "$tmp" && node "${RUNNER:-test/run.js}" 2>&1)"; local code=$?
  total=$((total+1))
  if [ $code -ne 0 ]; then red=$((red+1)); echo "  CAUGHT  $label"; echo "$out" | grep -m2 "FAIL\|CRASH" | sed 's/^/          /'
  else echo "  MISSED  $label"; fi
  rm -rf "$tmp"
}
plant "heartbeat never cuts a silent player" server.js 'if (!ws.bz.alive) {' 'if (false) {'
plant "players get their own position echoed back" server.js 'moved.filter((s) => s.id !== p.id)' 'moved.slice()'
plant "positions are not clamped" protocol.js 'function clamp01(n) { return n < 0 ? 0 : n > 1 ? 1 : n; }' 'function clamp01(n) { return n; }'
plant "leave is never announced" server.js 'broadcast({ t: "leave", id: p.id, reason: reason });' ''
plant "join is never announced" server.js 'broadcast({ t: "join", player: P.publicPlayer(player) }, player.id);' ''
plant "town never fills up" server.js 'if (players.size >= cfg.maxPlayers) {' 'if (false) {'
plant "flood guard off" server.js 'if (ws.bz.windowCount > cfg.maxMsgsPerSec) {' 'if (false) {'
# chat (0.2.0)
plant "chat goes to every place" server.js 'if (q.place === p.place && q.ws.readyState === 1) q.ws.send(text);' 'if (q.ws.readyState === 1) q.ws.send(text);'
plant "chat trusts the name the client typed" server.js 'name: p.name, place: p.place, text: c.text, ts: now });' 'name: m.name || p.name, place: p.place, text: c.text, ts: now });'
plant "chat trusts the place the client typed" server.js 'if (q.place === p.place && q.ws.readyState === 1) q.ws.send(text);' 'if (q.place === (m.place || p.place) && q.ws.readyState === 1) q.ws.send(text);'
plant "chat length is not checked" protocol.js 'if (len > CHAT_MAX_LEN) return { error: "chat_too_long" };' ''
plant "chat flood limit off" server.js 'if (p.chatTimes.length >= cfg.chatMax) return send(p.ws, { t: "error", code: "chat_rate" });' ''
plant "chat flood limit never recovers" server.js 'while (p.chatTimes.length && now - p.chatTimes[0] >= cfg.chatWindowMs) p.chatTimes.shift();' ''
plant "sender gets no echo" server.js 'if (q.place === p.place && q.ws.readyState === 1) q.ws.send(text);' 'if (q !== p && q.place === p.place && q.ws.readyState === 1) q.ws.send(text);'
plant "control characters are kept" protocol.js '.replace(/[\u0000-\u001f\u007f-\u009f]/g, "")' ''
plant "empty chat is delivered" protocol.js 'if (len === 0) return { error: "chat_empty" };' ''
plant "refused chat counts toward the kick" server.js 'if (c.error) return send(p.ws, { t: "error", code: c.error });' 'if (c.error) return strike(p.ws, c.error);'
plant "chat allowed before hello" server.js 'if (m.t === "ping") return send(' 'if (m.t === "chat") return onChat({ id: "x", name: "x", place: "cafe", chatTimes: [], ws: ws }, m); if (m.t === "ping") return send('
# characters (0.3.0): these only need the character checks, so they run test/char.js
RUNNER=test/char.js
plant "any key opens a character" store.js 'if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: "char_bad_token" };' ''
plant "the key itself is written to the file" store.js 'rec.tokenHash = hashToken(token);' 'rec.tokenHash = hashToken(token); rec.token = token;'
plant "the key hash is sent to the client" store.js 'if (k !== "tokenHash") out[k] = rec[k];' 'out[k] = rec[k];'
plant "the key is sent again on every load" server.js 'if (newToken) welcome.token = newToken;' 'welcome.token = newToken || "0".repeat(64);'
plant "character ids are not checked (path escape)" store.js 'if (typeof id !== "string" || !CHAR_ID_RE.test(id)) return { error: "char_not_found" };' 'if (typeof id !== "string") return { error: "char_not_found" };'
plant "same character can log in twice" server.js 'if (inUse.has(got.rec.charId)) return send(ws, { t: "error", code: "char_in_use" });' ''
plant "character stays locked after leaving" server.js 'if (p.char && inUse.get(p.char.charId) === p.id) inUse.delete(p.char.charId);' ''
plant "wrong keys never get the connection closed" server.js 'if (got.error === "char_not_found" || got.error === "char_bad_token") return strike(ws, got.error);' ''
plant "create trusts admin from the client" server.js 'const chk = L.checkLook(L.defaultLook(), c.look, [], false);' 'const chk = L.checkLook(L.defaultLook(), c.look, [], c.admin === true);'
plant "create trusts coins from the client" server.js 'player.char = made.rec; newToken = made.token;' 'player.char = made.rec; newToken = made.token; if (c.coins) { made.rec.coins = c.coins; store.save(made.rec); }'
plant "load trusts admin from the client" server.js 'if (player.char.admin === true) player.admin = true;' 'if (player.char.admin === true || (m.char && m.char.admin)) { player.admin = true; player.char.admin = true; }'
plant "char_update trusts admin from the client" server.js 'const chk = L.checkLook(rec.look, m.look, rec.owned, rec.admin === true);' 'const chk = L.checkLook(rec.look, m.look, rec.owned, rec.admin === true || m.admin === true);'
plant "char_update lets the client set coins" server.js 'rec.look = chk.look; rec.ash.pet.collar = collar; rec.activeCar = activeCar;' 'rec.look = chk.look; rec.ash.pet.collar = collar; rec.activeCar = activeCar; if (typeof m.coins === "number") rec.coins = m.coins;'
plant "reserved look is not checked at all" looks.js 'if (isReservedLook(look) && admin !== true) return { error: "reserved_look" };' ''
plant "reserved look blocks admin too" looks.js 'if (isReservedLook(look) && admin !== true) return { error: "reserved_look" };' 'if (isReservedLook(look)) return { error: "reserved_look" };'
plant "teal hair alone is refused (pair rule became either)" looks.js 'return !!look && look.hair === RESERVED_HAIR && look.outfit === RESERVED_OUTFIT;' 'return !!look && (look.hair === RESERVED_HAIR || look.outfit === RESERVED_OUTFIT);'
plant "reserved look only checks the sweater" looks.js 'return !!look && look.hair === RESERVED_HAIR && look.outfit === RESERVED_OUTFIT;' 'return !!look && look.outfit === RESERVED_OUTFIT;'
plant "guests may wear the reserved pair" server.js 'if (L.isReservedLook(player.look)) return send(ws, { t: "no", rid: rid, code: "reserved_look" });' ''
plant "colours are not checked against the game" looks.js 'if (!ALL_HAIRS.includes(look.hair)) return { error: "char_bad_look" };' ''
plant "locked outfits need no ownership" looks.js 'if (ALL_OUTFITS[look.outfit] && !has(ALL_OUTFITS[look.outfit])) return { error: "not_owned" };' ''
plant "accessories need no ownership" looks.js 'if (!has(look.accessory)) return { error: "not_owned" };' ''
plant "unknown look keys are accepted" looks.js 'for (const k of Object.keys(patch)) if (!LOOK_KEYS.includes(k)) return { error: "char_bad_look" };' ''
plant "look change is not saved to disk" server.js 'try { store.save(rec); }' 'try { }'
plant "look change is not told to others" server.js 'if (lookChanged) broadcast({ t: "look", id: p.id, look: rec.look }, p.id);' ''
plant "look change is echoed to the changer" server.js 'if (lookChanged) broadcast({ t: "look", id: p.id, look: rec.look }, p.id);' 'if (lookChanged) broadcast({ t: "look", id: p.id, look: rec.look });'
plant "later joiners see the old look" server.js 'p.look = Object.assign({}, rec.look);' ''
plant "look-change limit off" server.js 'if (p.updateTimes.length >= cfg.charUpdateMax) return no("rate");' ''
plant "no .bak is kept" store.js 'if (!skipBak && fs.existsSync(file)) fs.copyFileSync(file, file + ".bak");' ''
plant "damaged file is not recovered from .bak" store.js 'if (main.rec) return { rec: main.rec };' 'if (main.rec) return { rec: main.rec }; if (main.bad) return { error: "char_corrupt" };'
plant "damaged file is deleted instead of kept" store.js 'try { fs.renameSync(file, aside); } catch (e) { /* leave it where it is */ }' 'try { fs.unlinkSync(file); } catch (e) { /* leave it where it is */ }'
plant "leftover .tmp is not cleared" store.js 'if (f.endsWith(".tmp")) { fs.unlinkSync(path.join(charsDir, f)); log("removed leftover " + f); }' ''
plant "starting gems skip the ledger" store.js 'gemChange(rec, START_GEMS, "start");' 'rec.gems = START_GEMS; save(rec);'
plant "gem changes write no ledger line" store.js 'try { fs.writeSync(fd, line); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }' 'try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }'
plant "ledger is overwritten, not appended" store.js 'const fd = fs.openSync(ledgerFile, "a", 0o600);' 'const fd = fs.openSync(ledgerFile, "w", 0o600);'
plant "gems can go below zero" store.js 'if (!Number.isInteger(balance) || balance < 0) return { error: "no_gems" };' ''
plant "a client message can add gems" server.js 'if (m.t === "char_update") return onCharUpdate(p, m);' 'if (m.t === "gems" && p.char) { store.gemChange(p.char, m.amount, "client"); return; } if (m.t === "char_update") return onCharUpdate(p, m);'
plant "character limit off" store.js 'if (count() >= maxChars) return { error: "char_limit" };' ''
plant "REQUIRE_CHARACTER is ignored" server.js 'if (cfg.requireCharacter) return send(ws, { t: "error", code: "char_required" });' ''
plant "no daily backup" store.js 'if (count() === 0) return false;   /* nothing to copy yet */' 'return false;'
unset RUNNER
after="$(sha256sum "$ROOT/server.js" "$ROOT/protocol.js" "$ROOT/looks.js" "$ROOT/store.js" | sha256sum)"
echo "$red of $total planted bugs caught"
[ "$before" = "$after" ] && echo "real files untouched: yes" || echo "real files untouched: NO"
[ "$red" -eq "$total" ] && [ "$before" = "$after" ]
