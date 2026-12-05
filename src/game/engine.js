import {
  TILE, MAP, MAPS, mapByKey, COLS, ROWS, PATH, AIR_PATH, PATH_TILES, isBuildable,
  TOWERS, UPGRADE_COST, ENEMIES, WAVES, RAID_SENDERS,
  START_GOLD_COOP, START_GOLD_VERSUS, START_LIVES, TOWER_ALIASES,
  CHARMS, charmPrice, DIFFICULTIES, RAPID_FIRE_RESIST
} from '../config.js';
import {
  Tower, Enemy, Particles, SparkBeam, RailBeam, CryoCrystal, BlastShell, ToxGlob
} from './entities.js';
import { getTowerSkin } from '../sprites/atlas.js';
import { POWERS, blankPowerState, tickPowers, startCooldown, empTargets, bountyFor } from '../powers.js';
import { CARDS, collectPerks, isBossWave, PUDDLE_RADIUS, PUDDLE_DPS, draftFor } from '../draft.js';
import { dailyMultipliers } from '../daily.js';
import { ATTACKS, applyAttack } from '../attacks.js';

const SKIN_TRAIL = {
  gold: '#ffd98a',
  dragon: '#6ee7b7',
  void: '#c4b5fd'
};

let uid = 1;
const nextId = () => uid++;

const tileCenter = (tx, ty) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });

function buildPathTiles(pts) {
  const out = [];
  for (const [x, y] of pts) out.push(tileCenter(x, y));
  return out;
}

const pathCache = new Map();
function pathsFor(map) {
  let p = pathCache.get(map.key);
  if (!p) {
    const ground = buildPathTiles(map.path);
    const air = buildPathTiles(map.air);
    p = { ground, air, groundLen: pathLength(ground), airLen: pathLength(air) };
    pathCache.set(map.key, p);
  }
  return p;
}
const activePath = () => pathsFor(MAP.current);
const mapOf = g => (g && g.map) || MAP.current;


function pathLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

function pointAt(pts, dist) {
  let d = dist;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (d <= seg) {
      const t = d / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    d -= seg;
  }
  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y };
}



const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
// stereo position of a board event, so sounds track the action left-to-right
const SfxPan = (x, width) => (width ? Math.max(-1, Math.min(1, (x / width) * 2 - 1)) * 0.55 : 0);
const T = TILE * TILE;

export class Game {
  constructor(opts = {}) {
    this.mode = opts.mode === 'versus' ? 'versus' : mode_(opts.mode);
    // admin cheats: godMode makes the keep invulnerable, infiniteGold means
    // nothing is ever charged (sums stay normal so leaderboards stay honest)
    this.godMode = !!opts.godMode;
    this.infiniteGold = !!opts.infiniteGold;
    this.difficulty = DIFFICULTIES[opts.difficulty] || DIFFICULTIES.medium;
    this.diff = this.difficulty;             // shorthand used by the formulas
    this.map = mapByKey(opts.map) || MAP.current;
    MAP.current = this.map;   // renderer + build checks read through this
    this.paths = pathsFor(this.map);
    this.gold = Math.round((this.mode === 'coop' ? START_GOLD_COOP : START_GOLD_VERSUS) * this.diff.gold);
    this.startLives = this.diff.lives;
    this.lives = this.diff.lives;
    this.wave = 0;
    this.waveState = 'prep';
    this.countdown = 14;
    this.time = 0;
    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.effects = [];
    this.queue = [];
    this.spawnTimer = 0;
    this.gameOver = false;
    this.won = false;
    this.kills = 0;
    this.goldEarned = 0;
    this.leaks = 0;
    this.log = [];
    this.particles = new Particles();
    this.raidQueue = [];
    this.pendingRaids = [];
    this.rival = null;
    this.invasion = null; // versus: fires when player can afford raids
    this.interest = 0;
    this.charms = new Set();   // charm keys bought this run
    this.gameOverReason = '';
    // ---- arcade juice / combat state (read by the renderer + sfx) ----------
    this.shake = 0;            // decays every tick; renderer offsets the board
    this.combo = { shatters: 0, chain: 0, lastKill: -9, best: 0 };
    this.stunT = 0;            // board-wide tower stun from a Disruptor
    this.sfxQueue = [];        // drained by main.js so the engine stays pure
    this.lastWaveNote = '';

    // ---- expansion pack ---------------------------------------------------
    // Commander powers: `left` is seconds of cooldown remaining per key.
    this.powers = blankPowerState();
    // Roguelike draft: cards taken this run, and the offer waiting to be picked.
    this.cards = [];
    this.perks = collectPerks([]);
    this.draft = null;          // { wave, offer: [keys] } while the game is paused
    this.draftDelay = 0;
    // Daily mutator challenge: null for an ordinary run.
    this.daily = opts.daily || null;
    const dm = dailyMultipliers(this.daily);
    this.dailyFx = this.daily ? dm : null;
    // 1v1 send-a-wave: bonus income per wave, and a fog timer that hides the grid.
    this.income = 0;
    this.fogT = 0;
    this.attackLog = [];
    // relic overcharge pad, and PARTY MODE (a cosmetic swap of the enemy art)
    this.puddles = [];          // thermite plasma left by BLAST impacts
    this.pad = null;            // { x, y } in tiles once the relic is claimed
    this.relic = null;          // { x, y, hits, found } — set by main.js
    this.party = !!opts.party;

    if (this.daily) {
      if (dm.lives) { this.lives = dm.lives; this.startLives = dm.lives; }
      if (dm.prepTime != null) this.countdown = dm.prepTime;
    }
    this.rng = opts.rng || Math.random;
    this.runSeed = Number(opts.seed) || Math.floor(Math.random() * 1e9);
    this.startedAt = this.startedAt || Date.now();
  }

  post(kind, text, x, y) {
    this.effects.push({ id: nextId(), kind, text, x, y, life: kind === 'float' ? 1.0 : 0.35, maxLife: 1.0 });
  }

  // the engine never touches Audio directly: it queues events and main.js
  // plays them, so a headless test can run a whole wave silently
  cue(name, opts = {}) {
    if (this.sfxQueue.length < 24) this.sfxQueue.push({ name, ...opts });
  }

  addShake(n) { this.shake = Math.min(14, this.shake + n); }

  // skins repaint projectiles without touching the damage model
  skinColor(fallback) {
    const t = SKIN_TRAIL[getTowerSkin()];
    return t || fallback;
  }

