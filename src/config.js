// ---- Castale: strategy tower defence -------------------------------------
export const TILE = 44;

// --------------------------------------------------------------------- maps
// A map is a grid plus an entry-to-core path. WIDE is the original 30x16
// landscape board; TALL is a 16x24 portrait board for phones, where a wide
// board can only ever be about 220px tall.
function lineTiles(a, b) {
  const out = [];
  const [x1, y1] = a, [x2, y2] = b;
  const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
  let x = x1, y = y1;
  out.push([x, y]);
  while (x !== x2 || y !== y2) {
    x += dx; y += dy;
    out.push([x, y]);
    if (out.length > 4096) throw new Error('map path must be axis-aligned');
  }
  return out;
}

function makeMap(def) {
  const { cols, rows, path, air } = def;
  const tiles = new Set();
  for (let i = 0; i < path.length - 1; i++) {
    for (const [x, y] of lineTiles(path[i], path[i + 1])) tiles.add(x + ',' + y);
  }
  const W = cols * TILE, H = rows * TILE;
  return {
    key: def.key,
    label: def.label,
    cols, rows, path, air,
    tiles,
    width: W,
    height: H,
    isBuildable: (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && !tiles.has(x + ',' + y),
    // tile coords -> pixel centre
    centre: (x, y) => ({ x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 }),
    // where the keep sits
    core: (() => {
      const last = path[path.length - 1];
      return { x: last[0] * TILE + TILE / 2, y: last[1] * TILE + TILE / 2 };
    })()
  };
}

export const MAPS = {
  wide: makeMap({
    key: 'wide', label: 'The Long Road', cols: 30, rows: 16,
    // ground enemies walk left to right
    path: [[-1, 2], [10, 2], [10, 6], [22, 6], [22, 10], [8, 10], [8, 13], [26, 13]],
    // air units skip the final switchback, so ground towers can still cover them
    air: [[-1, 2], [10, 2], [10, 6], [22, 6], [22, 10], [26, 13]]
  }),
  tall: makeMap({
    key: 'tall', label: 'The Spiral Keep', cols: 16, rows: 24,
    // winds down from the top edge to the keep at the bottom
    // every segment must be axis-aligned (lineTiles only handles those)
    path: [[5, -1], [5, 4], [11, 4], [11, 9], [3, 9], [3, 15], [10, 15], [10, 20], [8, 20], [8, 23]],
    air: [[5, -1], [5, 4], [11, 4], [11, 9], [3, 9], [3, 15], [10, 15], [10, 23]]
  }),
  // fourth preset: a second portrait board. The lane runs down the screen in
  // short switchbacks, leaving buildable pockets on both sides of the keep.
  cascade: makeMap({
    key: 'cascade', label: 'The Cascade', cols: 18, rows: 26,
    path: [[8, -1], [8, 4], [14, 4], [14, 9], [3, 9], [3, 14], [13, 14], [13, 19], [6, 19], [6, 22], [10, 22], [10, 24]],
    // air cuts across the last switchback instead of following every step
    air: [[8, -1], [8, 4], [14, 4], [14, 9], [3, 9], [3, 14], [13, 14], [13, 19], [10, 19], [10, 24]]
  }),
  // third preset: a double switchback that crosses itself twice, so the same
  // tower covers two stretches of lane. Air skips the second crossing.
  serp: makeMap({
    key: 'serp', label: 'Serpent Circuit', cols: 26, rows: 18,
    path: [[-1, 16], [6, 16], [6, 12], [19, 12], [19, 8], [4, 8], [4, 3], [14, 3], [14, 15], [23, 15], [23, 2], [25, 2]],
    air: [[-1, 16], [6, 16], [6, 12], [19, 12], [19, 8], [4, 8], [4, 3], [14, 3], [14, 15], [23, 15], [23, 2], [25, 2]]
  })
};

// ---- custom maps ------------------------------------------------------------
// A community map arrives from Supabase (or the editor) as JSON. It has to be
// rebuilt into the same shape makeMap() produces, and it is validated first:
// axis-aligned segments only, inside the grid, and long enough to be a lane.
export const CUSTOM_MIN_COLS = 12;
export const CUSTOM_MIN_ROWS = 12;
export const CUSTOM_MAX_COLS = 40;
export const CUSTOM_MAX_ROWS = 40;

export function validateMapDef(def) {
  if (!def || !Array.isArray(def.path) || def.path.length < 2) return 'Draw a path with at least two points';
  const cols = Number(def.cols), rows = Number(def.rows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return 'Bad grid size';
  if (cols < CUSTOM_MIN_COLS || rows < CUSTOM_MIN_ROWS) return `Grid must be at least ${CUSTOM_MIN_COLS}x${CUSTOM_MIN_ROWS}`;
  if (cols > CUSTOM_MAX_COLS || rows > CUSTOM_MAX_ROWS) return `Grid must be at most ${CUSTOM_MAX_COLS}x${CUSTOM_MAX_ROWS}`;
  if (def.path.length > 64) return 'Too many path points (64 max)';
  for (const pt of def.path) {
    if (!Array.isArray(pt) || pt.length !== 2 || !pt.every(Number.isInteger)) return 'Path points must be integer pairs';
  }
  for (let i = 1; i < def.path.length; i++) {
    const [ax, ay] = def.path[i - 1], [bx, by] = def.path[i];
    if (ax !== bx && ay !== by) return 'Every segment must be horizontal or vertical';
    if (ax === bx && ay === by) return 'Two path points are in the same place';
  }
  // the entry may hang off the edge, the core must be inside
  const first = def.path[0], last = def.path[def.path.length - 1];
  if (last[0] < 0 || last[1] < 0 || last[0] >= cols || last[1] >= rows) return 'The core must sit inside the board';
  if (first[0] < -1 || first[1] < -1) return 'The entry hangs too far off the board';
  const length = def.path.reduce((n, pt, i) => i ? n + Math.abs(pt[0] - def.path[i - 1][0]) + Math.abs(pt[1] - def.path[i - 1][1]) : 0, 0);
  if (length < Math.max(cols, rows) * 0.8) return 'That path is too short to defend';
  return null;
}

// Wrap a validated definition as a playable map. Cached per id so the engine's
// path cache and the renderer's segment cache keep working.
const customCache = new Map();
export function customMap(def) {
  const bad = validateMapDef(def);
  if (bad) throw new Error(bad);
  const key = 'custom:' + (def.id ?? (def.cols + 'x' + def.rows + ':' + JSON.stringify(def.path)));
  if (customCache.has(key)) return customCache.get(key);
  const map = makeMap({
    key, label: def.name || 'Community map',
    cols: Number(def.cols), rows: Number(def.rows),
    path: def.path.map(p => [Number(p[0]), Number(p[1])]),
    air: Array.isArray(def.air) && def.air.length >= 2 && !validateMapDef({ ...def, path: def.air })
      ? def.air.map(p => [Number(p[0]), Number(p[1])])
      : def.path.map(p => [Number(p[0]), Number(p[1])])
  });
  map.custom = true;
  map.id = def.id ?? null;
  customCache.set(key, map);
  return map;
}

// Resolution hook. MAPS only holds the presets; community maps are registered
// at runtime, so lookups go through here rather than MAPS[key] directly.
const extraMaps = new Map();
export function registerMap(map) {
  if (map && map.key) extraMaps.set(map.key, map);
  return map;
}
export function mapByKey(key) {
  return MAPS[key] || extraMaps.get(key) || null;
}

// The map in play. Mutable at runtime so a portrait phone can pick the tall one;
// three.js-style free cloning isn't worth it — every reader goes through here.
export const MAP = { current: MAPS.wide };
if (typeof window !== 'undefined' && window.innerHeight > window.innerWidth * 1.15 &&
    Math.min(window.innerWidth, window.innerHeight) <= 760) {
  MAP.current = MAPS.tall;   // a portrait phone starts on the portrait board
}

// Pick the map that fits the screen.
//
// Once the shell is rotated for a portait phone (orientation.js), the board
// gets a genuinely landscape box, so the TALL board is the wrong choice there:
// a 16x24 grid in a 700x300 space is 200px wide and useless. The tall board is
// only right when the board area itself is portrait-shaped, which on a phone
// now happens exactly when the player opted out of the rotation ("play upright
// anyway").
export function isPortraitScreen(w = window.innerWidth, h = window.innerHeight) {
  return h > w * 1.15;
}
// aria/OS-level check used by the auto picker only
export function chooseMapForScreen() {
  const portrait = typeof window !== 'undefined' && isPortraitScreen();
  const phone = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) <= 760;
  return phone && portrait ? MAPS.tall : MAPS.wide;
}

// A board only needs the tall layout when the space it will be drawn in is
// taller than it is wide. A rotated shell reports the *swapped* box, so ask
// the stage when it exists and fall back to the viewport.
export function stageIsPortrait() {
  if (typeof document === 'undefined') return false;
  // In the rotated shell the stage's *element* box is landscape even though
  // the phone is upright, and the map is picked before the game screen is
  // shown (so the stage cannot be measured yet). Asking the viewport here
  // chose the 16x24 board, which then fitted into a landscape stage as a
  // 53px-wide sliver.
  if (document.documentElement.classList.contains('fakeLandscape')) return false;
  const stage = document.querySelector('.boardStage');
  const box = stage && stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
  if (box && box.width > 40 && box.height > 40) return box.height > box.width * 1.15;
  return typeof window !== 'undefined' && isPortraitScreen();
}

// The map a fresh run should start on: keep the player's own pick, but drop
// the tall board when the stage cannot show it (and the wide board when a
// genuinely portrait stage cannot show that).
export function fitMapToStage(map) {
  const portraitStage = stageIsPortrait();
  if (portraitStage) return map.rows >= map.cols ? map : MAPS.tall;
  return map.cols >= map.rows ? map : MAPS.wide;
}

// backwards-compatible exports (the wide map's geometry)
export const COLS = MAPS.wide.cols;
export const ROWS = MAPS.wide.rows;
export const PATH = MAPS.wide.path;
export const AIR_PATH = MAPS.wide.air;
export const PATH_TILES = MAPS.wide.tiles;
export const isBuildable = (x, y) => MAP.current.isBuildable(x, y);

// ---- towers ---------------------------------------------------------------
export const TOWERS = {
  spark: {
    name: 'Spark', cost: 30, glyph: '⚡', tech: 'tesla', color: '#7fd6f0',
    desc: 'Fast single-target arcs. Cheap enough to line every corner.', sub: 'Single target',
    air: true, ground: true,
    levels: [
      { dmg: 7, rate: 1.9, range: 3.1, pierce: 0 },
      { dmg: 12, rate: 2.1, range: 3.4, pierce: 1 },
      { dmg: 19, rate: 2.4, range: 3.8, pierce: 2 }
    ]
  },
  blast: {
    name: 'Blast', cost: 60, glyph: '💥', tech: 'cannon', color: '#ffb066',
    desc: 'Splash shells over an area. Ground only — cover it against air.', sub: 'Splash · ground',
    splash: 1.1, air: false, ground: true,
    levels: [
      { dmg: 28, rate: 0.6, range: 3.0, pierce: 0 },
      { dmg: 44, rate: 0.65, range: 3.3, pierce: 2 },
      { dmg: 70, rate: 0.72, range: 3.7, pierce: 4 }
    ]
  },
  cryo: {
    name: 'Cryo', cost: 50, glyph: '✳️', tech: 'frost', color: '#8fd0ff',
    desc: 'Chills every enemy it touches, stacking with anything nearby.', sub: 'Slows enemies',
    slow: 0.45, slowTime: 3.0, air: true, ground: true,
    levels: [
      { dmg: 5, rate: 1.0, range: 2.8, pierce: 0 },
      { dmg: 9, rate: 1.1, range: 3.1, pierce: 1 },
      { dmg: 15, rate: 1.25, range: 3.5, pierce: 2 }
    ]
  },
  rail: {
    name: 'Rail', cost: 90, glyph: '⌁', tech: 'sniper', color: '#ff9ad5',
    desc: 'Long-range railgun. Ignores armour entirely. Prioritise heavies.', sub: 'Armour pierce',
    pierceAll: true, air: true, ground: true,
    levels: [
      { dmg: 58, rate: 0.42, range: 6.2, pierce: 99 },
      { dmg: 92, rate: 0.46, range: 7.0, pierce: 99 },
      { dmg: 150, rate: 0.5, range: 7.8, pierce: 99 }
    ]
  },
  chain: {
    name: 'Chain', cost: 100, glyph: '➰', tech: 'tesla2', color: '#b98cff',
    desc: 'Lightning that hops between four targets. Ideal vs swarms.', sub: 'Hits 4 targets',
    chain: 4, air: true, ground: true,
    levels: [
      { dmg: 16, rate: 1.1, range: 2.6, pierce: 0 },
      { dmg: 25, rate: 1.2, range: 2.9, pierce: 1 },
      { dmg: 38, rate: 1.35, range: 3.2, pierce: 2 }
    ]
  },
  tox: {
    name: 'Tox', cost: 70, glyph: '☣️', tech: 'venom', color: '#a3e635',
    desc: 'Poison damage over time. Poison ignores armour completely.', sub: 'Poison over time',
    dot: 10, dotTime: 3.0, air: true, ground: true,
    levels: [
      { dmg: 4, rate: 0.8, range: 2.7, pierce: 0, dot: 10 },
      { dmg: 7, rate: 0.9, range: 3.0, pierce: 0, dot: 17 },
      { dmg: 11, rate: 1.0, range: 3.4, pierce: 0, dot: 27 }
    ]
  },
  buff: {
    name: 'Buff', cost: 90, glyph: '📡', tech: 'beacon', color: '#f472b6',
    desc: 'Support relay. Boosts damage and range of towers in its field.', sub: 'Buffs nearby',
    support: { dmg: 0.22, range: 0.14, radius: 2.5 }, air: true, ground: true,
    levels: [
      { dmg: 0, rate: 0, range: 2.5, pierce: 0 },
      { dmg: 0, rate: 0, range: 2.9, pierce: 0 },
      { dmg: 0, rate: 0, range: 3.3, pierce: 0 }
    ]
  }
};

export const TOWER_ORDER = ['spark', 'blast', 'cryo', 'rail', 'chain', 'tox', 'buff'];
export const UPGRADE_COST = { spark: 45, blast: 85, cryo: 65, rail: 130, chain: 110, tox: 80, buff: 95 };

// legacy aliases so older links/decks keep working
export const TOWER_ALIASES = {
  arrow: 'spark', cannon: 'blast', frost: 'cryo', tesla: 'chain',
  sniper: 'rail', venom: 'tox', beacon: 'buff'
};

// ---- enemies --------------------------------------------------------------
export const ENEMIES = {
  grunt:    { name: 'Grunt',    hp: 62,   speed: 1.15, armor: 0,  gold: 6,   size: 11, color: '#9ca3af' },
  runner:   { name: 'Runner',   hp: 44,   speed: 2.15, armor: 0,  gold: 5,   size: 9,  color: '#fbbf24' },
  brute:    { name: 'Brute',    hp: 230,  speed: 0.78, armor: 7,  gold: 13,  size: 14, color: '#b45309' },
  flyer:    { name: 'Wisp',     hp: 95,   speed: 1.7,  armor: 1,  gold: 9,   size: 10, color: '#67e8f9', flying: true },
  shield:   { name: 'Shieldbearer', hp: 330, speed: 0.7, armor: 14, gold: 19, size: 14, color: '#94a3b8' },
  healer:   { name: 'Mender',   hp: 170,  speed: 0.92, armor: 3,  gold: 16,  size: 12, color: '#86efac', aura: { heal: 16, radius: 2.2 } },
  splitter: { name: 'Splitter', hp: 200,  speed: 0.95, armor: 2,  gold: 11,  size: 13, splits: 2, color: '#c084fc' },
  spawnling:{ name: 'Spawnling', hp: 60,  speed: 1.3,  armor: 0,  gold: 3,   size: 7,  color: '#e9d5ff' },
  boss:     { name: 'Warlord',  hp: 2600, speed: 0.55, armor: 12, gold: 120, size: 22, color: '#ef4444', lives: 5, boss: true },
  // ---- late-wave specialists ----------------------------------------------
  // emp stuns towers, medic heals, phase blinks. Each `mech` block is read by
  // the engine; the wave entries below decide when they show up.
  emp:      { name: 'Disruptor', hp: 380, speed: 0.86, armor: 6, gold: 26, size: 14, color: '#c084fc',
              mech: { empEvery: 5, empRadius: 1.5, empStun: 2.5 } },
  medic:    { name: 'Medic Drone', hp: 300, speed: 0.94, armor: 4, gold: 24, size: 13, color: '#4ade80',
              flying: true, mech: { tetherHeal: 0.03, tetherRadius: 2.6 } },
  phase:    { name: 'Phase Runner', hp: 260, speed: 1.55, armor: 2, gold: 20, size: 11, color: '#a5b4fc',
              mech: { blinkAt: 0.5, blinkTiles: 2 } }
};

// Damage types that bypass the Juggernaut's rapid-fire resistance.
// Anything else hits it for 40% while it is un-chilled.
export const RAPID_FIRE_RESIST = 0.60;

// ---- waves ----------------------------------------------------------------
// Each wave: { groups: [[type, count, gapSeconds], ...], reward, preview, note }
// Specialists arrive on a schedule: EMP at wave 6+, MEDIC at 7+, PHASE at 10+.
// Bosses land every 5th wave and enrage below half health.
export const WAVES = [
  { groups: [['grunt', 6, 1.0]], reward: 25 },
  { groups: [['grunt', 8, 0.9], ['runner', 3, 0.7]], reward: 26 },
  { groups: [['runner', 8, 0.65]], reward: 27 },
  { groups: [['grunt', 10, 0.8], ['brute', 2, 1.6]], reward: 30 },
  { groups: [['flyer', 6, 0.9], ['grunt', 5, 0.9]], reward: 32, note: 'Air incoming' },
  { groups: [['brute', 4, 1.3], ['emp', 1, 1]], reward: 32, note: 'Disruptor online' },
  { groups: [['runner', 12, 0.45], ['flyer', 4, 1.0], ['medic', 1, 1]], reward: 34, note: 'Medic drone' },
  { groups: [['shield', 2, 2.4], ['grunt', 10, 0.7]], reward: 36, note: 'Armour!' },
  { groups: [['splitter', 4, 1.4], ['runner', 6, 0.7], ['phase', 2, 1.2]], reward: 36, note: 'Phase runners' },
  { groups: [['boss', 1, 1]], reward: 60, note: '★ Warlord' },
  { groups: [['flyer', 10, 0.55], ['runner', 10, 0.5]], reward: 40 },
  { groups: [['healer', 2, 2.0], ['brute', 6, 1.0]], reward: 40 },
  { groups: [['shield', 4, 1.5], ['splitter', 4, 1.2]], reward: 42 },
  { groups: [['runner', 18, 0.35]], reward: 42 },
  { groups: [['boss', 2, 4.0], ['grunt', 12, 0.6]], reward: 70 },
  { groups: [['flyer', 10, 0.55], ['healer', 2, 1.8]], reward: 46 },
  { groups: [['shield', 5, 1.2], ['brute', 8, 0.8]], reward: 46 },
  { groups: [['splitter', 8, 0.9], ['healer', 3, 1.4]], reward: 48 },
  { groups: [['runner', 22, 0.3], ['flyer', 8, 0.6]], reward: 50 },
  { groups: [['boss', 2, 3.0], ['shield', 6, 1.2]], reward: 80, note: '★ Warlord x2' },
  { groups: [['brute', 10, 0.8], ['healer', 3, 1.3]], reward: 52 },
  { groups: [['shield', 8, 0.9], ['flyer', 10, 0.5]], reward: 54 },
  { groups: [['splitter', 12, 0.6], ['runner', 16, 0.4]], reward: 56 },
  { groups: [['brute', 14, 0.55], ['shield', 6, 0.9], ['flyer', 10, 0.5]], reward: 60 },
  { groups: [['boss', 3, 2.5], ['healer', 4, 1.5], ['shield', 8, 0.9]], reward: 120, note: '★ Final assault' }
];

// Raid waves that a versus player can buy and send at the opponent.
export const RAID_SENDERS = {
  swarm:  { cost: 90,  label: 'Raid: Swarm',  groups: [['runner', 14, 0.35]] },
  armour: { cost: 140, label: 'Raid: Armour', groups: [['shield', 4, 1.2], ['brute', 4, 1.0]] },
  air:    { cost: 110, label: 'Raid: Air',    groups: [['flyer', 10, 0.45]] },
  titan:  { cost: 220, label: 'Raid: Titan',  groups: [['boss', 1, 1]] }
};

export const MODES = { coop: 'Co-op (shared gold)', versus: 'Versus (send raids)' };
// ---- difficulty -----------------------------------------------------------
// Every knob is a multiplier applied in the engine, so one table tunes the run.
export const DIFFICULTIES = {
  easy: {
    key: 'easy', name: 'Easy', tag: 'LEARN THE LINE', color: '#7ee7a0',
    desc: 'Slow waves, generous gold, 30 lives. Learn the towers.',
    lives: 30, gold: 1.25, hp: 0.80, speed: 0.90, bounty: 1.15, waveReward: 1.20,
    earlyBonus: 3.0
  },
  medium: {
    key: 'medium', name: 'Medium', tag: 'THE INTENDED RUN', color: '#7ee7ff',
    desc: 'The balanced game — 20 lives, the numbers the towers were tuned for.',
    lives: 20, gold: 1.0, hp: 1.0, speed: 1.0, bounty: 1.0, waveReward: 1.0,
    earlyBonus: 2.2
  },
  hard: {
    key: 'hard', name: 'Hard', tag: 'TIGHT ECONOMY', color: '#ffcf7a',
    desc: 'Armoured, faster enemies and a thin wallet. 12 lives.',
    lives: 12, gold: 0.85, hp: 1.28, speed: 1.10, bounty: 0.92, waveReward: 0.90,
    earlyBonus: 1.8
  },
  nightmare: {
    key: 'nightmare', name: 'Nightmare', tag: 'NO MISTAKES', color: '#ff6b81',
    desc: 'Toughest spawns, brutal economy, 5 lives. Luck will not save you.',
    lives: 5, gold: 0.7, hp: 1.6, speed: 1.22, bounty: 0.85, waveReward: 0.8,
    earlyBonus: 1.4
  }
};

export const DIFFICULTY_ORDER = ['easy', 'medium', 'hard', 'nightmare'];

export const START_GOLD_COOP = 260;
export const START_GOLD_VERSUS = 220;
export const START_LIVES = 20;

// ---- shop / ui helpers ----------------------------------------------------

// ---- charms ---------------------------------------------------------------
// One-time purchases that bend the whole run. `fx` is read by the engine;
// keep the keys in sync with Game.charm().
export const CHARMS = {
  keystone: {
    name: 'Keystone Charm', cost: 140, glyph: '⛰', color: '#7ee7a0',
    desc: 'The keep repairs itself. +1 life at the start of every wave.',
    fx: { lifePerWave: 1 }, maxLife: 20
  },
  coffer: {
    name: 'Gilded Coffer', cost: 160, glyph: '💰', color: '#ffcf7a',
    desc: 'Interest on your bank jumps from 6% to 11% (cap 110g).',
    fx: { interest: 0.11, interestCap: 110 }
  },
  lodestone: {
    name: 'Lodestone', cost: 120, glyph: '🧲', color: '#ffb066',
    desc: 'Every kill pays 30% more gold.',
    fx: { bounty: 0.30 }
  },
  whetstone: {
    name: 'Whetstone', cost: 180, glyph: '🪨', color: '#7ee7ff',
    desc: 'Armour counts for 8 less on every hit.',
    fx: { armorPen: 8 }
  },
  hourglass: {
    name: 'Sands of Time', cost: 150, glyph: '⏳', color: '#8e7cff',
    desc: 'Enemies move 12% slower, permanently.',
    fx: { slowAll: 0.12 }
  },
  anvil: {
    name: 'Anvil Sigil', cost: 130, glyph: '⚒', color: '#ff9ad5',
    desc: 'Selling a tower refunds its full cost.',
    fx: { sellRefund: 1.0 }
  }
};

export const CHARM_ORDER = ['keystone', 'coffer', 'lodestone', 'whetstone', 'hourglass', 'anvil'];

// per-wave charm shop pricing: pricier as the run goes on, so they stay a choice
export const charmPrice = (key, wave = 1) =>
  Math.round(CHARMS[key].cost * (1 + Math.max(0, wave - 1) * 0.04));
