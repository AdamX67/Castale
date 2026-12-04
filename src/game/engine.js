import {
  TILE, COLS, ROWS, PATH, AIR_PATH, PATH_TILES, isBuildable,
  TOWERS, UPGRADE_COST, ENEMIES, WAVES, RAID_SENDERS,
  START_GOLD_COOP, START_GOLD_VERSUS, START_LIVES, TOWER_ALIASES
} from '../config.js';

let uid = 1;
const nextId = () => uid++;

const tileCenter = (tx, ty) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });

function buildPathTiles(pts) {
  const out = [];
  for (const [x, y] of pts) out.push(tileCenter(x, y));
  return out;
}

const GROUND_PATH = buildPathTiles(PATH);
const AIR = buildPathTiles(AIR_PATH);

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

const GROUND_LEN = pathLength(GROUND_PATH);
const AIR_LEN = pathLength(AIR);

const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const T = TILE * TILE;

export class Game {
  constructor(opts = {}) {
    this.mode = opts.mode === 'versus' ? 'versus' : mode_(opts.mode);
    this.gold = this.mode === 'coop' ? START_GOLD_COOP : START_GOLD_VERSUS;
    this.lives = START_LIVES;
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
    this.raidQueue = [];
    this.pendingRaids = [];
    this.rival = null;
    this.invasion = null; // versus: fires when player can afford raids
    this.interest = 0;
    this.gameOverReason = '';
  }

  post(kind, text, x, y) {
    this.effects.push({ id: nextId(), kind, text, x, y, life: kind === 'float' ? 1.0 : 0.35, maxLife: 1.0 });
  }

  // ---- economy / building -------------------------------------------------
  canAfford(n) { return this.gold >= n; }

  build(x, y, type) {
    type = TOWER_ALIASES[type] || type;
    const def = TOWERS[type];
    if (!def) return { ok: false, msg: 'Unknown tower' };
    if (!isBuildable(x, y)) return { ok: false, msg: 'Cannot build there' };
    if (this.towers.some(t => t.x === x && t.y === y)) return { ok: false, msg: 'Tile occupied' };
    if (this.gold < def.cost) return { ok: false, msg: 'Not enough gold' };
    this.gold -= def.cost;
    const c = tileCenter(x, y);
    this.towers.push({
      id: nextId(), x, y, px: c.x, py: c.y, type, level: 0,
      cd: 0, angle: -Math.PI / 2, spent: def.cost
    });
    this.post('ring', null, c.x, c.y);
    return { ok: true };
  }

  upgrade(id) {
    const t = this.towers.find(o => o.id === id);
    if (!t) return { ok: false, msg: 'No tower' };
    if (t.level >= 2) return { ok: false, msg: 'Max level' };
    const cost = Math.round(UPGRADE_COST[t.type] * (t.level === 0 ? 1 : 1.7));
    if (this.gold < cost) return { ok: false, msg: 'Not enough gold' };
    this.gold -= cost;
    t.spent += cost;
    t.level++;
    this.post('ring', null, t.px, t.py);
    return { ok: true };
  }