  // ---- economy / building -------------------------------------------------
  canAfford(n) { return this.infiniteGold || this.gold >= n; }

  // ---- charms ------------------------------------------------------------
  charm(key) {
    return this.charms.has(key) ? (CHARMS[key]?.fx || {}) : {};
  }

  hasCharm(key) { return this.charms.has(key); }

  buyCharm(key) {
    const def = CHARMS[key];
    if (!def) return { ok: false, msg: 'Unknown charm' };
    if (this.charms.has(key)) return { ok: false, msg: 'Already owned' };
    const price = charmPrice(key, Math.max(1, this.wave));
    if (!this.canAfford(price)) return { ok: false, msg: 'Not enough gold' };
    this.charge(price);
    this.goldSpent = (this.goldSpent || 0) + price;
    this.charms.add(key);
    if (key === 'keystone') this.lives = Math.min(def.maxLife ?? 20, this.lives + 2);
    this.post('banner', def.name + ' acquired', 11 * TILE, 6 * TILE);
    return { ok: true, price };
  }

  // single choke point for spending so a cheat flag can't be bypassed
  charge(n) {
    if (!this.infiniteGold) this.gold -= n;
    return true;
  }

  // ---- commander powers ---------------------------------------------------
  // The cooldown lives in the engine (not the DOM) so a pause, a reload or a
  // guest mirror all see the same numbers.
  powerReduction() { return this.perks?.cooldown || 0; }

  canCast(key) {
    if (this.gameOver) return false;
    if (this.draft) return false;               // the draft already paused us
    return !!POWERS[key] && (Number(this.powers.left[key]) || 0) <= 0;
  }

  /**
   * Fire a power. `at` is {x, y} in board pixels for targeted powers and is
   * ignored for the two global ones. Returns { ok, msg } so the UI can react.
   */
  castPower(key, at) {
    const def = POWERS[key];
    if (!def) return { ok: false, msg: 'Unknown power' };
    if (!this.canCast(key)) return { ok: false, msg: 'Recharging' };

    if (def.target) {
      const x = Number(at?.x), y = Number(at?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, msg: 'Pick a spot on the track' };
      const hit = empTargets(this.enemies, x, y, def.radius);
      for (const e of hit) {
        e.stun = Math.max(e.stun || 0, def.stun);
        if (e.bubble > 0) {
          e.bubble = 0;
          e.bubbleBreak = 0.45;
          this.particles.spawn('shard', e.x, e.y, { count: 10, speed: 190, life: 0.4, size: 9 });
        }
      }
      this.effects.push({ id: nextId(), kind: 'shockwave', x, y, r: def.radius * TILE, life: 0.6, maxLife: 0.6 });
      this.particles.spawn('spark', x, y, { count: 30, speed: 320, life: 0.6, size: 13 });
      this.addShake(5);
      this.cue('shatter');
      this.post('banner', 'ORBITAL EMP — ' + hit.length + ' stunned', x, y - 24);
    } else if (key === 'overclock') {
      this.powers.buffs.overclock = def.duration;
      this.effects.push({ id: nextId(), kind: 'overclock', x: 0, y: 0, life: def.duration, maxLife: def.duration });
      for (const t of this.towers) t.overclock = def.duration;
      this.cue('chime');
      this.post('banner', 'OVERCLOCK SURGE', 11 * TILE, 5 * TILE);
    } else if (key === 'scrap') {
      this.powers.buffs.scrap = def.duration;
      this.cue('coin');
      this.post('banner', 'SCRAP MAGNET +35%', 11 * TILE, 5 * TILE);
    }
    startCooldown(this.powers, key, this.powerReduction());
    return { ok: true, def };
  }

  // ---- roguelike draft ----------------------------------------------------
  // A boss death pauses the run and offers three cards. `draft` is the pause:
  // tick() refuses to advance while it is set, so the pick is never a race.
  openDraft(wave = this.wave) {
    const offer = draftFor(wave, this.runSeed, this.cards);
    if (!offer.length) return null;
    this.draft = { wave, offer, openedAt: this.time };
    this.cue('chime');
    this.post('banner', '★ BOSS DRAFT — choose a card', 11 * TILE, 4 * TILE);
    return this.draft;
  }

  takeCard(key) {
    if (!this.draft) return { ok: false, msg: 'No draft open' };
    if (!this.draft.offer.includes(key)) return { ok: false, msg: 'Not on offer' };
    this.cards.push(key);
    this.perks = collectPerks(this.cards);
    this.powers.buffs.overclock = 0;   // keep the run honest: no re-buffing mid-draft
    this.draft = null;
    this.post('banner', 'CARD: ' + key.toUpperCase(), 11 * TILE, 5 * TILE);
    this.cue('chime');
    return { ok: true, cards: [...this.cards] };
  }

  // ---- relic overcharge pad ----------------------------------------------
  claimPad(x, y) {
    this.pad = { x, y };
    this.post('banner', 'RELIC PAD — +25% range & damage nearby', x * TILE, y * TILE);
    return this.pad;
  }

  /** +25% range and damage for towers within the pad's radius. */
  padBonus(t) {
    if (!this.pad || !t) return 1;
    const px = this.pad.x * TILE + TILE / 2, py = this.pad.y * TILE + TILE / 2;
    // a Tower keeps tile coords in x/y and its pixel centre in px/py; a plain
    // {x,y} from a test is treated as a pixel position. Mixing the two would
    // silently disable the pad.
    const tx = Number.isFinite(t.px) ? t.px : t.x * TILE + TILE / 2;
    const ty = Number.isFinite(t.py) ? t.py : t.y * TILE + TILE / 2;
    return dist2({ x: tx, y: ty }, { x: px, y: py }) <= (3 * TILE) ** 2 ? 1.25 : 1;
  }

  // ---- send-a-wave (1v1) --------------------------------------------------
  addIncome(n) {
    const v = Math.max(0, Math.floor(Number(n) || 0));
    this.income = Math.min(400, (this.income || 0) + v);
    return this.income;
  }

  /** A received attack: pendingRaids entries plus any fog. */
  receiveAttack(kind) {
    const res = applyAttack(this, kind);
    if (res.ok) this.attackLog.push({ kind, at: this.time });
    return res;
  }

