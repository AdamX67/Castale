// ---------------------------------------------------------------------------
// Easter eggs: the relic tile and the cheat code.
//
// Both live here rather than in main.js because they are rules, not wiring:
// where the relic sits on a map, how many hits it takes, and what a key
// sequence has to look like before it counts.
// ---------------------------------------------------------------------------
import { MAPS } from './config.js';

export const RELIC_HITS = 5;
export const RELIC_REWARD = { range: 0.25, dmg: 0.25, tiles: 3 };

const CHEAT = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'];

/**
 * Feed it one key at a time; returns true on the exact moment the sequence
 * completes. A wrong key resets the buffer, so mashing arrows by accident
 * cannot slowly accumulate into the code.
 */
export function makeCheatWatcher(sequence = CHEAT) {
  const seq = [...sequence];
  let buf = [];
  return {
    get progress() { return buf.length; },
    reset() { buf = []; },
    push(key) {
      buf.push(key);
      // keep only as many keys as the sequence is long
      if (buf.length > seq.length) buf = buf.slice(buf.length - seq.length);
      if (buf.length !== seq.length) return false;
      const hit = buf.every((k, i) => k === seq[i]);
      if (hit) buf = [];
      return hit;
    }
  };
}

/**
 * Where the cracked tile sits on a map. Deterministic per map key so the
 * same map always hides it in the same place — a random spot would make the
 * egg feel like a glitch — but chosen from buildable ground, so it can never
 * land on the lane (and can never be clicked because an enemy is on top).
 */
export function relicTileFor(map) {
  const key = map?.key || 'wide';
  const cols = Math.max(1, map?.cols || MAPS.wide.cols);
  const rows = Math.max(1, map?.rows || MAPS.wide.rows);
  let h = 2166136261;
  for (const ch of String(key)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }

  // walk a seeded spiral of candidate tiles until one is buildable and free
  // of the lane; cap the attempts so a pathological map cannot hang a frame
  const isFree = (x, y) => {
    if (x < 1 || y < 1 || x >= cols - 1 || y >= rows - 1) return false;
    try {
      if (typeof map?.isBuildable === 'function' && !map.isBuildable(x, y)) return false;
    } catch { return false; }
    // `tiles` is a Set of "x,y" strings on a real map; a custom map may hand
    // an array of pairs. Both are checked, because a relic tile that lands on
    // the lane would be unreachable.
    const t = map?.tiles;
    if (t && typeof t.has === 'function' && t.has(x + ',' + y)) return false;
    if (Array.isArray(t) && t.some(p => Array.isArray(p) ? (p[0] === x && p[1] === y) : p === x + ',' + y)) return false;
    return true;
  };
  const total = cols * rows;
  for (let i = 0; i < Math.min(total, 4096); i++) {
    h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0;
    const x = 1 + (h % Math.max(1, cols - 2));
    h = Math.imul(h ^ (h >>> 11), 40503) >>> 0;
    const y = 1 + (h % Math.max(1, rows - 2));
    if (isFree(x, y)) return { x, y };
  }
  // fall back to the first buildable tile; if the map is all lane, no relic
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) if (isFree(x, y)) return { x, y };
  return null;
}

/** Has the relic been found before (persisted between sessions)? */
export const RELIC_KEY = 'castale.relics';
export const PARTY_KEY = 'castale.party';

/** Capybara palette for PARTY MODE — one body, one trail per variant. */
export const CAPYBARA = {
  body: '#c98f5a',
  belly: '#e5b57f',
  muzzle: '#8b5e3c',
  eye: '#1b1208'
};
export const PARTY_TRAILS = ['#ff6b9d', '#ffd166', '#7ee7ff', '#8affc1', '#c4a6ff', '#ff9a5c'];
