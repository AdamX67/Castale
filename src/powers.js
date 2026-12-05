// ---------------------------------------------------------------------------
// Commander Powers — three cooldown abilities the player fires by hand.
//
// Pure data + pure helpers on purpose: the cooldown maths, the "who can be
// stunned" filter and the gold multiplier live here so they can be tested
// without a canvas, and main.js only has to do the wiring.
// ---------------------------------------------------------------------------
import { TILE } from './config.js';

export const POWER_ORDER = ['emp', 'overclock', 'scrap'];

export const POWERS = {
  emp: {
    key: 'emp',
    name: 'ORBITAL EMP',
    hotkey: 'Q',
    glyph: '◈',
    color: '#6fe3ff',
    cooldown: 45,
    target: true,          // the player picks a spot on the track
    radius: 3,             // tiles
    stun: 3,               // seconds
    desc: 'Drop a shockwave on the track. Stuns everything in 3 tiles for 3s and pops every shield bubble.'
  },
  overclock: {
    key: 'overclock',
    name: 'OVERCLOCK SURGE',
    hotkey: 'W',
    glyph: '⚡',
    color: '#ffcf7a',
    cooldown: 60,
    target: false,
    duration: 6,
    desc: 'Every tower fires twice as fast for 6s, and every shot lands as a golden critical.'
  },
  scrap: {
    key: 'scrap',
    name: 'SCRAP MAGNET',
    hotkey: 'E',
    glyph: '◎',
    color: '#ffd166',
    cooldown: 30,
    target: false,
    duration: 8,
    bonus: 0.35,
    desc: 'Kills pay 35% more gold for 8s while gold arcs fly into your bank.'
  }
};

/**
 * A fresh cooldown table. Kept as a plain object so it can be serialised into
 * a save and rebuilt without constructors.
 */
export function blankPowerState() {
  const left = {};
  for (const k of POWER_ORDER) left[k] = 0;
  return { left, buffs: { overclock: 0, scrap: 0 } };
}

/**
 * Tick every cooldown down by dt. Never goes negative, and unknown keys
 * (a save written by a newer build) are dropped rather than trusted.
 */
export function tickPowers(state, dt) {
  if (!state || !state.left) return state;
  const step = Math.max(0, Number(dt) || 0);
  for (const k of POWER_ORDER) {
    const v = Number(state.left[k]);
    state.left[k] = Number.isFinite(v) ? Math.max(0, v - step) : 0;
  }
  for (const k of ['overclock', 'scrap']) {
    const v = Number(state.buffs?.[k]);
    state.buffs[k] = Number.isFinite(v) ? Math.max(0, v - step) : 0;
  }
  return state;
}

/** Fraction of the cooldown still to run, 0..1 — what the radial arc draws. */
export function cooldownFraction(key, state) {
  const def = POWERS[key];
  if (!def) return 0;
  const left = Math.max(0, Number(state?.left?.[key]) || 0);
  return Math.min(1, left / def.cooldown);
}

/** True when the power can be fired right now. */
export function isReady(key, state) {
  const def = POWERS[key];
  if (!def) return false;
  const left = Number(state?.left?.[key]);
  return !(Number.isFinite(left) && left > 0);
}

/** Put a power on cooldown. `reduction` is the 0..1 Overflow Capacitor cut. */
export function startCooldown(state, key, reduction = 0) {
  const def = POWERS[key];
  if (!def) return 0;
  const cut = Math.max(0, Math.min(0.75, Number(reduction) || 0));
  const ms = def.cooldown * (1 - cut);
  state.left[key] = ms;
  return ms;
}

/**
 * What an EMP at (x, y) actually does. Split out from the engine so the rules
 * are testable: every enemy inside the radius loses its bubble outright, and
 * ground + air are both caught (it is an orbital strike, not a shockwave).
 */
export function empTargets(enemies, x, y, radiusTiles) {
  const r = Math.max(0, radiusTiles) * TILE;
  const r2 = r * r;
  const hit = [];
  for (const e of enemies || []) {
    if (!e || e.hp <= 0) continue;
    const dx = (Number(e.x) || 0) - x;
    const dy = (Number(e.y) || 0) - y;
    if (dx * dx + dy * dy <= r2) hit.push(e);
  }
  return hit;
}

/**
 * The gold an enemy is worth, with every multiplier applied in one place.
 * Previously the bounty formula was inlined in killEnemy, which is why a new
 * bonus had nowhere to go without touching the kill path twice.
 */
export function bountyFor(e, { charm = 0, diff = 1, scrap = 0, bountyHunter = 0, killKind = '' } = {}) {
  const gold = Number(e?.gold) || 0;
  if (!(gold > 0)) return 0;
  const safe = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const mult = 1.25 * (1 + safe(charm)) * (safe(diff) || 1) * (1 + Math.max(0, safe(scrap)));
  const flat = killKind === 'rail' ? Math.max(0, safe(bountyHunter)) : 0;
  return Math.max(0, Math.round(gold * mult + flat));
}