  build(x, y, type) {
    type = TOWER_ALIASES[type] || type;
    const def = TOWERS[type];
    if (!def) return { ok: false, msg: 'Unknown tower' };
    if (!isBuildable(x, y)) return { ok: false, msg: 'Cannot build there' };
    if (this.towers.some(t => t.x === x && t.y === y)) return { ok: false, msg: 'Tile occupied' };
    const price = Math.round(def.cost * (this.dailyFx?.buildCost || 1));
    if (!this.canAfford(price)) return { ok: false, msg: 'Not enough gold' };
    this.charge(price);
    const c = tileCenter(x, y);
    this.towers.push(new Tower({ id: nextId(), x, y, type, level: 0 }));
    this.post('ring', null, c.x, c.y);
    this.particles.spawn('spark', c.x, c.y, { count: 14, speed: 130, life: 0.45, size: 9 });
    return { ok: true };
  }

  upgrade(id) {
    const t = this.towers.find(o => o.id === id);
    if (!t) return { ok: false, msg: 'No tower' };
    if (t.level >= 2) return { ok: false, msg: 'Max level' };
    const cost = Math.round(UPGRADE_COST[t.type] * (t.level === 0 ? 1 : 1.7));
    if (!this.canAfford(cost)) return { ok: false, msg: 'Not enough gold' };
    this.charge(cost);
    t.spent += cost;
    t.level++;
    this.post('ring', null, t.px, t.py);
    return { ok: true };
  }

  // ---- merging -----------------------------------------------------------
  // Only towers that are adjacent, identical in type and level can merge. The
  // result inherits the total spend (so selling is fair) and gains a tier.
  mergeCandidates(a, b) {
    if (!a || !b || a.id === b.id) return { ok: false, msg: 'Pick two towers' };
    if (a.type !== b.type) return { ok: false, msg: 'Towers must match' };
    if (a.level !== b.level) return { ok: false, msg: 'Same level required' };
    if (a.oc || b.oc) return { ok: false, msg: 'Already overcharged' };
    const adjacent = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
    if (!adjacent) return { ok: false, msg: 'Must be side by side' };
    return { ok: true };
  }

  merge(idA, idB) {
    const a = this.towers.find(t => t.id === idA);
    const b = this.towers.find(t => t.id === idB);
    const check = this.mergeCandidates(a, b);
    if (!check.ok) return check;
    const idx = this.towers.indexOf(b);
    a.oc = (a.oc || 0) + 1;
    a.spent += b.spent;
    a.level = Math.min(2, a.level);
    a.mergePop = 0.6;
    this.towers.splice(idx, 1);
    this.effects.push({ id: nextId(), kind: 'ring', x: a.px, y: a.py, life: 0.5, maxLife: 0.5 });
    this.particles.spawn('spark', a.px, a.py, { count: 22, speed: 210, life: 0.5, size: 12 });
    this.cue('merge');
    this.post('banner', 'OVERCHARGED ' + TOWERS[a.type].name, a.px, a.py - 26);
    return { ok: true, tower: a };
  }

  // merge target for a tower: the nearest side-by-side identical neighbour
  mergePartner(t) {
    if (!t) return null;
    return this.towers.find(o => o.id !== t.id && o.type === t.type &&
      o.level === t.level && !o.oc &&
      Math.abs(o.x - t.x) + Math.abs(o.y - t.y) === 1) || null;
  }

  sell(id) {
    const i = this.towers.findIndex(o => o.id === id);
    if (i < 0) return { ok: false, msg: 'No tower' };
    const t = this.towers[i];
    const refund = Math.floor(t.spent * (this.charm('anvil').sellRefund || 0.65));
    this.gold += refund;
    this.towers.splice(i, 1);
    this.post('float', '+' + refund, t.px, t.py);
    return { ok: true };
  }

  sellValue(id) {
    const t = this.towers.find(o => o.id === id);
    return t ? Math.floor(t.spent * 0.65) : 0;
  }

  upgradeCost(id) {
    const t = this.towers.find(o => o.id === id);
    if (!t || t.level >= 2) return null;
    return Math.round(UPGRADE_COST[t.type] * (t.level === 0 ? 1 : 1.7));
  }

  // ---- waves --------------------------------------------------------------
  startWave(manual = true) {
    if (this.gameOver || this.waveState === 'running') return { ok: false };
    if (manual && this.waveState === 'prep') {
      // early call bonus: extra gold for the unused prep time
      const bonus = Math.floor(this.countdown * (this.diff.earlyBonus || 2.2));
      if (bonus > 0) {
        this.gold += bonus;
        this.goldEarned += bonus;
        this.post('float', 'Early call +' + bonus, 8 * TILE, 12 * TILE);
      }
    }
    this.wave++;
    const mend = this.charm('keystone').lifePerWave || 0;
    if (mend) this.lives = Math.min(CHARMS.keystone.maxLife ?? 20, this.lives + mend);
    this.waveState = 'running';
    this.countdown = 0;
    const pool = [];
    if (this.pendingRaids.length) {
      for (const r of this.pendingRaids) {
        const spec = RAID_SENDERS[r.kind];
        if (spec) for (const g of spec.groups) pool.push({ type: g[0], count: g[1], gap: g[2] });
      }
      this.pendingRaids = [];
    }
    const w = WAVES[Math.min(this.wave - 1, WAVES.length - 1)];
    const scale = this.wave > WAVES.length ? 1 + (this.wave - WAVES.length) * 0.28 : 1;
    this.spawnQueue = [];
    // interleave groups
    const qs = w.groups.map(g => ({ type: g[0], left: g[1], gap: g[2], t: 0 }));
    for (const r of pool) qs.push({ type: r.type, left: r.count, gap: r.gap, t: 0 });
    qs.forEach(q => { q.t = Math.random() * 0.5; });
    this.queues = qs;
    this.spawnQueue = qs;
    this.waveHpScale = scale;
    this.lastWaveNote = w.note || '';
    this.cue('alarm');
    this.post('banner', 'Wave ' + this.wave, 11 * TILE, 5 * TILE);
    if (w.note) this.post('note', w.note, 11 * TILE, 6.4 * TILE);
    return { ok: true };
  }

