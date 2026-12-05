// ---------------------------------------------------------------------------
// Daily Mutator Challenge.
//
// Today's UTC date seeds both the modifier pair and the wave order, so every
// player faces the same challenge on the same day and a score posted with the
// DAILY tag can be reproduced. Pure functions only — the run itself lives in
// the engine, this file just decides the rules.
// ---------------------------------------------------------------------------
import { seedFromDate } from './draft.js';

export const MUTATORS = {
  glasscannon: {
    key: 'glasscannon', name: 'GLASS CANNON', glyph: '◭', color: '#ff8d9e',
    desc: '2× tower damage, but the core holds a single life.',
    fx: { towerDmg: 2, lives: 1 }
  },
  elemental: {
    key: 'elemental', name: 'ELEMENTAL OVERLOAD', glyph: '✳', color: '#9fe4ff',
    desc: '5× SHATTER damage, but every other hit is half as strong.',
    fx: { shatter: 5, baseDmg: 0.5 }
  },
  swarmday: {
    key: 'swarmday', name: 'SWARM PROTOCOL', glyph: '⁂', color: '#ffcf7a',
    desc: 'Enemies come 60% thicker, and every kill pays 40% more.',
    fx: { spawnRate: 0.62, bounty: 0.4 }
  },
  austerity: {
    key: 'austerity', name: 'AUSTERITY', glyph: '◍', color: '#7ee7a0',
    desc: 'Towers cost 30% more, but waves pay 80% more gold.',
    fx: { buildCost: 1.3, waveReward: 1.8 }
  },
  shortfuse: {
    key: 'shortfuse', name: 'SHORT FUSE', glyph: '⏱', color: '#ffb066',
    desc: 'Waves start themselves — there is no prep time to bank.',
    fx: { prepTime: 3 }
  },
  ironcurtain: {
    key: 'ironcurtain', name: 'IRON CURTAIN', glyph: '⛨', color: '#c4b5fd',
    desc: 'Every enemy carries +4 armour, but towers reach 25% further.',
    fx: { armor: 4, range: 1.25 }
  }
};

export const MUTATOR_ORDER = Object.keys(MUTATORS);

/** Today as YYYY-MM-DD in UTC — the seed, the leaderboard tag and the key. */
export function todayKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return '1970-01-01';
  return d.toISOString().slice(0, 10);
}

/**
 * Two modifiers, deterministic for the date. A rotating offset keeps
 * consecutive days from repeating the same pair too often.
 */
export function mutatorsFor(dateKey) {
  // FNV-1a alone barely moves between "2026-02-01" and "2026-02-02" — the
  // last characters only shift low bits — so a month collapsed onto a handful
  // of pairs. Each date is hashed with an avalanche step of its own and the
  // two modifiers are drawn from *different* digests.
  const h1 = avalanche(seedFromDate(String(dateKey) + '|a'));
  const h2 = avalanche(seedFromDate(String(dateKey) + '|b'));
  const pool = MUTATOR_ORDER.length;
  const a = h1 % pool;
  let b = h2 % pool;
  if (b === a) b = (b + 1 + (h1 >>> 8)) % pool;
  if (b === a) b = (b + 1) % pool;
  return [MUTATOR_ORDER[a], MUTATOR_ORDER[b]];
}

/** Final mixing step (Murmur3-style) so one changed character changes the lot. */
function avalanche(h) {
  let x = h >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x85EBCA6B) >>> 0;
  x ^= x >>> 13; x = Math.imul(x, 0xC2B2AE35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * The full rule set for a day: the two modifiers plus a seeded wave shuffle,
 * so the daily never plays out exactly like a normal run.
 */
export function dailyRules(dateKey = todayKey()) {
  const keys = mutatorsFor(dateKey);
  const fx = {};
  for (const k of keys) Object.assign(fx, MUTATORS[k].fx);
  return {
    date: dateKey,
    keys,
    mutators: keys.map(k => MUTATORS[k]),
    fx,
    seed: seedFromDate(dateKey)
  };
}

/** Fold a ruleset into engine multipliers, tolerating a missing/partial set. */
export function dailyMultipliers(rules) {
  const fx = rules?.fx || {};
  const n = (v, fallback = 1) => {
    const x = Number(v);
    return Number.isFinite(x) && x > 0 ? x : fallback;
  };
  return {
    towerDmg: n(fx.towerDmg),
    baseDmg: n(fx.baseDmg),
    shatter: n(fx.shatter),
    bounty: 1 + (Number(fx.bounty) > 0 ? Number(fx.bounty) : 0),
    buildCost: n(fx.buildCost),
    waveReward: n(fx.waveReward),
    range: n(fx.range),
    armor: Math.max(0, Number(fx.armor) || 0),
    prepTime: Number(fx.prepTime) >= 0 ? Number(fx.prepTime) : null,
    lives: Number(fx.lives) > 0 ? Math.floor(Number(fx.lives)) : null,
    spawnRate: n(fx.spawnRate)
  };
}

/** One-line summary for the HUD chip. */
export function dailyLabel(rules) {
  if (!rules?.mutators?.length) return 'DAILY';
  return rules.mutators.map(m => m.name).join(' + ');
}
