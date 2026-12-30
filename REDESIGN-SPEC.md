# BugzVille Redesign — Full Spec

**Status:** LOCKED direction (Jacob, 2026-12-30). This spec unblocks Ren (art) and Sydney (engine).
**Base:** `main` @ `9c3f8c3` (v2.18.0 + Ren's server prep merged). The game brain at this commit is the thing being re-skinned — not rewritten.
**Style reference (the law for every painted pixel):**
- Town street concept — `docs/style-reference/concept-town-street.webp` (source: `~/workspace/imagine_media/media-generation-concept-art-mockup-for-an-orig-0-85f313b2-9821-4653-bb93-4d36755ae60d.webp`)
- Room interior with open door concept — `docs/style-reference/concept-room-interior.webp` (source: `~/workspace/imagine_media/media-generation-concept-art-mockup-for-an-orig-0-3d530fe7-2db6-4368-875c-85cb3bd5e8b3.webp`)

If a painted scene doesn't look like it belongs in those two images, it doesn't ship.

---

## 1. The direction (Jacob's locked words)

Feel: **Club Penguin × YoVille** — a 2D cartoon world that fills the screen. Painted scenes, big readable shapes, soft painted shading, characters walking *inside* the picture — not sprites on a diagram.

### OUT — gone, no exceptions
- **Isometric view.** The v2.15.0 iso projection (`isoToScreen`, `drawIsoRoom`, iso Build grid rendering) is retired for the world view. The flat branch becomes the only branch.
- **The top BugzVille header.** No title bar over the world.
- **The current button style.** The chunky text-button look is gone everywhere in the world view.
- **The bottom teleport button row.** No row of place-name buttons. Travel happens by walking (see §4).

### IN — the new world
- **Full-screen 2D scene rendering.** Every place is one painted scene that fills the whole stage, edge to edge.
- **Click-to-walk with depth sorting.** Click the floor, your character walks there; characters and props sort by their floor line (depth = y), so you pass *behind* a counter and *in front of* a chair correctly.
- **Walk-through-door travel.** Doors are places in the scene. Walk into a door, you're in the next place. No teleport buttons, no menus.
- **Slim chat bar only.** The only permanent UI over the world is one slim bar at the bottom: chat input + send + small round icon buttons for the existing panels (shop, wardrobe, quests, map, settings, photo). Everything else opens as an overlay and closes back to the clean scene.

---

## 2. Proof scope — ONE room first: the Café

Nothing else gets built until this room proves the whole idea.

**Ren paints** (per §5 format): Café scene background, foreground strip, furniture pieces (counter, tables, chairs, plants), the player character piece set, Ash's piece set.
**Sydney builds it playable** on the flat branch (per §3): full-screen Café scene, click-to-walk + depth sort live, sit at a café chair, shop sheet opens at the counter, walk out the door back to Downtown, walk back in.

### Proof = done when ALL of these are exercised in the built app
1. Game boots to the main menu as today; Play/Continue enter the world.
2. Entering the Café shows the painted scene filling the screen — no header, no teleport row, only the slim chat bar.
3. Click-to-walk moves the player anywhere on the walkable floor; the player cannot walk through the counter, tables, or walls.
4. Depth: player walks behind the counter line and in front of a chair — sorting is visibly correct both ways. Ash follows and sorts correctly too.
5. Right-click a café chair → Sit works (real sit pose, as in v2.18.0). Right-click the counter → the Café shop sheet opens and a purchase works, coins deducted from the shared wallet.
6. Walk into the Café door → arrive in Downtown at the café storefront. Walk back into the storefront door → arrive in the Café at its door spawn. (Downtown still renders in its current style on the far side of this door until its own painting phase — that is expected and is not a proof failure.)
7. WASD/arrows still walk, in screen directions.
8. Zero console errors through all of the above. Old saves (pre-redesign) load and land in a working game.
9. Ryze verifies 1–8 herself, screenshots the Café (max 2), and Jacob approves the look. **Nothing ships to the launcher (no release, no main merge of the redesign) until Jacob approves the proof room look.**

---

## 3. Engine contract (Sydney's lane)

Build on what Sydney already mapped in `game.js` @ `9c3f8c3` — no new engine, no new dependency, vanilla canvas:

- **Projection:** use the existing flat branch of `posOf()` (`game.js:1837`): `{ x: e.x * W, y: e.y * H, d: e.y }`. All world coordinates stay **0..1 stage fractions** — the same space the server protocol (PROTOCOL.md v1) already uses, so multiplayer prep stays valid. `stagePos()` (`game.js:3545`) is the matching input seam for clicks.
- **Branch:** work on `redesign/flat-engine`. Main stays on v2.18.0 until Jacob approves the proof look.
- **Travel:** doors call the existing `goTo(place)` (`game.js:3974`) so every hook that hangs off it keeps working — first-visit +8 XP, Bank/Poppy-visitor/Ash-gift hooks (as they exist post-v2.14), saving, sounds. A door is a walk-in trigger zone from the scene manifest (§5), not a new travel system.
- **Depth sorting:** `draw()` already depth-sorts drawables — feed it the scene's pieces with their floor-line y and it does the rest. Characters, Ash, and pieces all go through the same sort.
- **Walking:** click sets a target; reuse the existing movement/A* machinery, constrained to the scene's walkable polygon and blocked zones (§5). Flat movement is screen-axis: W = up-screen, D = right-screen (the v2.8.1 held-key velocity model, un-rotated).
- **Scene loading:** a place with a `scene.json` renders painted; a place without one keeps its current rendering. This is what lets the Café prove alone while the other 13 places wait. The iso code path is removed only when the last place converts — no dead iso code left behind at the end (zero dead code rule).
- **The brain is untouchable:** quests, XP/levels, coins + shared wallet, shop sheets and stock, wardrobe/closet, Ash (bond/feed/fetch/gifts/collar), jobs, fishing, day/night + weather, photo mode, Build Mode's saved layouts (`S.build`), and every save key — **`yoville-save-v1`, `yoworld-save`, `yoworld-wallet`, `yoworld-theme`** — keep their exact logic and formats. New data (scene ids, door spawns) goes in new fields only.
- **`main.js` / `preload.js` are not redesign files.** The electron-updater wiring in `main.js` (packaged-only check, background download, restart banner) stays byte-intact. If the engine work ever thinks it needs `main.js`, stop and ask Ryze.
- **My Rooms (`home.html` / `script.js`)** converts in the phase after town proof — same painted format, its own spec addendum when we get there. The proof does not touch it.

---

## 4. Travel & UI rules

- **Doors, not buttons.** Every place connection that exists today (storefronts off Downtown, houses off Neighborhood, outdoor chain Neighborhood ⇄ Downtown ⇄ Park ⇄ Beach, Garage) becomes a walk-through door or a walk-off edge in its painted scene. The parked NAV-REWORK-SPEC's edge-exit intent folds into this: outdoor places connect by walking off the scene edge in the direction of the next place; interiors exit through their door.
- **The map** survives as an overlay (slim-bar icon), showing where you are — it never teleports you. (The illustrated-map concept from the nav rework may be re-picked by Jacob later; not part of the proof.)
- **Slim chat bar:** one bar, bottom of screen, ~48px tall: chat input, send, and round icon buttons (shop, wardrobe, quests, map, photo, settings). No text buttons, no second row, nothing at the top of the screen. Panels open as centered overlays over the scene and close back to it.
- **Right-click menus stay** — they're how the world is used (sit, knock, read, splash, feed Ash). Their actions and wording don't change in the redesign.

---

## 5. Art format (Ren's lane) — concrete, no guessing

Reference frame for everything: **1920×1080**. The engine scales the scene to fill the stage; all coordinates in manifests are 0..1 fractions of that frame, so art and engine never argue about pixels.

### Per place: `assets/scenes/<place-id>/`
Place ids are the game's own (`cafe`, `downtown`, … — same ids as `PLACES` and the server protocol).

| File | What it is |
|---|---|
| `bg.png` | The full painted scene, 1920×1080, opaque. Everything that is always behind the player: walls, floor, sky, painted-in back props (shelves on a wall, windows, the counter's back half). Paint the floor area empty of movable furniture — furniture is pieces. |
| `fg.png` | 1920×1080, transparent except a foreground strip: anything that must always draw *over* the player (counter front lip, a table edge at the very front of the scene). Optional — omit where a scene doesn't need it. |
| `pieces/<name>.png` | One movable/sortable prop per file, transparent PNG, painted at reference scale (see below). |
| `scene.json` | The manifest (below). Art doesn't move without it. |

### Pieces (furniture & props)
- One PNG per piece, tight-cropped, transparent. **Anchor = bottom-center of the image = the point that stands on the floor.** The engine places the anchor at the piece's manifest position and depth-sorts by that floor line.
- Reference scale: **the player character stands ~270px tall** in the 1080 frame. Paint furniture to match the concepts against that body: chair seat ~120px, café table ~140px across, counter ~200px tall at its front. When in doubt, hold the piece next to the concept character sizes — the concepts are the ruler.
- A piece that exists in several places (chair, table, plant) is painted **once** in `assets/scenes/pieces-shared/` and referenced by every scene that uses it. Per-place folders hold only place-specific pieces.
- Every placed piece gets a manifest entry with a **footprint** (its blocked floor zone) so the player can't walk through it, and a **sit/interact spot** where the game already has one (café chairs are sittable — the spot is where the sitter lands).

### Characters
- Player: one sprite sheet PNG, `assets/scenes/characters/player-sheet.png`. Frame size **240×300** (anchor bottom-center). Grid: **4 rows = facing** (down, left, right, up), **4 columns = [stand, step-a, stand, step-b]**. Painted in the concept style — this replaces the LPC look *in painted scenes*. Wardrobe/closet layering is a later phase; the proof room needs the base character + the player's current hair/accessory basics as they map cleanly, and anything that doesn't map is listed in Ren's report, not silently dropped.
- Ash: `assets/scenes/characters/ash-sheet.png`, frame **200×160**, same 4-row × 4-column layout, collar color applied by the engine as today (`COLLAR_COLORS`).
- Facing names stay the protocol's: `down / up / left / right`. Actions stay `sit / wave / dance / sleep` — sit needs a seated frame: add **row 5** to the player sheet (one seated frame per facing, columns ignored). 

### `scene.json` manifest (Sydney consumes exactly this)
```json
{
  "place": "cafe",
  "bg": "bg.png",
  "fg": "fg.png",
  "walk": [[0.06, 0.42], [0.94, 0.42], [0.97, 0.97], [0.03, 0.97]],
  "spawn": { "x": 0.50, "y": 0.88, "face": "up" },
  "doors": [
    { "id": "cafe-door", "zone": [0.44, 0.36, 0.12, 0.10], "target": "downtown",
      "spawn": { "x": 0.39, "y": 0.62, "face": "down" }, "label": "To Downtown" }
  ],
  "pieces": [
    { "file": "pieces/counter.png", "x": 0.50, "y": 0.46,
      "footprint": [0.30, 0.40, 0.40, 0.09], "interact": "shop" },
    { "file": "../pieces-shared/cafe-table.png", "x": 0.28, "y": 0.68,
      "footprint": [0.22, 0.64, 0.12, 0.07] },
    { "file": "../pieces-shared/cafe-chair.png", "x": 0.28, "y": 0.76,
      "footprint": [0.24, 0.73, 0.08, 0.05], "sit": { "x": 0.28, "y": 0.74, "face": "up" } }
  ]
}
```
- `walk`: polygon of walkable floor, 0..1 points, in order. Clicks outside it clamp to the nearest walkable point.
- `doors[].zone`: `[x, y, w, h]` 0..1 — stepping in fires `goTo(target)` and lands at the target's named spawn (the target scene's own `spawn`, or the door-specific `spawn` above when a place has several doors).
- `pieces[].footprint`: `[x, y, w, h]` blocked zone. `interact`: names the existing game action the piece carries (`shop`, or a right-click action id). `sit`: where a sitter lands.
- Ren owns the numbers in the Café manifest (he knows where he painted the floor and doors); Sydney wires the loader to this schema and reports any field she can't consume **before** painting starts on room two.

### Café deliverable checklist (Ren)
- [ ] `assets/scenes/cafe/bg.png` + `fg.png` (counter front)
- [ ] Café pieces: counter, + shared café table, café chair, plant
- [ ] `player-sheet.png` (5 rows incl. seated) + `ash-sheet.png`
- [ ] `assets/scenes/cafe/scene.json` with walk polygon, door to Downtown, footprints, sit spots
- [ ] Style check against both concepts, stated in his report

---

## 6. Build order after the proof

1. **Proof:** Café (this spec, §2). Jacob approves the look.
2. **Town rollout:** Downtown next (it's the hub and the Café door's far side), then Neighborhood, Park, Beach, then the remaining interiors (Market, Arcade, Club, Bank, Pet Shop, Mia's, Leo's, Garage) — Ren paints per-place, Sydney wires each manifest; each place is checked as it lands.
3. **My Rooms** conversion (own addendum; same format).
4. **Build Mode** gets a painted-scene home lot treatment last — its saved layouts (`S.build`) must keep loading.
5. **Polish + zero-bug pass** across the whole game, then — and only then — a public release. **Nothing ships to the launcher until Jacob approves the proof room look**, and no release goes out on anything less than the full pass below.

## 7. The bar (non-negotiable)

- **Works as intended AND as described:** every behavior named in this spec gets exercised in the built app before any push — walk, depth both ways, sit, buy, door both directions, old-save load. A green build is not proof.
- **Polish + zero-bug pass before any public release:** no known console errors, no dead code (the retired iso path comes out when its last place converts), no placeholder art in a shipped scene.
- Proof screenshots: max 2 per build, per Jacob's standing rule.
- Pull before push, every repo. Save keys never change. Report results, tight.