  spawn(type, bossScale = 1) {
    const def = ENEMIES[type];
    if (!def) return;
    const flying = !!def.flying;
    const { ground, air, groundLen, airLen } = this.paths;
    const pts = flying ? air : ground;
    const scale = this.waveHpScale || 1;
    const hp = Math.round(def.hp * (this.wave > 1 ? 1 + (this.wave - 1) * 0.066 : 1) * scale * this.diff.hp);
    const e = new Enemy({
      id: nextId(), type, flying,
      dist: 0, hp, maxHp: hp,
      speed: def.speed * TILE * 0.62 * (1 + Math.min(0.14, this.wave * 0.004)) * this.diff.speed,
      armor: def.armor, baseArmor: def.armor,
      baseSpeed: def.speed * TILE * 0.62 * this.diff.speed,
      size: def.size, color: def.color, name: def.name,
      x: pts[0].x, y: pts[0].y,
      pathLen: flying ? airLen : groundLen,
      boss: !!def.boss,
      mech: def.mech || null,
      // a Shieldbearer starts with one energy bubble that eats a heavy hit
      bubble: def.mech?.shieldBubble ? 1 : (type === 'shield' ? 1 : 0),
      enraged: false,
      stun: 0, freezeT: 0,
      // daily IRON CURTAIN adds armour to every enemy
      armor: def.armor + (this.dailyFx?.armor || 0)
    });
    this.enemies.push(e);
  }

  // ---- tick ---------------------------------------------------------------
  tick(dt) {
    if (this.gameOver) return;
    // A draft card is a hard pause: nothing advances while the player chooses,
    // so a wave cannot creep toward the core behind the card overlay.
    if (this.draft) return;
    this.time += dt;
    if (this.stunT > 0) this.stunT = Math.max(0, this.stunT - dt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 26);
    if (this.fogT > 0) this.fogT = Math.max(0, this.fogT - dt);
    tickPowers(this.powers, dt);
    // a draft queued by a boss death opens once the board has settled
    if (this.draftDelay > 0) {
      this.draftDelay = Math.max(0, this.draftDelay - dt);
      if (this.draftDelay === 0) this.openDraft(this.draftWave || this.wave);
    }
    for (const t of this.towers) if (t.overclock > 0) t.overclock = Math.max(0, t.overclock - dt);
    this.updatePuddles(dt);

    if (this.waveState === 'prep') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.startWave(false);
    }

    // spawn from queues
    if (this.waveState === 'running') {
      let alive = false;
      for (const q of this.queues || []) {
        if (q.left <= 0) continue;
        alive = true;
        q.t -= dt;
        if (q.t <= 0) {
          this.spawn(q.type);
          q.left--;
          q.t = q.gap;
        }
      }
      if (!alive && this.enemies.length === 0) this.endWave();
    }

