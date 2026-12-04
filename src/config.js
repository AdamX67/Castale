// ---- Castale: strategy tower defence -------------------------------------
export const TILE = 46;
export const COLS = 22;
export const ROWS = 14;

// Path in tile coordinates (centres). Ground enemies walk it left to right.
export const PATH = [
  [-1, 2], [4, 2], [4, 7], [9, 7], [9, 2], [14, 2],
  [14, 11], [18, 11], [18, 5], [22, 5]
];
// Air units cut the corner straight to the keep.
export const AIR_PATH = [[-1, 2], [22, 5]];

function lineTiles(a, b) {
  const out = [];
  const [x1, y1] = a, [x2, y2] = b;
  const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
  let x = x1, y = y1;
  out.push([x, y]);
  while (x !== x2 || y !== y2) {
    x += dx; y += dy;
    out.push([x, y]);
  }
  return out;
}

export const PATH_TILES = (() => {
  const s = new Set();
  for (let i = 0; i < PATH.length - 1; i++) {
    for (const [x, y] of lineTiles(PATH[i], PATH[i + 1])) s.add(x + ',' + y);
  }
  return s;
})();

export const isBuildable = (x, y) =>
  x >= 0 && y >= 0 && x < COLS && y < ROWS && !PATH_TILES.has(x + ',' + y);

// ---- towers ---------------------------------------------------------------
export const TOWERS = {
  arrow: {
    name: 'Archer Nest', cost: 60, glyph: '🏹', color: '#7dd3a0',
    desc: 'Cheap, fast single-target arrows. Hits air. Weak vs armour.',
    levels: [
      { dmg: 11, rate: 1.7, range: 3.2, pierce: 0 },
      { dmg: 18, rate: 1.9, range: 3.6, pierce: 2 },
      { dmg: 29, rate: 2.2, range: 4.0, pierce: 4 }
    ],
    air: true, ground: true
  },
  cannon: {
    name: 'Mortar', cost: 100, glyph: '💥', color: '#f0a35e',
    desc: 'Splash damage over an area. Ground only — pair with air cover.',
    splash: 1.15, air: false, ground: true,
    levels: [
      { dmg: 30, rate: 0.55, range: 3.1, pierce: 0 },
      { dmg: 48, rate: 0.6, range: 3.4, pierce: 2 },
      { dmg: 76, rate: 0.68, range: 3.8, pierce: 4 }
    ]
  },
  frost: {
    name: 'Frost Spire', cost: 80, glyph: '❄️', color: '#7fd6f0',
    desc: 'Chills enemies, slowing them. The backbone of any holding line.',
    slow: 0.45, slowTime: 1.6, air: true, ground: true,
    levels: [
      { dmg: 7, rate: 1.0, range: 2.9, pierce: 0 },
      { dmg: 12, rate: 1.1, range: 3.2, pierce: 1 },
      { dmg: 19, rate: 1.25, range: 3.6, pierce: 2 }
    ]
  },
  tesla: {
    name: 'Tesla Coil', cost: 140, glyph: '⚡', color: '#c9a0ff',
    desc: 'Chains lightning between up to 4 targets. Excellent vs swarms.',
    chain: 4, air: true, ground: true,
    levels: [
      { dmg: 17, rate: 1.1, range: 2.6, pierce: 0 },
      { dmg: 26, rate: 1.2, range: 2.9, pierce: 1 },
      { dmg: 40, rate: 1.35, range: 3.2, pierce: 2 }
    ]
  },
  sniper: {
    name: 'Ballista', cost: 160, glyph: '🎯', color: '#ffd166',
    desc: 'Huge range, ignores all armour. Slow. Kill priority targets.',
    pierceAll: true, air: true, ground: true,
    levels: [
      { dmg: 62, rate: 0.42, range: 6.0, pierce: 99 },
      { dmg: 100, rate: 0.46, range: 6.8, pierce: 99 },
      { dmg: 165, rate: 0.5, range: 7.6, pierce: 99 }
    ]
  },
  venom: {
    name: 'Venom Spire', cost: 110, glyph: '☠️', color: '#a3e635',
    desc: 'Poisons for damage over time. Poison ignores armour entirely.',
    dot: 11, dotTime: 3.0, air: true, ground: true,
    levels: [
      { dmg: 5, rate: 0.8, range: 2.8, pierce: 0, dot: 11 },
      { dmg: 8, rate: 0.9, range: 3.1, pierce: 0, dot: 19 },
      { dmg: 12, rate: 1.0, range: 3.5, pierce: 0, dot: 30 }
    ]
  },
  beacon: {
    name: 'War Beacon', cost: 120, glyph: '📯', color: '#f472b6',
    desc: 'Support. Buffs damage and range of nearby towers. No attack.',
    support: { dmg: 0.25, range: 0.15, radius: 2.6 }, air: true, ground: true,
    levels: [
      { dmg: 0, rate: 0, range: 2.6, pierce: 0 },
      { dmg: 0, rate: 0, range: 3.0, pierce: 0 },
      { dmg: 0, rate: 0, range: 3.4, pierce: 0 }
    ]
  }
};

