# BugzVille town protocol v1.2 (provisional)

v1.1 is v1 plus **chat** (server 0.2.0). v1.2 is v1.1 plus **characters
the server keeps** (server 0.3.0): create one, load it with its secret
key, change what it wears. Nothing earlier changed: `hello` still says
`"v":1`, a hello with no character joins as a guest exactly as before,
and a client that never sends `chat` or `char_update` works as before.
A client that ignores message types it does not know is unaffected by
`chat`; it will also be sent `look` when a character near or far changes
clothes, and can ignore it. See **Characters** below.

Status: **provisional**. Built from reading the game at bugzville main
`ea185a7` (v2.14.0). The game side has agreed to follow this file. Every
shape decision lives in `protocol.js`, so a change lands in one file.

Transport: one WebSocket per player, JSON text messages, one object per
message, always with a `t` (type) field. Max message size 4096 bytes.

## What a player looks like

| field    | type            | meaning |
|----------|-----------------|---------|
| `id`     | string          | given by the server at join, 8 hex chars |
| `name`   | string, 1 to 16 | name tag. Control characters and `<` `>` are stripped. Empty becomes `Bug` |
| `look`   | object          | how to draw the avatar. Up to 8 keys, each a string of 32 chars or less (or null). The server never reads it, it only passes it on. Suggested keys match the save: `skin`, `hair`, `shirt`, `hairStyle`, `outfit`, `accessory` |
| `place`  | string          | which screen the player is on (`downtown`, `park`, ...). Any id matching `[a-z0-9_-]{1,24}`. Not a fixed list, because the town is being reworked |
| `x`, `y` | number, 0 to 1  | same units the game already uses for `player.x` / `player.y` (fraction of the stage). Out-of-range is clamped, rounded to 4 places |
| `face`   | string          | `down`, `up`, `left`, `right` (the game's `a.face`) |
| `action` | string or null  | `sit`, `wave`, `dance`, `sleep`, or null (the game's `player.action`) |

## Client to server

```json
{"t":"hello","v":1,"name":"Bugz","look":{"shirt":"#ff9ec4"},"place":"downtown","x":0.5,"y":0.78,"face":"down"}
{"t":"move","x":0.31,"y":0.72,"face":"left","action":null,"place":"park"}
{"t":"chat","text":"hi everyone"}
{"t":"ping","ts":1766500000000}
{"t":"leave"}
{"t":"hello","v":1,"create":{"name":"Bugz","look":{"hair":"#d9a441","outfit":"hoodie"}},"place":"downtown"}
{"t":"hello","v":1,"char":{"id":"c_9f2a61d0","token":"<64 hex, secret>"},"place":"downtown"}
{"t":"char_update","rid":7,"look":{"hairStyle":"bun","outfit":"denim"}}
```

- `hello` must be the first message, within 5 seconds. `v` must be `1`.
  Everything except `v` is optional (defaults: `Bug`, `downtown`, 0.5, 0.78, `down`).
- `move` needs `x` and `y`. `face`, `action`, `place` are optional and keep
  their last value when left out. Send it when something changes; sending
  faster than the server tick (100 ms) gains nothing.
- `chat` carries only `text`. Anything else in the message (`id`, `name`,
  `place`, `ts`, ...) is ignored. See **Chat** below.
- `ping` is optional (for showing latency). The answer echoes `ts`.
- `leave` is the polite exit. Closing the socket works too.

## Server to client

```json
{"t":"welcome","v":1,"id":"58d5abfa","room":"town","you":{...player},"players":[{...player}],"tickMs":100,"heartbeatMs":10000,"maxPlayers":32,"chat":{"maxLen":200,"max":5,"windowMs":5000}}
{"t":"join","player":{...player}}
{"t":"state","players":[{"id":"58d5abfa","place":"park","x":0.31,"y":0.72,"face":"left","action":null}]}
{"t":"chat","id":"58d5abfa","name":"Bugz","place":"cafe","text":"hi everyone","ts":1766500000123}
{"t":"leave","id":"58d5abfa","reason":"left"}
{"t":"pong","ts":1766500000000,"now":1766500000012}
{"t":"error","code":"bad_xy"}
{"t":"bye","reason":"shutdown"}
{"t":"welcome", ...as above..., "char":{...character record...},"token":"<only right after create>"}
{"t":"ok","rid":7,"look":{...whole look...},"collar":"red","activeCar":null}
{"t":"no","rid":7,"code":"reserved_look"}
{"t":"look","id":"58d5abfa","look":{...whole look...}}
```

- `welcome`: your id, yourself as the server stored you, and everyone
  already in town. `chat` holds the chat limits this server runs with, so
  the client can cap its input box instead of guessing.
- `join`: somebody new arrived.
- `state`: sent every tick, only for players who moved since the last tick,
  and never containing yourself. Many moves inside one tick arrive as one
  entry with the latest values.
- `leave` reasons: `left` (said goodbye), `dropped` (connection died),
  `timeout` (stopped answering the heartbeat), `kicked` (flood, oversize or
  too many bad messages).
- `error` codes: `bad_json`, `bad_message`, `unknown_type`, `hello_first`,
  `already_joined`, `bad_version`, `room_full`, `bad_xy`, `bad_face`,
  `bad_action`, `bad_place`, and for chat `chat_bad_text`, `chat_empty`,
  `chat_too_long`, `chat_rate`, and the `char_*` codes under **Characters**.
  A refused message changes nothing.

## Chat (added in v1.1)

**Who sent it.** The server fills in `id`, `name` and `place` from its own
record of the sender, and `ts` from its own clock (milliseconds). The
client cannot set any of them. `name` is the cleaned name from `hello`.

**Who hears it.** Only the players whose `place` equals the sender's
`place` at the moment the line arrives, and that includes the sender. The
echo back to the sender is the confirmation: show a line when the echo
arrives, not when the player presses Enter, and what is on screen is
exactly what everyone else got. A player who walks into a place hears
lines from then on; there is no history. A `move` that changes `place`
takes effect at once, so a `chat` sent right after it goes to the new
place.

**Text rules.**

- `text` must be a string. Anything else: `chat_bad_text`.
- Tabs and line breaks become a space, every other control character is
  removed, then the ends are trimmed.
- What is left must be 1 to 200 characters. Characters are counted as
  code points, so one emoji counts as 1 (a joined emoji such as a family
  counts each part). Nothing left: `chat_empty`. More than 200:
  `chat_too_long`. Lines are refused, never cut short.
- Emoji and every other printable character pass through as they are.
  **`<`, `>` and `&` are not stripped or escaped.** The server never reads
  chat as markup. The client must draw `text` as plain text (canvas
  `fillText`, or `textContent` in a page) and never put it into `innerHTML`.

**Flood limit.** 5 lines per 5 seconds for each player (a sliding window;
only delivered lines count). A line over the limit gets
`{"t":"error","code":"chat_rate"}` and is dropped.

**Refused chat never disconnects.** The four `chat_*` errors do not count
toward the 5-bad-messages kick (4007), so typing too much or too fast
cannot throw a player out. The overall 40-messages-a-second guard (4008)
still applies to chat like every other message.

**Not in this step:** whispers or private messages, any moderation or word
filter, mute or block, chat history or saving anything to disk, and the
wallet, premium and inventory economy. Those are separate pieces of work.

## Characters (added in v1.2)

A **guest** is a `hello` with neither `create` nor `char`: it works as in
v1.1, walks and chats, and has no wallet. A **character** lives on the
server. The game keeps only its id and its secret key.

### The record

Sent whole in `welcome.char`. Field names copy the single-player save so
they map 1:1. **The client can read all of it and can change only what is
worn** (`look`, the pet's `collar`, `activeCar`).

```json
{"charId":"c_9f2a61d0","name":"Bugz","createdAt":1767000000000,"admin":false,
 "look":{"skin":"#f6d3b3","hair":"#2b1b13","shirt":"#ff5c8a","hairStyle":"classic","accessory":null,"outfit":"tee"},
 "coins":1500,"gems":10,"tickets":0,"xp":0,"energy":100,
 "owned":[],"cars":[],"activeCar":null,"catchBag":{},
 "ash":{"owned":false,"bond":0,"pet":{"treats":0,"ball":false,"collars":["red"],"collar":"red"}},
 "placed":{},"build":{},"walls":{},"floors":{},
 "daily":{"day":0,"bonus":false,"quests":{}},"cooldowns":{}}
```

- A new character starts with 1500 coins and 10 gems, owns nothing and
  has no pet. `gems` is a working name for the premium currency.
- In this version nothing spends or earns: `buy`, earning and placing are
  later steps. Those fields are here so the client can already show them.
- `admin` is `true` only when the host wrote it into that character's
  file. No message can set it.

### Create

`hello` with `create:{name, look}`. `name` is cleaned like a guest name.
`look` may hold any of the six look keys; missing ones get the game's
defaults. Anything else inside `create` (`coins`, `gems`, `admin`,
`owned`, ...) is ignored.

The answer is the normal `welcome` plus `char` (the record) and `token`:
a 64-hex **secret key, sent this one time only**. Store `char.charId` and
`token`; they are the only way back to the character. The server keeps
just a hash of the key and cannot show it again.

### Load

`hello` with `char:{id, token}`. The answer is `welcome` plus `char`, with
no `token`. One character can be in town once: a second login while it is
in gets `char_in_use`.

### Hello refusals for characters

Sent as `{"t":"error","code":...}`. Nobody joins, nothing is written, and
the connection stays open so the client may send another `hello` (within
the 5 second hello limit).

| code | meaning |
|------|---------|
| `char_bad_request` | `create` or `char` is not an object, or both were sent |
| `char_bad_look` | a look value is not one the game has, a locked outfit or any accessory at create, or an unknown key in `look` |
| `char_not_found` | no such character id |
| `char_bad_token` | wrong, missing or malformed key |
| `char_in_use` | that character is already in town |
| `char_corrupt` | the file and its backup are both damaged; the host must look |
| `char_limit` | the server already holds its maximum number of characters |
| `char_required` | this server has guests switched off (`REQUIRE_CHARACTER=1`) |
| `char_save_failed` | the server could not write the new file |

`char_not_found` and `char_bad_token` count toward the 5-bad-messages kick
(4007), so keys cannot be guessed at speed. The others do not.

The reserved look (below) is refused with `{"t":"no","rid":null,"code":"reserved_look"}`
on a `hello` too, for a create and for a guest. If the hello carried a
number `rid`, it is echoed.

### Changing the look: `char_update`

```json
C: {"t":"char_update","rid":7,"look":{"hairStyle":"bun","outfit":"denim"},"collar":"red","activeCar":null}
S: {"t":"ok","rid":7,"look":{...whole look...},"collar":"red","activeCar":null}
S: {"t":"no","rid":7,"code":"not_owned"}
others: {"t":"look","id":"58d5abfa","look":{...whole look...}}
```

- `rid` is a number the client picks; the answer echoes it. Required.
- `look` holds only the keys being changed. `collar` and `activeCar` are
  optional. At least one of the three must be present.
- **Only those three are read.** `coins`, `gems`, `tickets`, `xp`, `owned`,
  `admin`, `name` and anything else in the message is ignored.
- The whole message lands or none of it does.
- On `ok`, every other player gets `look` (when the look itself changed)
  and the change is on disk before the `ok` is sent. The sender does not
  get `look`; its `ok` is the confirmation.
- `id` in `look` is the player's town id (the one in `join` and `state`),
  not the character id.

What is checked:

| key | allowed |
|-----|---------|
| `skin` | one of the game's 7 `SKINS` hex values |
| `hair` | one of the game's 8 `HAIRS` hex values, or the teal below |
| `shirt` | one of the game's 8 `SHIRTS` hex values |
| `hairStyle` | `classic` `long` `ponytail` `bun` `mohawk` `bald` |
| `outfit` | `tee` `dress` `hoodie` `suit` `shorts` `denim` `pjs` `swim`, the sweater below; `gown` needs `outfit-gown` in `owned`, `vsuit` needs `outfit-vsuit` |
| `accessory` | `null`, or an `acc-...` item id that is in `owned` |
| `collar` | one of `ash.pet.collars` |
| `activeCar` | `null`, or the `id` of an entry in `cars` |

`no` codes: `bad_rid`, `no_character` (a guest sent it), `nothing_to_change`,
`char_bad_look`, `not_owned`, `reserved_look`, `rate` (more than 10 look
changes in 10 seconds), `save_failed`. A `no` never disconnects and never
counts toward the bad-message kick.

### The reserved look

Teal hair **and** the striped sweater **together** are the owner's admin
character. Only a character with `admin:true` may wear the pair; for
anyone else, on create, on `char_update` and as a guest, it is refused
with `reserved_look`. Teal hair alone is open to everyone, and so is the
sweater alone.

**The two values are stand-ins.** On 2026-12-30 the game has no teal in
`HAIRS` and no striped-sweater outfit, so the server uses hair `#2bb5a8`
and outfit `sweater` until the game adds its own. They are defined once,
in `looks.js` (`RESERVED_HAIR`, `RESERVED_OUTFIT`); when the game's real
values exist, those two lines change and this section with them.

A player whose character is admin has `"admin":true` in its player object
(`welcome.you`, `welcome.players`, `join`). Everyone else has no `admin`
key at all. That is what an owner badge can be drawn from.

### Gems

No message in this version can change gems. Inside the server every gem
change goes through one function that first writes a line to an
append-only ledger (`when, character, amount, reason, balance after`).
The only gem change that exists so far is the 10 a new character starts
with (`reason: "start"`).

### What the host keeps (`DATA_DIR`, default `./data`)

- `chars/<charId>.json` one character, readable text. To make a character
  admin, the host sets `"admin": true` in this file while that character
  is out of town.
- `chars/<charId>.json.bak` the version before the last change. If the
  main file is damaged the server loads the `.bak` and keeps the damaged
  file beside it as `.corrupt-<time>`; it never deletes one.
- `ledger/gems.jsonl` the gem ledger.
- `backup/<date>/` one copy a day, the last 7 days.

**Not in this step:** buying, earning, tickets, placing furniture, pets,
renaming, deleting a character, a limit on characters per person (there
are no accounts yet), passwords or any real login, and anything to do
with real money.

## Heartbeat

The server sends a WebSocket ping frame to every connection each
`heartbeatMs` (default 10 s). A connection that showed no sign of life
since the previous ping (no pong and no message) is removed with reason
`timeout`, so a dead player disappears between 10 and 20 seconds after
going silent. Browsers and Electron answer ping frames by themselves: the
game needs no heartbeat code.

## Close codes

| code | why |
|------|-----|
| 1000 | normal, after `leave` |
| 1001 | server shutting down (after `bye`) |
| 1009 | message bigger than 4096 bytes |
| 4001 | no `hello` in time |
| 4002 | wrong protocol version |
| 4003 | town is full |
| 4007 | 5 bad messages |
| 4008 | more than 40 messages in a second |

## Not in v1.2 on purpose

Emotes beyond `action`, placed furniture and buildings, Ash, friends,
spending or earning coins, and the chat and character extras listed above. See `docs/SERVER-PREP.md` for the order they would come in.