  sell(id) {
    const i = this.towers.findIndex(o => o.id === id);
    if (i < 0) return { ok: false, msg: 'No tower' };
    const t = this.towers[i];
    const refund = Math.floor(t.spent * 0.65);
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
      const bonus = Math.floor(this.countdown * 2.2);
      if (bonus > 0) {
        this.gold += bonus;
        this.goldEarned += bonus;
        this.post('float', 'Early call +' + bonus, 8 * TILE, 12 * TILE);
      }
    }
    this.wave++;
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
    const pts = flying ? AIR : GROUND_PATH;
    const scale = this.waveHpScale || 1;
    const hp = Math.round(def.hp * (this.wave > 1 ? 1 + (this.wave - 1) * 0.066 : 1) * scale);
    const e = {
      id: nextId(), type, flying,
      dist: 0, hp, maxHp: hp,
      speed: def.speed * TILE * 0.62 * (1 + Math.min(0.14, this.wave * 0.004)),
      armor: def.armor, baseArmor: def.armor,
      baseSpeed: def.speed * TILE * 0.62,
      slowT: 0, slowAmt: 0,
      poisonT: 0, poisonDps: 0,
      size: def.size, color: def.color, name: def.name,
      x: pts[0].x, y: pts[0].y,
      pathLen: flying ? AIR_LEN : GROUND_LEN,
      hitFlash: 0, healPulse: 0, boss: !!def.boss
    };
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

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.life <= 0) this.effects.splice(i, 1);
    }
  }

  endWave() {
    const w = WAVES[Math.min(this.wave - 1, WAVES.length - 1)];
    const reward = Math.round((w.reward || 30) * (this.wave > WAVES.length ? 1.3 : 1) * 1.35);
    this.gold += reward;
    this.goldEarned += reward;
    // interest: 5% of bank, cap 40 — rewards saving
    const interest = Math.min(55, Math.floor(this.gold * 0.06));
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
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.healPulse > 0) e.healPulse -= dt;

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

      const speed = e.speed * (1 - e.slowAmt);
      e.dist += speed * dt;
      const pts = e.flying ? AIR : GROUND_PATH;
      const pos = pointAt(pts, e.dist);
      e.x = pos.x; e.y = pos.y;

      if (e.dist >= e.pathLen) {
        const lives = ENEMIES[e.type].lives || 1;
        this.lives -= lives;
        this.leaks++;
        this.enemies.splice(i, 1);
        this.post('ring', null, e.x, e.y);
        if (this.lives <= 0) {
          this.lives = 0;
          this.gameOver = true;
          this.gameOverReason = 'The keep has fallen.';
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
      if (target) {
        t.angle = Math.atan2(target.y - t.py, target.x - t.px);
        if (t.cd <= 0) {
          this.fire(t, st, target);
          t.cd = 1 / st.rate;
        }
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
    if (t.type === 'cannon') {
      this.projectiles.push({
        id: nextId(), kind: 'shell', x: t.px, y: t.py,
        tx: target.x, ty: target.y, speed: 620, dmg: st.dmg, splash: st.splash * TILE,
        life: 2
      });
      return;
    }
    if (t.type === 'tesla') {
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
      const points = [{ x: t.px, y: t.py }, ...hits.map(h => ({ x: h.x, y: h.y }))];
      for (let i = 0; i < hits.length; i++) {
        this.damage(hits[i], st.dmg * (i === 0 ? 1 : 0.72), st, true);
      }
      this.projectiles.push({ id: nextId(), kind: 'arc', points, life: 0.16, maxLife: 0.16 });
      return;
    }
    if (t.type === 'frost') {
      this.damage(target, st.dmg, st, true);
      target.slowAmt = Math.max(target.slowAmt, st.slow * (1 + t.level * 0.1));
      target.slowT = st.slowTime;
      this.projectiles.push({ id: nextId(), kind: 'tracer', x1: t.px, y1: t.py, x2: target.x, y2: target.y, life: 0.12, maxLife: 0.12, color: '#7fd6f0' });
      return;
    }
    if (t.type === 'venom') {
      this.damage(target, st.dmg, st, true);
      target.poisonT = st.dotTime;
      target.poisonDps = Math.max(target.poisonDps, st.dot);
      this.projectiles.push({ id: nextId(), kind: 'tracer', x1: t.px, y1: t.py, x2: target.x, y2: target.y, life: 0.12, maxLife: 0.12, color: '#a3e635' });
      return;
    }
    // arrow / sniper: instant tracer
    this.damage(target, st.dmg, st, false);
    this.projectiles.push({
      id: nextId(), kind: 'tracer', x1: t.px, y1: t.py, x2: target.x, y2: target.y,
      life: t.type === 'sniper' ? 0.22 : 0.1, maxLife: t.type === 'sniper' ? 0.22 : 0.1,
      color: t.type === 'sniper' ? '#ffd166' : '#d9f99d', thick: t.type === 'sniper'
    });
  }

  damage(e, amount, st, ignoreArmor) {
    let dmg = amount;
    if (!ignoreArmor && !st?.pierceAll) dmg = Math.max(1, amount - e.armor);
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
    const bounty = Math.round(def.gold * 1.25);
    this.gold += bounty;
    this.goldEarned += bounty;
    this.kills++;
    this.post('float', '+' + bounty, e.x, e.y - 10);
    this.effects.push({ id: nextId(), kind: 'burst', x: e.x, y: e.y, life: 0.35, maxLife: 0.35, color: e.color, size: e.size });
    this.enemies.splice(index, 1);

    if (def.splits) {
      for (let i = 0; i < def.splits; i++) {
        const hp = Math.round(e.maxHp * 0.32);
        this.enemies.push({
          id: nextId(), type: 'spawnling', flying: false,
          dist: Math.max(0, e.dist - 6 + i * 12),
          hp, maxHp: hp, speed: e.speed * 1.15, armor: 0,
          baseSpeed: e.speed * 1.15,
          slowT: 0, slowAmt: 0, poisonT: 0, poisonDps: 0,
          size: 7, color: '#e9d5ff', name: 'Spawnling', x: e.x, y: e.y,
          pathLen: GROUND_LEN, hitFlash: 0, healPulse: 0
        });
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.kind === 'shell') {
        const dx = p.tx - p.x, dy = p.ty - p.y;
        const d = Math.hypot(dx, dy);
        if (d < 8) {
          this.splashDamage(p.tx, p.ty, p.splash, p.dmg);
          this.effects.push({ id: nextId(), kind: 'burst', x: p.tx, y: p.ty, life: 0.3, maxLife: 0.3, color: '#fdba74', size: 18 });
          this.projectiles.splice(i, 1);
          continue;
        }
        const step = Math.min(d, p.speed * dt);
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
      }
      if (p.life <= 0) this.projectiles.splice(i, 1);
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
    if (this.gold < spec.cost) return { ok: false, msg: 'Not enough gold' };
    this.gold -= spec.cost;
    return { ok: true, kind };
  }

  receiveRaid(kind) {
    this.pendingRaids.push({ kind });
    this.post('banner', '⚔ Incoming raid: ' + (RAID_SENDERS[kind]?.label || kind), 11 * TILE, 3 * TILE);
  }

  // ---- snapshots ----------------------------------------------------------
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

function posAlongPath(flying, dist) { return pointAt(flying ? AIR : GROUND_PATH, dist); }

export { GROUND_PATH, AIR, GROUND_LEN, COLS, ROWS, PATH_TILES, TILE, RAID_SENDERS, posAlongPath, pointAt };