export const TOWER_ORDER = ['arrow', 'frost', 'cannon', 'tesla', 'venom', 'sniper', 'beacon'];
export const UPGRADE_COST = { arrow: 55, cannon: 95, frost: 75, tesla: 130, venom: 105, sniper: 150, beacon: 110 };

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
  boss:     { name: 'Warlord',  hp: 2600, speed: 0.55, armor: 12, gold: 120, size: 22, color: '#ef4444', lives: 5, boss: true }
};

// ---- waves ----------------------------------------------------------------
// Each wave: { groups: [[type, count, gapSeconds], ...], reward, preview }
export const WAVES = [
  { groups: [['grunt', 6, 1.0]], reward: 25 },
  { groups: [['grunt', 8, 0.9], ['runner', 3, 0.7]], reward: 26 },
  { groups: [['runner', 8, 0.65]], reward: 27 },
  { groups: [['grunt', 10, 0.8], ['brute', 2, 1.6]], reward: 30 },
  { groups: [['flyer', 6, 0.9], ['grunt', 5, 0.9]], reward: 32, note: 'Air incoming' },
  { groups: [['brute', 4, 1.3]], reward: 32 },
  { groups: [['runner', 12, 0.45], ['flyer', 4, 1.0]], reward: 34 },
  { groups: [['shield', 2, 2.4], ['grunt', 10, 0.7]], reward: 36, note: 'Armour!' },
  { groups: [['splitter', 4, 1.4], ['runner', 6, 0.7]], reward: 36 },
  { groups: [['boss', 1, 1]], reward: 60, note: '★ Warlord' },
  { groups: [['flyer', 10, 0.55], ['runner', 10, 0.5]], reward: 40 },
  { groups: [['healer', 2, 2.0], ['brute', 6, 1.0]], reward: 40 },
  { groups: [['shield', 4, 1.5], ['splitter', 4, 1.2]], reward: 42 },
  { groups: [['runner', 18, 0.35]], reward: 42 },
  { groups: [['boss', 2, 4.0], ['grunt', 12, 0.6]], reward: 70 },
  { groups: [['flyer', 14, 0.45], ['healer', 2, 1.6]], reward: 46 },
  { groups: [['shield', 5, 1.2], ['brute', 8, 0.8]], reward: 46 },
  { groups: [['splitter', 8, 0.9], ['healer', 3, 1.4]], reward: 48 },
  { groups: [['runner', 22, 0.3], ['flyer', 8, 0.6]], reward: 50 },
  { groups: [['boss', 2, 3.0], ['shield', 6, 1.2]], reward: 80, note: '★ Warlord x2' },
  { groups: [['brute', 12, 0.7], ['healer', 4, 1.2]], reward: 52 },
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
export const START_GOLD_COOP = 260;
export const START_GOLD_VERSUS = 220;
export const START_LIVES = 20;

// ---- shop / ui helpers ----------------------------------------------------
export const TOWER_ORDER_UI = TOWER_ORDER;
