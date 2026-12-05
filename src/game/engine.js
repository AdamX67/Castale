import {
  TILE, MAP, MAPS, COLS, ROWS, PATH, AIR_PATH, PATH_TILES, isBuildable,
  TOWERS, UPGRADE_COST, ENEMIES, WAVES, RAID_SENDERS,
  START_GOLD_COOP, START_GOLD_VERSUS, START_LIVES, TOWER_ALIASES,
  CHARMS, charmPrice, DIFFICULTIES
} from '../config.js';
import {
  Tower, Enemy, Particles, SparkBeam, RailBeam, CryoCrystal, BlastShell, ToxGlob
} from './entities.js';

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
    this.map = MAPS[opts.map] || MAP.current;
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
  }

  post(kind, text, x, y) {
    this.effects.push({ id: nextId(), kind, text, x, y, life: kind === 'float' ? 1.0 : 0.35, maxLife: 1.0 });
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

  build(x, y, type) {
    type = TOWER_ALIASES[type] || type;
    const def = TOWERS[type];
    if (!def) return { ok: false, msg: 'Unknown tower' };
    if (!isBuildable(x, y)) return { ok: false, msg: 'Cannot build there' };
    if (this.towers.some(t => t.x === x && t.y === y)) return { ok: false, msg: 'Tile occupied' };
    if (!this.canAfford(def.cost)) return { ok: false, msg: 'Not enough gold' };
    this.charge(def.cost);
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
    this.post('banner', 'Wave ' + this.wave, 11 * TILE, 5 * TILE);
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
      boss: !!def.boss
    });
    this.enemies.push(e);
  }

  // ---- tick ---------------------------------------------------------------
  tick(dt) {
    if (this.gameOver) return;
    this.time += dt;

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
    const reward = Math.round((w.reward || 30) * (this.wave > WAVES.length ? 1.3 : 1) * 1.35 * this.diff.waveReward);
    this.gold += reward;
    this.goldEarned += reward;
    // interest: 5% of bank, cap 40 — rewards saving
    const rate = this.charm('coffer').interest || 0.06;
    const cap = this.charm('coffer').interestCap || 55;
    const interest = Math.min(cap, Math.floor(this.gold * rate));
    this.gold += interest;
    this.goldEarned += interest;
    this.interest = interest;
    this.waveState = 'prep';
    this.countdown = 16;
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

      const speed = e.speed * (1 - e.slowAmt) * (1 - (this.charm('hourglass').slowAll || 0));
      e.dist += speed * dt;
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
    return {
      dmg: lv.dmg * (1 + sup.dmg),
      rate: lv.rate,
      range: (lv.range + sup.range) * TILE,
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
    if (t.type === 'blast') {
      this.projectiles.push(new BlastShell(from, { x: target.x, y: target.y }, st.dmg, st.splash * TILE));
      return;
    }
    if (t.type === 'chain') {
      const hits = [target];
      let cur = target;
      for (let i = 1; i < st.chain; i++) {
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
        this.projectiles.push(new SparkBeam(prev, { x: hits[i].x, y: hits[i].y }, '#c4a6ff'));
        this.particles.spawn('spark', hits[i].x, hits[i].y, { count: 5, speed: 110, life: 0.3, size: 8 });
        prev = { x: hits[i].x, y: hits[i].y };
        this.damage(hits[i], st.dmg * (i === 0 ? 1 : 0.72), st, true);
      }
      return;
    }
    if (t.type === 'cryo') {
      this.projectiles.push(new CryoCrystal(from, target, st.dmg, st));
      return;
    }
    if (t.type === 'tox') {
      this.projectiles.push(new ToxGlob(from, target, st.dmg, st));
      return;
    }
    if (t.type === 'rail') {
      this.projectiles.push(new RailBeam(from, { x: target.x, y: target.y }));
      this.particles.spawn('violet', target.x, target.y, { count: 12, speed: 170, life: 0.4, size: 12 });
      this.post('flash', null, target.x, target.y);
      this.damage(target, st.dmg, st, false);
      return;
    }
    // spark
    this.projectiles.push(new SparkBeam(from, { x: target.x, y: target.y }, '#6fe3ff'));
    this.particles.spawn('spark', target.x, target.y, { count: 4, speed: 90, life: 0.25, size: 7 });
    this.damage(target, st.dmg, st, false);
  }

  // ---- impact hooks used by projectile classes ----
  onCryoImpact(shot) {
    const st = shot.st || { slow: 0.42, slowTime: 1.7 };
    for (const e of this.enemies) {
      if (dist2(e, shot) > (TILE * 0.85) ** 2) continue;
      this.damage(e, shot.dmg, { air: true, ground: true }, true);
      e.slowAmt = Math.max(e.slowAmt, st.slow || 0.42);
      e.slowT = st.slowTime || 1.7;
    }
    this.particles.spawn('shard', shot.x, shot.y, { count: 14, speed: 170, life: 0.55, size: 11, gravity: 240 });
    this.effects.push({ id: nextId(), kind: 'frost', x: shot.x, y: shot.y, life: 0.4, maxLife: 0.4 });
  }

  onBlastImpact(shell) {
    this.splashDamage(shell.tx, shell.ty, shell.splash, shell.dmg);
    this.particles.spawn('ember', shell.tx, shell.ty, { count: 18, speed: 210, life: 0.6, size: 15, gravity: 140 });
    this.particles.spawn('smoke', shell.tx, shell.ty, { count: 10, speed: 80, life: 0.9, size: 26, lift: 20 });
    this.effects.push({ id: nextId(), kind: 'fire', x: shell.tx, y: shell.ty, life: 0.35, maxLife: 0.35 });
  }

  onToxImpact(glob) {
    this.damage(glob.target, glob.dmg, { air: true, ground: true }, true);
    if (glob.target && !glob.target.dead) {
      glob.target.poisonT = (glob.st && glob.st.dotTime) || 3;
      glob.target.poisonDps = Math.max(glob.target.poisonDps, (glob.st && glob.st.dot) || 10);
    }
    this.particles.spawn('tox', glob.x, glob.y, { count: 10, speed: 110, life: 0.5, size: 10 });
  }

  damage(e, amount, st, ignoreArmor) {
    let dmg = amount;
    if (!ignoreArmor && !st?.pierceAll) {
      const pen = this.charm('whetstone').armorPen || 0;
      dmg = Math.max(1, amount - Math.max(0, e.armor - pen));
    }
    e.hp -= dmg;
    e.hitFlash = 0.12;
    if (e.hp <= 0) {
      const i = this.enemies.indexOf(e);
      if (i >= 0) this.killEnemy(i, false);
    }
  }

  killEnemy(index, fromDot) {
    const e = this.enemies[index];
    if (!e) return;
    const def = ENEMIES[e.type];
    const bounty = Math.round(def.gold * 1.25 * (1 + (this.charm('lodestone').bounty || 0)) * this.diff.bounty);
    this.gold += bounty;
    this.goldEarned += bounty;
    this.kills++;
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

  splashDamage(x, y, radius, dmg) {
    const r2 = radius * radius;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.flying) continue;
      if (dist2(e, { x, y }) <= r2) {
        this.damage(e, dmg, { pierceAll: false }, false);
      }
    }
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
      charms: [...this.charms]
    };
  }

  static fromSave(data) {
    const g = new Game({ mode: data.mode, map: data.map || MAP.current.key, difficulty: data.difficulty });
    g.gold = data.gold; g.goldEarned = data.goldEarned ?? 0; g.lives = data.lives;
    g.wave = data.wave ?? 0; g.waveState = data.waveState === 'running' ? 'prep' : (data.waveState || 'prep');
    g.countdown = data.waveState === 'running' ? 16 : (data.countdown ?? 16);
    g.kills = data.kills ?? 0; g.leaks = data.leaks ?? 0; g.time = data.time ?? 0;
    g.startedAt = data.startedAt;
    for (const c of data.charms || []) g.charms.add(c);
    for (const t of data.towers || []) {
      const tower = new Tower({ id: nextId(), x: t.x, y: t.y, type: t.type, level: t.level ?? 0 });
      tower.spent = t.spent ?? 0;
      g.towers.push(tower);
    }
    // a resumed run continues in the prep phase of the wave it stopped on
    g.wave = Math.max(0, g.wave - (data.waveState === 'running' ? 1 : 0));
    g.waveState = 'prep';
    g.countdown = 16;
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
      role: this.role || null, invasion: this.invasion || null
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
