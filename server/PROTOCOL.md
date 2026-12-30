# BugzVille town protocol v1.1 (provisional)

v1.1 is v1 plus **chat** (server 0.2.0). Nothing in v1 changed: `hello`
still says `"v":1`, and a client that never sends `chat` works as before.
A v1 client that ignores message types it does not know is unaffected,
because `chat` is only ever sent to players in the place of someone who
chatted.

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
  `chat_too_long`, `chat_rate`. A refused message changes nothing.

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

## Not in v1.1 on purpose

Emotes beyond `action`, placed furniture and buildings, Ash, friends,
coins, and the chat extras listed above. See `docs/SERVER-PREP.md` for the order they would come in.
