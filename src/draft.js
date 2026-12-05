// ---------------------------------------------------------------------------
// Roguelike draft cards.
//
// Before this file the phrase "hold +20% damage for the rest of the run" had
// no home: every buff in the game was either a charm (bought, flat) or a
// tower upgrade (per tower). A card is a small, typed set of multipliers the
// engine reads through `perks`, so a new card is data plus one hook.
// ---------------------------------------------------------------------------
import { TILE } from './config.js';

export const CARDS = {
  chainreactor: {
    key: 'chainreactor', name: 'CHAIN REACTOR', glyph: '⚡', color: '#c4a6ff',
    desc: 'SPARK lightning jumps to 2 extra targets and every bounce hits 20% harder.',
    perk: { chainBonus: 2, bounceBonus: 0.2 }
  },
  absolutezero: {
    key: 'absolutezero', name: 'ABSOLUTE ZERO', glyph: '❄', color: '#9fe4ff',
    desc: 'CRYO shots have a 20% chance to freeze a target solid for 1.5s.',
    perk: { cryoFreeze: 0.2, freezeTime: 1.5 }
  },
  thermite: {
    key: 'thermite', name: 'THERMITE ROUNDS', glyph: '🔥', color: '#ffb066',
    desc: 'BLAST explosions leave burning plasma on the track for 3s.',
    perk: { puddle: 3 }
  },
  bountyhunter: {
    key: 'bountyhunter', name: 'BOUNTY HUNTER', glyph: '◎', color: '#ffd166',
    desc: 'Every RAIL sniper kill drops 5 bonus gold.',
    perk: { railBounty: 5 }
  },
  overflow: {
    key: 'overflow', name: 'OVERFLOW CAPACITOR', glyph: '◷', color: '#7ee7a0',
    desc: 'All Commander Power cooldowns are 25% shorter for the rest of the run.',
    perk: { cooldown: 0.25 }
  }
};

export const CARD_ORDER = ['chainreactor', 'absolutezero', 'thermite', 'bountyhunter', 'overflow'];

/** True on every boss wave: 5, 10, 15, 20 … */
export const isBossWave = wave => {
  const w = Math.floor(Number(wave) || 0);
  return w > 0 && w % 5 === 0;
};

/**
 * Small deterministic PRNG (mulberry32). The same seed always produces the
 * same three cards, which is what makes a daily challenge reproducible and
 * lets a server re-derive the offer if it ever needs to.
 */
export function seededRandom(seed) {
  let s = (Number(seed) || 0) >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable integer for a YYYY-MM-DD string (pure FNV-1a-ish hash). */
export function seedFromDate(dateStr) {
  let h = 2166136261;
  for (const ch of String(dateStr || '')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Pick `n` distinct cards. Cards already taken are skipped, so a long run
 * keeps offering something new; once the pool is empty it returns [].
 * The rng is injectable so tests are deterministic.
 */
export function draftOffer({ taken = [], n = 3, rng = Math.random } = {}) {
  const have = new Set(Array.isArray(taken) ? taken : []);
  const pool = CARD_ORDER.filter(k => !have.has(k));
  const out = [];
  const bag = [...pool];
  while (out.length < n && bag.length) {
    const i = Math.floor(rng() * bag.length) % bag.length;
    out.push(bag.splice(i, 1)[0]);
  }
  return out;
}

/** The offer for a given wave + run seed, identical on every device. */
export function draftFor(wave, seed, taken = []) {
  const rng = seededRandom((Number(seed) || 1) * 7919 + (Number(wave) || 0) * 104729);
  return draftOffer({ taken, n: 3, rng });
}

/**
 * Merge the perks of every card taken so far into one object the engine can
 * read. Unknown keys are ignored, so a save from a newer build cannot inject
 * behaviour an older engine does not implement.
 */
export function collectPerks(taken) {
  const out = { chainBonus: 0, bounceBonus: 0, cryoFreeze: 0, freezeTime: 0, puddle: 0, railBounty: 0, cooldown: 0 };
  for (const key of Array.isArray(taken) ? taken : []) {
    const card = CARDS[key];
    if (!card) continue;
    for (const [k, v] of Object.entries(card.perk)) {
      if (!(k in out)) continue;
      out[k] = k === 'freezeTime' ? Math.max(out[k], v) : out[k] + v;
    }
  }
  out.cooldown = Math.min(0.75, out.cooldown);   // never a free power
  return out;
}

/** Radius of the thermite puddle in pixels. */
export const PUDDLE_RADIUS = 1.1 * TILE;
/** Damage per second a plasma puddle deals. */
export const PUDDLE_DPS = 34;
