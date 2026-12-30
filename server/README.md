# bugzville-server

One shared town room for BugzVille over WebSocket: join, leave, position
broadcast, place-scoped chat, heartbeat, and (0.3.0) characters the server
keeps: create, load with a secret key, change the look. Not deployed
anywhere. Only proven on one machine so far.

```
npm ci
npm start          # listens on port 8787
npm test           # real server + real WebSocket clients
DEBUG_PAGE=1 npm start   # then open http://localhost:8787/debug?char=1
```

Characters and the gem ledger are written to `./data` (set `DATA_DIR` to
move it). That folder is the players' characters: keep it, back it up.
To make a character admin, set `"admin": true` in its file under
`data/chars/` while that character is out of town.

- `../docs/SERVER-PREP.md` the plan, what is proven and what is not
- `PROTOCOL.md` the messages
- `NAS-RUN-NOTES.md` how it would run on a NAS
- `server.js`, `protocol.js` the server
- `store.js` character files, backups and the gem ledger
- `looks.js` what a character may wear, and the reserved look
- `test/` the checks, `tools/` a dev-only test page