    this.updateEnemies(dt);
    this.updateTowers(dt);
    this.updateProjectiles(dt);
    this.particles.update(dt);
    for (const t of this.towers) t.update(dt, this);

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.life <= 0) this.effects.splice(i, 1);
    }
  }

  endWave() {
    const w = WAVES[Math.min(this.wave - 1, WAVES.length - 1)];
    const dailyReward = this.dailyFx?.waveReward || 1;
    const reward = Math.round((w.reward || 30) * (this.wave > WAVES.length ? 1.3 : 1) * 1.35 * this.diff.waveReward * dailyReward);
    this.gold += reward;
    this.goldEarned += reward;
    // versus: every wave pays the income bought with Send-a-Wave
    if (this.income > 0) {
      this.gold += this.income;
      this.goldEarned += this.income;
      this.post('float', '+' + this.income + 'g income', 8 * TILE, 11 * TILE);
    }
    // interest: 5% of bank, cap 40 — rewards saving
    const rate = this.charm('coffer').interest || 0.06;
    const cap = this.charm('coffer').interestCap || 55;
    const interest = Math.min(cap, Math.floor(this.gold * rate));
    this.gold += interest;
    this.goldEarned += interest;
    this.interest = interest;
    this.waveState = 'prep';
    this.countdown = 16;
    this.cue('chime');
    this.combo.chain = 0;
    this.post('banner', 'Wave cleared  +' + reward + 'g  +' + interest + 'g interest', 11 * TILE, 6 * TILE);
    if (this.wave >= WAVES.length) {
      this.won = true;
      this.gameOver = true;
      this.gameOverReason = 'You held the keep. Victory!';
    }
    this.queues = [];
  }

  updateEnemies(dt) {
    const dmgTaken = [];
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];

      // status
      if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowAmt = 0; }
      if (e.poisonT > 0) {
        e.poisonT -= dt;
        const p = e.poisonDps * dt;
        e.hp -= p;
        if (e.hp <= 0) { this.killEnemy(i, true); continue; }
      }
      e.updateSprite(dt);

      // healer aura
      if (ENEMIES[e.type].aura) {
        const a = ENEMIES[e.type].aura;
        const r2 = (a.radius * TILE) ** 2;
        for (const o of this.enemies) {
          if (o === e || o.hp >= o.maxHp) continue;
          if (dist2(o, e) <= r2) {
            o.hp = Math.min(o.maxHp, o.hp + a.heal * dt);
            o.healPulse = 0.3;
          }
        }
      }

      const mech = e.mech;
      if (mech) {
        // EMP DISRUPTOR: a purple pulse that stuns every tower in range
        if (mech.empEvery) {
          e.empT = (e.empT ?? (mech.empEvery * 0.6)) - dt;
          if (e.empT <= 0) {
            e.empT = mech.empEvery;
            e.empPulse = 0.45;
            const r = mech.empRadius * TILE;
            let hit = 0;
            for (const t of this.towers) {
              if (dist2(t, e) <= r * r) { t.stun = Math.max(t.stun || 0, mech.empStun); hit++; }
            }
            this.effects.push({ id: nextId(), kind: 'emp', x: e.x, y: e.y, r: mech.empRadius * TILE, life: 0.45, maxLife: 0.45 });
            this.cue('alarm', { gain: 0.5 });
            if (hit) this.post('float', 'EMP!', e.x, e.y - 18);
          }
        }
        if (e.empPulse > 0) e.empPulse = Math.max(0, e.empPulse - dt);

        // MEDIC DRONE: heals the pack until it dies
        if (mech.tetherHeal) {
          const r2 = (mech.tetherRadius * TILE) ** 2;
          for (const o of this.enemies) {
            if (o === e || o.hp >= o.maxHp) continue;
            if (dist2(o, e) <= r2) {
              o.hp = Math.min(o.maxHp, o.hp + o.maxHp * mech.tetherHeal * dt);
              o.healPulse = 0.3;
            }
          }
        }

        // PHASE RUNNER: one blink forward the first time it drops under 50%
        if (mech.blinkAt && !e.blinked && e.hp / e.maxHp < mech.blinkAt) {
          e.blinked = true;
          const jump = mech.blinkTiles * TILE;
          const before = { x: e.x, y: e.y };
          e.dist = Math.min(e.pathLen - 1, e.dist + jump);
          const { ground, air } = this.paths;
          const pos2 = pointAt(e.flying ? air : ground, e.dist);
          this.effects.push({ id: nextId(), kind: 'blink', x: before.x, y: before.y, x2: pos2.x, y2: pos2.y, life: 0.35, maxLife: 0.35 });
          this.particles.spawn('violet', pos2.x, pos2.y, { count: 14, speed: 190, life: 0.4, size: 11 });
          e.x = pos2.x; e.y = pos2.y;
          this.cue('rail', { gain: 0.35 });
        }

      }

      // ENRAGE: every boss flips at half health, specialists or not
      if (e.boss && !e.enraged && e.hp / e.maxHp < 0.5) {
        e.enraged = true;
        e.speed *= 1.35;
        this.addShake(4);
        this.cue('boom');
        this.post('banner', '★ ENRAGE — ' + e.name, e.x, e.y - 26);
        for (let i = 0; i < 3; i++) {
          this.spawn('runner', 1);
          const last = this.enemies[this.enemies.length - 1];
          if (last) {
            last.dist = Math.max(0, e.dist - 10 - i * 8);
            const pos = pointAt(this.paths.ground, last.dist);
            last.x = pos.x; last.y = pos.y;
          }
        }
      }

      // stunned (EMP) or frozen solid (Absolute Zero) enemies hold position
      if (e.stun > 0) e.stun = Math.max(0, e.stun - dt);
      if (e.freezeT > 0) e.freezeT = Math.max(0, e.freezeT - dt);
      const frozen = e.freezeT > 0;
      const speed = frozen ? 0 : e.speed * (1 - e.slowAmt) * (1 - (this.charm('hourglass').slowAll || 0));
      if (e.stun <= 0) e.dist += speed * dt;
      const { ground, air } = this.paths;
      const pts = e.flying ? air : ground;
      const pos = pointAt(pts, e.dist);
      e.x = pos.x; e.y = pos.y;

      if (e.dist >= e.pathLen) {
        const lives = ENEMIES[e.type].lives || 1;
        this.leaks++;
        this.enemies.splice(i, 1);
        this.post('ring', null, e.x, e.y);
        if (!this.godMode) {
          this.lives -= lives;
          if (this.lives <= 0) {
            this.lives = 0;
            this.gameOver = true;
            this.gameOverReason = 'The keep has fallen.';
          }
        }
      }
    }
  }

  supportBonus(t) {
    let dmg = 0, range = 0;
    for (const o of this.towers) {
      const def = TOWERS[o.type];
      if (!def.support) continue;
      const r = def.support.radius * TILE * (1 + o.level * 0.12);
      if (dist2(o, t) <= r * r) {
        dmg += def.support.dmg * (1 + o.level * 0.35);
        range += def.support.range * (1 + o.level * 0.3);
      }
    }
    return { dmg, range };
  }

  towerStats(t) {
    const def = TOWERS[t.type];
    const lv = def.levels[t.level];
    const sup = this.supportBonus(t);
    // each merge is +45% damage and +8% rate, stacking without a level cap
    const ocDmg = 1 + (t.oc || 0) * 0.45;
    const ocRate = 1 + (t.oc || 0) * 0.08;
    // ---- expansion multipliers (all default to 1 so an ordinary run is
    // bit-for-bit what it was before this feature existed) ----------------
    const daily = this.dailyFx;
    const dmgMult = (daily?.towerDmg || 1) * (daily?.baseDmg || 1) * this.padBonus(t);
    const rangeMult = daily?.range || 1;
    // Overclock: double rate while the buff is up
    const clock = (this.powers?.buffs?.overclock || 0) > 0 ? 2 : 1;
    return {
      type: t.type,
      dmg: lv.dmg * (1 + sup.dmg) * ocDmg * dmgMult,
      rate: lv.rate * ocRate * clock,
      crit: (this.powers?.buffs?.overclock || 0) > 0,
      range: (lv.range + sup.range) * TILE * rangeMult,
      splash: def.splash,
      chain: def.chain,
      slow: def.slow,
      slowTime: def.slowTime,
      dot: lv.dot || def.dot,
      dotTime: def.dotTime,
      pierceAll: def.pierceAll,
      air: def.air,
      ground: def.ground
    };
  }

  updateTowers(dt) {
    for (const t of this.towers) {
      if (t.stun > 0) continue;             // Disruptor EMP
      const st = this.towerStats(t);
      if (st.rate <= 0) continue;
      t.cd -= dt;
      const target = this.pickTarget(t, st);
      if (target && t.cd <= 0) {
        this.fire(t, st, target);
        t.cd = 1 / st.rate;
        t.recoil = 1;
      }
    }
  }

  pickTarget(t, st) {
    let best = null, bestD = -1;
    const r2 = st.range * st.range;
    for (const e of this.enemies) {
      if (e.flying && !st.air) continue;
      if (!e.flying && !st.ground) continue;
      if (dist2(e, { x: t.px, y: t.py }) > r2) continue;
      if (e.dist > bestD) { bestD = e.dist; best = e; }
    }
    return best;
  }

  fire(t, st, target) {
    const from = { x: t.px, y: t.py };
    const pan = SfxPan(t.px, this.map.width);
    if (t.type === 'blast') {
      this.projectiles.push(new BlastShell(from, { x: target.x, y: target.y }, st.dmg, st.splash * TILE, t.type));
      this.cue('boom', { gain: 0.55, pan });
      return;
    }
    if (t.type === 'chain') {
      this.cue('zap', { pan });
      const hits = [target];
      let cur = target;
      const chainLen = (st.chain || 0) + (this.perks?.chainBonus || 0);
      const bounce = 0.72 + (this.perks?.bounceBonus || 0);
      for (let i = 1; i < chainLen; i++) {
        let nxt = null, nd = Infinity;
        const lim = (1.9 * TILE) ** 2;
        for (const e of this.enemies) {
          if (hits.includes(e) || (e.flying && !st.air)) continue;
          if (dist2(e, cur) <= lim && dist2(e, cur) < nd) { nd = dist2(e, cur); nxt = e; }
        }
        if (!nxt) break;
        hits.push(nxt); cur = nxt;
      }
      let prev = from;
      for (let i = 0; i < hits.length; i++) {
        this.projectiles.push(new SparkBeam(prev, { x: hits[i].x, y: hits[i].y }, this.skinColor('#c4a6ff')));
        this.particles.spawn('spark', hits[i].x, hits[i].y, { count: 5, speed: 110, life: 0.3, size: 8 });
        prev = { x: hits[i].x, y: hits[i].y };
        this.damage(hits[i], st.dmg * (i === 0 ? 1 : bounce), { ...st, type: 'chain' }, true);
      }
      return;
    }
    if (t.type === 'cryo') {
      this.projectiles.push(new CryoCrystal(from, target, st.dmg, st));
      this.cue('freeze', { gain: 0.5, pan });
      return;
    }
    if (t.type === 'tox') {
      this.projectiles.push(new ToxGlob(from, target, st.dmg, st));
      this.cue('hit', { pan });
      return;
    }
    if (t.type === 'rail') {
      this.projectiles.push(new RailBeam(from, { x: target.x, y: target.y }));
      this.particles.spawn('violet', target.x, target.y, { count: 12, speed: 170, life: 0.4, size: 12 });
      this.post('flash', null, target.x, target.y);
      this.cue('rail', { pan });
      this.damage(target, st.dmg, st, false);
      return;
    }
    // spark — the bolt colour follows the equipped skin
    this.projectiles.push(new SparkBeam(from, { x: target.x, y: target.y }, this.skinColor('#6fe3ff')));
    this.particles.spawn('spark', target.x, target.y, { count: 4, speed: 90, life: 0.25, size: 7 });
    this.cue('zap', { pan, gain: 0.75 });
    this.damage(target, st.dmg, st, false);
  }

  // ---- impact hooks used by projectile classes ----
  onCryoImpact(shot) {
    const st = shot.st || { slow: 0.42, slowTime: 1.7 };
    for (const e of this.enemies) {
      if (dist2(e, shot) > (TILE * 0.85) ** 2) continue;
      this.damage(e, shot.dmg, { air: true, ground: true, type: 'cryo' }, true);
      e.slowAmt = Math.max(e.slowAmt, st.slow || 0.42);
      e.slowT = st.slowTime || 1.7;
      // ABSOLUTE ZERO: a chance to lock the target in ice entirely
      const chance = this.perks?.cryoFreeze || 0;
      if (chance > 0 && this.rng() < chance) {
        e.freezeT = Math.max(e.freezeT || 0, this.perks.freezeTime || 1.5);
        this.effects.push({ id: nextId(), kind: 'frozen', x: e.x, y: e.y, life: 0.5, maxLife: 0.5 });
        this.post('float', 'FROZEN', e.x, e.y - e.size - 10);
      }
    }
    this.particles.spawn('shard', shot.x, shot.y, { count: 14, speed: 170, life: 0.55, size: 11, gravity: 240 });
    this.effects.push({ id: nextId(), kind: 'frost', x: shot.x, y: shot.y, life: 0.4, maxLife: 0.4 });
  }

  onBlastImpact(shell) {
    this.splashDamage(shell.tx, shell.ty, shell.splash, shell.dmg, 'blast');
    this.particles.spawn('ember', shell.tx, shell.ty, { count: 18, speed: 210, life: 0.6, size: 15, gravity: 140 });
    this.particles.spawn('smoke', shell.tx, shell.ty, { count: 10, speed: 80, life: 0.9, size: 26, lift: 20 });
    this.effects.push({ id: nextId(), kind: 'fire', x: shell.tx, y: shell.ty, life: 0.35, maxLife: 0.35 });
    // THERMITE ROUNDS: leave a burning plasma puddle on the track
    const puddle = this.perks?.puddle || 0;
    if (puddle > 0) this.puddles.push({ x: shell.tx, y: shell.ty, life: puddle, maxLife: puddle, tick: 0 });
  }

  // Plasma puddles burn whatever walks through them, independent of towers.
  updatePuddles(dt) {
    if (!this.puddles || !this.puddles.length) return;
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const p = this.puddles[i];
      p.life -= dt;
      if (p.life <= 0) { this.puddles.splice(i, 1); continue; }
      p.tick -= dt;
      if (p.tick > 0) continue;
      p.tick = 0.25;
      const r2 = PUDDLE_RADIUS * PUDDLE_RADIUS;
      for (const e of [...this.enemies]) {
        if (e.flying) continue;
        if (dist2(e, p) > r2) continue;
        this.damage(e, PUDDLE_DPS * 0.25, { air: false, ground: true, type: 'thermite', pierceAll: false }, true);
      }
    }
  }

  onToxImpact(glob) {
    this.damage(glob.target, glob.dmg, { air: true, ground: true, type: 'tox' }, true);
    if (glob.target && !glob.target.dead) {
      glob.target.poisonT = (glob.st && glob.st.dotTime) || 3;
      glob.target.poisonDps = Math.max(glob.target.poisonDps, (glob.st && glob.st.dot) || 10);
    }
    this.particles.spawn('tox', glob.x, glob.y, { count: 10, speed: 110, life: 0.5, size: 10 });
  }

  // One choke point for every hit, so resistances, bubbles and the SHATTER
  // reaction can never be skipped by a new projectile type.
  //   st.type  which tower caused it (drives SHATTER + Juggernaut resistance)
  //   ignoreArmor  poison/true damage
  damage(e, amount, st, ignoreArmor) {
    if (!e || e.dead) return;
    const kind = st?.type || 'spark';
    // remembered so killEnemy can tell whether a RAIL shot landed the kill
    e.lastHitKind = kind;

    // SHIELDER bubble: the first heavy hit is absorbed outright
    if (e.bubble > 0 && amount >= 25) {
      e.bubble = 0;
      e.bubbleBreak = 0.45;
      this.effects.push({ id: nextId(), kind: 'bubble', x: e.x, y: e.y, r: e.size * 2.6, life: 0.4, maxLife: 0.4 });
      this.particles.spawn('shard', e.x, e.y, { count: 12, speed: 200, life: 0.4, size: 9 });
      this.cue('freeze', { gain: 0.5, pan: SfxPan(e.x, this.map.width) });
      this.post('float', 'BLOCKED', e.x, e.y - e.size - 10);
      return;
    }

    let dmg = amount;

    // SHATTER: a chilled target hit by RAIL or BLAST takes 2.5x
    const shatter = e.slowT > 0 && (kind === 'rail' || kind === 'blast');
    if (shatter) {
      dmg *= 2.5 * (this.dailyFx?.shatter || 1);
      e.shatterFlash = 0.35;
      this.combo.shatters++;
      this.combo.chain++;
      this.combo.best = Math.max(this.combo.best, this.combo.chain);
      this.particles.spawn('shard', e.x, e.y, { count: 18, speed: 250, life: 0.6, size: 12, gravity: 200 });
      this.effects.push({ id: nextId(), kind: 'shatter', x: e.x, y: e.y, life: 0.4, maxLife: 0.4 });
      this.cue('shatter', { pan: SfxPan(e.x, this.map.width) });
      this.post('shatterNum', 'SHATTER 2.5x!', e.x, e.y - e.size - 8);
      if (this.combo.chain > 0 && this.combo.chain % 5 === 0) this.cue('chime');
    } else if (!ignoreArmor && !st?.pierceAll) {
      const pen = this.charm('whetstone').armorPen || 0;
      dmg = Math.max(1, amount - Math.max(0, e.armor - pen));
    }

    // ARMOURED JUGGERNAUT: shrugs off rapid fire unless chilled or railed
    if (e.type === 'brute' && !shatter && kind !== 'rail' && kind !== 'cryo' && e.slowT <= 0) {
      dmg *= 1 - RAPID_FIRE_RESIST;
    }

    dmg = Math.max(0.5, dmg);
    e.hp -= dmg;
    e.hitFlash = 0.12;
    this.showDamage(e, dmg, { kind, shatter, crit: !!st?.crit });

    if (e.hp <= 0) {
      const i = this.enemies.indexOf(e);
      if (i >= 0) this.killEnemy(i, false);
    }
  }

  // floating damage numbers: merged when hits land on the same enemy quickly
  showDamage(e, dmg, { kind = 'spark', shatter = false, crit = false } = {}) {
    const amount = Math.round(dmg);
    if (amount < 1) return;
    const last = this.effects.filter(f => f.kind === 'dmg' && f.src === e.id).pop();
    if (last && last.life > last.maxLife - 0.18) {
      last.value += amount;
      last.text = '-' + last.value;
      last.life = last.maxLife;             // keep the newest hit on screen
      if (shatter) last.shatter = true;
      return;
    }
    const color = shatter ? '#9fe4ff' : kind === 'rail' ? '#ff9ad5' : kind === 'blast' ? '#ffb066'
      : kind === 'cryo' ? '#bfeaff' : kind === 'tox' ? '#a3e635' : '#e8f6ff';
    const spread = (Math.random() - 0.5) * 16;
    this.effects.push({
      id: nextId(), kind: 'dmg', src: e.id, value: amount,
      text: '-' + amount, x: e.x + spread, y: e.y - e.size - 4,
      life: 0.7, maxLife: 0.7, color, shatter, crit
    });
  }

  killEnemy(index, fromDot) {
    const e = this.enemies[index];
    if (!e) return;
    const def = ENEMIES[e.type];
    const scrape = (this.powers?.buffs?.scrap || 0) > 0 ? POWERS.scrap.bonus : 0;
    const bounty = bountyFor(e, {
      charm: this.charm('lodestone').bounty || 0,
      diff: this.diff.bounty,
      scrap: scrape,
      bountyHunter: this.perks?.railBounty || 0,
      killKind: e.lastHitKind || ''
    });
    this.gold += bounty;
    this.goldEarned += bounty;
    this.kills++;
    this.combo.lastKill = this.time;
    if (e.boss) {
      this.addShake(7);
      this.cue('boom');
      this.cue('chime');
      // Every fifth wave the boss drops a draft card. The delay lets the
      // death animation finish before the board freezes.
      if (isBossWave(this.wave) && !this.draft && this.draftDelay <= 0 && this.cards.length < 5) {
        this.draftDelay = 1.1;
        this.draftWave = this.wave;
      }
    } else {
      this.cue('hit', { gain: 0.4, pan: SfxPan(e.x, this.map.width) });
    }
    this.post('float', '+' + bounty, e.x, e.y - 10);
    this.effects.push({ id: nextId(), kind: 'burst', x: e.x, y: e.y, life: 0.35, maxLife: 0.35, color: e.color, size: e.size });
    this.particles.spawn(e.type === 'splitter' ? 'ember' : 'spark', e.x, e.y,
      { count: e.boss ? 26 : 12, speed: e.boss ? 240 : 150, life: 0.5, size: e.boss ? 16 : 10 });
    this.enemies.splice(index, 1);

    if (def.splits) {
      for (let i = 0; i < def.splits; i++) {
        const hp = Math.round(e.maxHp * 0.32);
        const mini = new Enemy({
          id: nextId(), type: 'spawnling', flying: false,
          dist: Math.max(0, e.dist - 6 + i * 12),
          hp, maxHp: hp, speed: e.speed * 1.15, armor: 0,
          baseSpeed: e.speed * 1.15,
          size: 8, color: '#ff8fa3', name: 'Spawnling', x: e.x, y: e.y,
          pathLen: this.paths.groundLen
        });
        this.enemies.push(mini);
      }
      this.particles.spawn('ember', e.x, e.y, { count: 16, speed: 200, life: 0.55, size: 12 });
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.dead) { this.projectiles.splice(i, 1); continue; }
      if (typeof p.update === 'function') p.update(dt, this);
      if (p.dead) this.projectiles.splice(i, 1);
    }
  }

  splashDamage(x, y, radius, dmg, kind = 'blast') {
    const r2 = radius * radius;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.flying) continue;
      if (dist2(e, { x, y }) <= r2) {
        this.damage(e, dmg, { pierceAll: false, type: kind }, false);
      }
    }
  }

  // ---- co-op gold transfers ----------------------------------------------
  // A teammate sends gold to the shared treasury. Only co-op allows it, there
  // is a per-wave budget, and the sender pays a 10% courier fee so a team
  // can't shuffle gold around for free.
  sendGold(amount, to = 'team') {
    const n = Math.floor(Number(amount) || 0);
    if (this.mode !== 'coop' && this.mode !== 'solo') return { ok: false, msg: 'Gold sending is a co-op feature' };
    if (n < 10) return { ok: false, msg: 'Send at least 10 gold' };
    if (n > 300) return { ok: false, msg: 'Send at most 300 gold at once' };
    if (!this.canAfford(n)) return { ok: false, msg: 'Not enough gold' };
    const fee = Math.max(1, Math.round(n * 0.10));
    const sent = Math.max(1, n - fee);
    this.charge(n);
    this.gold += sent;                       // coop: one shared treasury
    this.goldEarned += 0;                    // transfers are not income
    this.sentGold = (this.sentGold || 0) + n;
    this.post('float', `${to === 'team' ? 'Team' : to} +${sent}g`, 11 * TILE, 8 * TILE);
    this.cue('chime', { gain: 0.4 });
    return { ok: true, sent, fee };
  }

  // ---- raids (versus) -----------------------------------------------------
  sendRaid(kind) {
    const spec = RAID_SENDERS[kind];
    if (!spec) return { ok: false, msg: 'Unknown raid' };
    if (!this.canAfford(spec.cost)) return { ok: false, msg: 'Not enough gold' };
    this.charge(spec.cost);
    return { ok: true, kind };
  }

  receiveRaid(kind) {
    // a raid arrives over the network: an unknown kind would be queued and
    // then dereferenced (RAID_SENDERS[kind].groups) when it resolves
    if (!RAID_SENDERS[kind]) return { ok: false, msg: 'Unknown raid' };
    this.pendingRaids.push({ kind });
    this.post('banner', '⚔ Incoming raid: ' + (RAID_SENDERS[kind]?.label || kind), 11 * TILE, 3 * TILE);
  }

  // ---- snapshots ----------------------------------------------------------
  // ---- save / restore ------------------------------------------------------
  // A serialisable picture of the run, complete enough to resume mid-wave.
  serialize() {
    return {
      v: 1, mode: this.mode, map: this.map.key, difficulty: this.diff.key,
      startedAt: this.startedAt || Date.now(),
      gold: this.gold, goldEarned: this.goldEarned, lives: this.lives,
      wave: this.wave, waveState: this.waveState, countdown: this.countdown,
      kills: this.kills, leaks: this.leaks, time: this.time,
      towers: this.towers.map(t => ({ id: t.id, x: t.x, y: t.y, type: t.type, level: t.level, spent: t.spent })),
      charms: [...this.charms],
      cards: [...this.cards], income: this.income, runSeed: this.runSeed,
      daily: this.daily ? this.daily.date : null, pad: this.pad
    };
  }

  static fromSave(data) {
    const g = new Game({ mode: data.mode, map: data.map || MAP.current.key, difficulty: data.difficulty });
    // A save can outlive a build, be hand-edited, or be half-written when the
    // tab died. Coerce every number and fall back to the starting values, so a
    // damaged save resumes instead of producing NaN gold or negative lives.
    const num = (v, fallback = 0) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    g.gold = Math.max(0, num(data.gold, g.gold));
    g.goldEarned = Math.max(0, num(data.goldEarned, 0));
    g.lives = Math.max(1, num(data.lives, g.startLives || START_LIVES));
    g.wave = Math.max(0, Math.floor(num(data.wave, 0)));
    g.waveState = 'prep';
    g.countdown = 16;
    g.kills = Math.max(0, Math.floor(num(data.kills, 0)));
    g.leaks = Math.max(0, Math.floor(num(data.leaks, 0)));
    g.time = Math.max(0, num(data.time, 0));
    g.startedAt = num(data.startedAt, Date.now());
    for (const c of Array.isArray(data.charms) ? data.charms : []) {
      if (CHARMS[c]) g.charms.add(c);
    }
    // cards are re-validated: an unknown key would otherwise inject a perk
    for (const c of Array.isArray(data.cards) ? data.cards : []) {
      if (CARDS[c] && !g.cards.includes(c)) g.cards.push(c);
    }
    g.perks = collectPerks(g.cards);
    g.income = Math.max(0, Math.min(400, Math.floor(num(data.income, 0))));
    g.runSeed = Math.max(1, Math.floor(num(data.runSeed, g.runSeed)));
    if (data.pad && Number.isFinite(Number(data.pad.x)) && Number.isFinite(Number(data.pad.y))) {
      g.pad = { x: Math.floor(num(data.pad.x, 0)), y: Math.floor(num(data.pad.y, 0)) };
    }
    const towers = Array.isArray(data.towers) ? data.towers : [];
    for (const t of towers) {
      if (!t || typeof t !== 'object') continue;
      const type = TOWER_ALIASES[t.type] || t.type;
      const x = Math.floor(num(t.x, -1)), y = Math.floor(num(t.y, -1));
      if (!TOWERS[type] || x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      if (g.towers.some(o => o.x === x && o.y === y)) continue;   // one tower per tile
      const level = Math.min(2, Math.max(0, Math.floor(num(t.level, 0))));
      const tower = new Tower({ id: nextId(), x, y, type, level });
      tower.spent = Math.max(0, num(t.spent, 0));
      g.towers.push(tower);
    }
    // a resumed run continues in the prep phase of the wave it stopped on
    g.wave = Math.max(0, g.wave - (data.waveState === 'running' ? 1 : 0));
    return g;
  }

  snapshot() {
    return {
      gold: this.gold, lives: this.lives, wave: this.wave, waveState: this.waveState,
      countdown: Math.round(this.countdown * 10) / 10,
      towers: this.towers.map(t => [t.id, t.x, t.y, t.type, t.level]),
      enemies: this.enemies.map(e => [e.id, e.x, e.y, e.hp, e.maxHp, e.size, e.color, e.flying ? 1 : 0, e.slowAmt > 0 ? 1 : 0, e.poisonT > 0 ? 1 : 0, Math.round(e.dist)]),
      kills: this.kills, leaks: this.leaks, time: Math.round(this.time * 10) / 10,
      gameOver: this.gameOver, won: this.won, reason: this.gameOverReason,
      role: this.role || null, invasion: this.invasion || null,
      score: this.kills * 10 + Math.max(0, this.wave - 1) * 120 + Math.floor(this.goldEarned),
      income: this.income || 0
    };
  }
}

function mode_(m) { return m === 'coop' ? 'coop' : m === 'versus' ? 'versus' : 'solo'; }

function posAlongPath(flying, dist) {
  const { ground, air } = activePath();
  return pointAt(flying ? air : ground, dist);
}
function groundPath() { return activePath().ground; }

export { COLS, ROWS, PATH_TILES, TILE, RAID_SENDERS, posAlongPath, pointAt, groundPath };
