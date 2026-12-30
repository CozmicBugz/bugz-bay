"use strict";
/* What a multiplayer character may wear (added in v1.2).
   The server checks every look value against these lists, so a client can
   only ever wear something the game really has.

   The lists are copied from game.js on branch redesign/flat-engine
   (blob 9d368ce1, read 2026-12-30): SKINS, HAIRS, SHIRTS, HAIRSTYLES,
   OUTFITS and the "acc-" items. Ids and hex values are the game's own;
   nothing here renames one. When the game adds a colour or an outfit, add
   it here too (step 3 of the plan generates this from game.js instead). */

const SKINS = ["#f6d3b3", "#eec2a0", "#d9a172", "#b87b4c", "#8d5a33", "#f2dcc9", "#c98f63"];
const HAIRS = ["#2b1b13", "#5b3a1e", "#a0602a", "#d9a441", "#e8d6b0", "#b5452b", "#7a4bd6", "#ff6fa5"];
const SHIRTS = ["#ff5c8a", "#8a5cff", "#3ecfa0", "#ffc247", "#6fb8ff", "#1b1430", "#ff8a4c", "#f4f0ff"];
const HAIRSTYLES = ["classic", "long", "ponytail", "bun", "mohawk", "bald"];
/* outfit id -> the shop item that unlocks it (null = free for everyone) */
const OUTFITS = {
  tee: null, dress: null, hoodie: null, suit: null, shorts: null, denim: null, pjs: null, swim: null,
  gown: "outfit-gown", vsuit: "outfit-vsuit",
};
/* an accessory is worn by its item id and must be in the character's `owned` */
const ACCESSORIES = ["acc-cap", "acc-bow", "acc-shades", "acc-phones", "acc-star", "acc-crown",
  "acc-flower", "acc-party", "acc-pixel", "acc-halo"];

/* ---- THE RESERVED LOOK: the one place it is defined -------------------
   Teal hair + the striped sweater TOGETHER is the owner's admin character.
   Only a character whose file says "admin": true may wear the pair.
   Either one alone is open to everyone (Bugz, 2026-12-30).

   PROVISIONAL VALUES: on 2026-12-30 game.js has no teal in HAIRS and no
   striped-sweater outfit. These two values are the server's stand-ins
   until the game adds its own; when it does, change these two lines to
   the game's real hex and outfit id and nothing else needs to move. */
const RESERVED_HAIR = "#2bb5a8";          /* teal: PROVISIONAL, not yet a game.js colour */
const RESERVED_OUTFIT = "sweater";        /* striped sweater: PROVISIONAL, not yet a game.js outfit */

const ALL_HAIRS = HAIRS.concat([RESERVED_HAIR]);
const ALL_OUTFITS = Object.assign({}, OUTFITS, { [RESERVED_OUTFIT]: null });

const LOOK_KEYS = ["skin", "hair", "shirt", "hairStyle", "accessory", "outfit"];

function defaultLook() {
  return { skin: SKINS[0], hair: HAIRS[0], shirt: SHIRTS[0], hairStyle: "classic", accessory: null, outfit: "tee" };
}

function isReservedLook(look) {
  return !!look && look.hair === RESERVED_HAIR && look.outfit === RESERVED_OUTFIT;
}

/* Builds the look a character would have after `patch` is laid over
   `base`, and checks every value. `owned` is the character's item list,
   `admin` its admin flag. Returns { look } or { error }.
   Nothing is changed in place: a refused patch leaves the old look whole. */
function checkLook(base, patch, owned, admin) {
  if (patch === undefined) patch = {};
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { error: "char_bad_look" };
  for (const k of Object.keys(patch)) if (!LOOK_KEYS.includes(k)) return { error: "char_bad_look" };
  const look = Object.assign({}, base);
  for (const k of LOOK_KEYS) if (patch[k] !== undefined) look[k] = patch[k];
  const has = (id) => Array.isArray(owned) && owned.includes(id);
  if (!SKINS.includes(look.skin)) return { error: "char_bad_look" };
  if (!ALL_HAIRS.includes(look.hair)) return { error: "char_bad_look" };
  if (!SHIRTS.includes(look.shirt)) return { error: "char_bad_look" };
  if (!HAIRSTYLES.includes(look.hairStyle)) return { error: "char_bad_look" };
  if (typeof look.outfit !== "string" || !Object.prototype.hasOwnProperty.call(ALL_OUTFITS, look.outfit)) return { error: "char_bad_look" };
  if (ALL_OUTFITS[look.outfit] && !has(ALL_OUTFITS[look.outfit])) return { error: "not_owned" };
  if (look.accessory !== null) {
    if (!ACCESSORIES.includes(look.accessory)) return { error: "char_bad_look" };
    if (!has(look.accessory)) return { error: "not_owned" };
  }
  if (isReservedLook(look) && admin !== true) return { error: "reserved_look" };
  return { look: look };
}

module.exports = {
  SKINS, HAIRS, SHIRTS, HAIRSTYLES, OUTFITS, ACCESSORIES, ALL_HAIRS, ALL_OUTFITS,
  RESERVED_HAIR, RESERVED_OUTFIT, LOOK_KEYS,
  defaultLook, isReservedLook, checkLook,
};
