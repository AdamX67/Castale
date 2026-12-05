// ---------------------------------------------------------------------------
// Tower / Enemy / Projectile classes. Each owns its sprite state and draws
// itself with additive blending, handling its own frame rate and rotation.
// ---------------------------------------------------------------------------
import { TOWERS, TILE, ENEMIES } from '../config.js';
import { CAPYBARA, PARTY_TRAILS } from '../secrets.js';
import {
  towerSprites, getTowerSkin, enemyFrames, ENEMY_FRAMES, hpBarSprite, cryoCrystalFrames,
  blastFireballFrames, particleSprite, pathPulseSprite, lockOverlaySprite,
  hexA, surface, ctx2d, bloom
} from '../sprites/atlas.js';

const TAU = Math.PI * 2;
const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI * 3) % TAU) - Math.PI;
  return a + d * t;
};

// ===========================================================================
// TOWER
// ===========================================================================
export class Tower {
  constructor({ id, x, y, type, level = 0 }) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.type = type;
    this.level = level;
    this.px = x * TILE + TILE / 2;
    this.py = y * TILE + TILE / 2;
    this.angle = -Math.PI / 2;
    this.cd = 0;
    this.spent = TOWERS[type]?.cost || 0;
    this.fps = 12;                  // turret idle animation rate
    this.frame = 0;
    this.animT = 0;
    this.recoil = 0;
    this.chargeT = 0;
    this.hovered = false;
    this.sprites = null;
    this._spriteKey = '';
  }

  get def() { return TOWERS[this.type]; }

  spritesFor() {
    const key = this.type + '-' + this.level + '-' + getTowerSkin();
    if (this._spriteKey !== key) {
      this.sprites = towerSprites(this.type, this.level);
      this._spriteKey = key;
    }
    return this.sprites;
  }

  update(dt, game) {
    this.animT += dt;
    this.frame = Math.floor(this.animT * this.fps) % 1000;
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 6);
    const target = game?.pickTarget?.(this, game.towerStats(this));
    if (target) {
      const want = Math.atan2(target.y - this.py, target.x - this.px);
      // smooth interpolation of the facing angle
      this.angle = lerpAngle(this.angle, want, Math.min(1, dt * 9));
    }
  }

  draw(ctx, game, dt = 0.016, hovered = false, selected = false) {
    const set = this.spritesFor();
    if (!set) return;
    const S = 132;
    const DRAW = TILE * 1.38;          // sprite art is 132px; fit it to the tile
    const half = DRAW / 2;
    const scale = DRAW / S;
    const pulse = 0.5 + 0.5 * Math.sin(this.animT * 3 + this.id);

    if (hovered || selected) this.drawRangeRing(ctx, game, selected);

    // ---- platform layer
    ctx.save();
    ctx.translate(this.px, this.py);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.22 + pulse * 0.10;
    ctx.drawImage(set.platformHalo, -half, -half, DRAW, DRAW);
    ctx.globalAlpha = 0.92;
    ctx.drawImage(set.platform, -half, -half, DRAW, DRAW);
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();

    // ---- turret layer (rotated, smooth)
    ctx.save();
    ctx.translate(this.px, this.py);
    ctx.rotate(this.angle);
    const kick = this.recoil * (DRAW / 33);
    ctx.translate(-kick, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.20 + pulse * 0.10;
    ctx.drawImage(set.turretHalo, -half, -half, DRAW, DRAW);
    ctx.globalAlpha = 1;
    ctx.drawImage(set.turret, -half, -half, DRAW, DRAW);
    ctx.globalCompositeOperation = 'source-over';

    // muzzle flash while firing cooldown is fresh
    if (this.cd > 0 && this.def.levels[0].rate > 0) {
      const f = Math.max(0, 1 - this.cd * this.def.levels[0].rate);
      if (f > 0.55) {
        const a = (f - 0.55) / 0.45;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.65;
        const m = DRAW;
        const g = ctx.createRadialGradient(m * 0.30, 0, 1, m * 0.34, 0, m * 0.20);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.4, hexA(this.def.color, 0.85));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(m * 0.32, 0, m * 0.20 * (0.6 + a), 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    ctx.restore();

    // ---- level pips
    ctx.save();
    ctx.translate(this.px, this.py);
    for (let i = 0; i <= this.level; i++) {
      ctx.beginPath();
      ctx.arc(-6 + i * 6, TILE * 0.42, 1.9, 0, TAU);
      ctx.fillStyle = i === this.level ? '#ffffff' : hexA(this.def.color, 0.75);
      ctx.fill();
    }
    ctx.restore();
  }

  drawRangeRing(ctx, game, selected) {
    const st = game ? game.towerStats(this) : { range: this.def.levels[this.level].range * TILE };
    const r = st.range;
    const t = this.animT;
    ctx.save();
    ctx.translate(this.px, this.py);
    ctx.globalCompositeOperation = 'lighter';

    // soft radial fill
    const g = ctx.createRadialGradient(0, 0, r * 0.55, 0, 0, r);
    g.addColorStop(0, 'rgba(94,233,255,0)');
    g.addColorStop(0.85, selected ? 'rgba(255,92,240,0.05)' : 'rgba(94,233,255,0.03)');
    g.addColorStop(1, selected ? 'rgba(255,92,240,0.17)' : 'rgba(94,233,255,0.13)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();

    // rotating dashed rim
    ctx.rotate(t * 0.5);
    ctx.setLineDash([9, 13]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = selected ? 'rgba(255,92,240,0.70)' : 'rgba(94,233,255,0.45)';
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, TAU);
    ctx.stroke();

    // counter-rotating inner tick ring
    ctx.rotate(-t * 1.4);
    ctx.setLineDash([2, 16]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = selected ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, r - 8, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    ctx.restore();
  }
}

// ===========================================================================
// ENEMY
// ===========================================================================
const SPRITE_FOR = {
  grunt: 'scout',
  runner: 'scout',
  brute: 'brute',
  boss: 'brute',
  flyer: 'scout',
  shield: 'shielder',
  healer: 'shielder',
  splitter: 'splitter',
  spawnling: 'mini',
  emp: 'disruptor',
  medic: 'medic',
  phase: 'phantom'
};
const TINT_FOR = {
  grunt: '#9ca3af',
  runner: '#fbbf24',
  flyer: '#67e8f9',
  shield: '#cbd5e1',
  healer: '#86efac',
  boss: '#ef4444',
  emp: '#c084fc',
  medic: '#4ade80',
  phase: '#a5b4fc'
};

const tintCache = new Map();
function tintedFrames(spriteType, color) {
  const key = spriteType + '|' + color;
  if (tintCache.has(key)) return tintCache.get(key);
  const base = enemyFrames(spriteType);
  if (!base) return null;
  const frames = base.frames.map(src => {
    const c = surface(src.width, src.height);
    const x = ctx2d(c);
    x.drawImage(src, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    x.globalAlpha = 0.55;
    x.fillStyle = color;
    x.fillRect(0, 0, c.width, c.height);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    return c;
  });
  const set = { frames, halos: frames.map(f => bloom(f, 8, 0.8)) };
  tintCache.set(key, set);
  return set;
}

export class Enemy {
  constructor(opts) {
    Object.assign(this, opts);
    this.fps = this.flying ? 18 : 12;
    this.animT = Math.random() * 4;
    this.frame = 0;
    this.hitFlash = 0;
    this.healPulse = 0;
    this.shatterFlash = 0;
    this.bubbleBreak = 0;
    this.empT = 0;
    this.empPulse = 0;
    this.blinked = false;
    this.stun = 0;
    this.slowAmt = this.slowAmt || 0;
    this.slowT = 0;
    this.poisonT = 0;
    this.poisonDps = 0;
    this.spriteType = SPRITE_FOR[this.type] || 'scout';
    this.tint = TINT_FOR[this.type] || null;
    this.sprites = null;
    this.hpBar = null;
    this._barPct = -1;
  }

  frames() {
    if (!this.sprites) {
      this.sprites = this.tint ? tintedFrames(this.spriteType, this.tint) : enemyFrames(this.spriteType);
    }
    return this.sprites;
  }

  updateSprite(dt) {
    this.animT += dt;
    this.frame = Math.floor(this.animT * this.fps) % ENEMY_FRAMES;
    if (this.hitFlash > 0) this.hitFlash -= dt;
    if (this.healPulse > 0) this.healPulse -= dt;
    if (this.shatterFlash > 0) this.shatterFlash -= dt;
    if (this.bubbleBreak > 0) this.bubbleBreak -= dt;
  }

  draw(ctx, game) {
    // PARTY MODE is purely cosmetic: the same enemy, drawn as a glowing
    // capybara. It is checked first so the sprite cache is never touched.
    if (game?.party) { this.drawCapybara(ctx, game); return; }
    const set = this.frames();
    if (!set || !set.frames || !set.frames.length) { this.drawFallback(ctx); return; }
    const probe = set.frames[0];
    if (!probe || !probe.width) { this.drawFallback(ctx); return; }
    const idx = ((this.frame % ENEMY_FRAMES) + ENEMY_FRAMES) % ENEMY_FRAMES;
    const img = set.frames[idx];
    const halo = set.halos[idx];

    const scale = (this.size / 27) * (this.boss ? 1.55 : 1);
    const w = img.width * scale;
    const h = img.height * scale;
    const bob = this.flying ? Math.sin(this.animT * 5) * 3 : 0;
    const y = this.y + bob - (this.flying ? 7 : 0);

    // ground shadow
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(this.x, this.y + this.size * 0.7, this.size * 0.75, this.size * 0.28, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // additive sprite stack
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.7;
    ctx.drawImage(halo, this.x - w / 2, y - h / 2, w, h);
    ctx.globalAlpha = 1;
    ctx.drawImage(img, this.x - w / 2, y - h / 2, w, h);
    if (this.hitFlash > 0) {
      ctx.globalAlpha = Math.min(0.9, this.hitFlash * 6);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(this.x, y, this.size * 0.8, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // ---- mechanic visuals ------------------------------------------------
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // SHIELDER: shimmering bubble that pops on the first heavy hit
    if (this.bubble > 0) {
      const swing = 0.5 + 0.5 * Math.sin(this.animT * 4);
      const br = this.size * (1.55 + swing * 0.07);
      const bg = ctx.createRadialGradient(this.x, y, br * 0.55, this.x, y, br);
      bg.addColorStop(0, 'rgba(120,200,255,0)');
      bg.addColorStop(0.82, `rgba(140,210,255,${0.10 + swing * 0.07})`);
      bg.addColorStop(1, `rgba(190,235,255,${0.30 + swing * 0.18})`);
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(this.x, y, br, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(190,235,255,0.55)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(this.x, y, br, 0, TAU); ctx.stroke();
      // hex facets read as "energy field" rather than a plain circle
      ctx.strokeStyle = 'rgba(140,210,255,0.30)';
      ctx.lineWidth = 0.8;
      for (let i = 0; i < 3; i++) {
        const a0 = this.animT * 0.6 + i * (TAU / 3);
        ctx.beginPath();
        ctx.arc(this.x, y, br * 0.82, a0, a0 + 1.1);
        ctx.stroke();
      }
    } else if (this.bubbleBreak > 0) {
      const a = this.bubbleBreak / 0.45;
      ctx.strokeStyle = `rgba(200,240,255,${a * 0.9})`;
      ctx.lineWidth = 2.2 * a;
      ctx.beginPath(); ctx.arc(this.x, y, this.size * 1.6 + (1 - a) * 22, 0, TAU); ctx.stroke();
    }

    // BOSS ENRAGE: flashing red aura once it drops under half health
    if (this.enraged) {
      const beat = 0.5 + 0.5 * Math.sin(this.animT * 13);
      ctx.globalAlpha = 0.35 + beat * 0.4;
      const er = this.size * (2.0 + beat * 0.25);
      const eg = ctx.createRadialGradient(this.x, y, this.size * 0.6, this.x, y, er);
      eg.addColorStop(0, 'rgba(255,60,60,0)');
      eg.addColorStop(0.7, 'rgba(255,50,70,0.28)');
      eg.addColorStop(1, 'rgba(255,0,40,0)');
      ctx.fillStyle = eg;
      ctx.beginPath(); ctx.arc(this.x, y, er, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }

    // EMP DISRUPTOR: purple pulse ring
    if (this.type === 'emp') {
      const pulse = 0.5 + 0.5 * Math.sin(this.animT * 6);
      ctx.strokeStyle = `rgba(192,132,252,${0.25 + pulse * 0.3})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(this.x, y, this.size * (1.25 + pulse * 0.25), 0, TAU); ctx.stroke();
      if (this.empPulse > 0) {
        const a = this.empPulse / 0.45;
        ctx.strokeStyle = `rgba(216,180,254,${a})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(this.x, y, this.size + (1 - a) * 46, 0, TAU); ctx.stroke();
        ctx.strokeStyle = `rgba(192,132,252,${a * 0.5})`;
        ctx.lineWidth = 6;
        ctx.beginPath(); ctx.arc(this.x, y, this.size + (1 - a) * 46, 0, TAU); ctx.stroke();
      }
    }

    // MEDIC DRONE: tether beams to everything it is healing
    if (this.type === 'medic') {
      const pulse = 0.5 + 0.5 * Math.sin(this.animT * 5);
      ctx.strokeStyle = `rgba(74,222,128,${0.22 + pulse * 0.2})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(this.x, y, this.size * (1.2 + pulse * 0.2), 0, TAU); ctx.stroke();
    }

    // SHATTER: white-hot rim ring on the frame the combo lands
    if (this.shatterFlash > 0) {
      const a = this.shatterFlash / 0.35;
      ctx.strokeStyle = `rgba(230,251,255,${a})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(this.x, y, this.size * (1.1 + (1 - a) * 0.5), 0, TAU); ctx.stroke();
    }

    if (this.slowAmt > 0) {
      ctx.strokeStyle = 'rgba(159,228,255,0.9)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(this.x, y, this.size * 1.05, 0, TAU);
      ctx.stroke();
    }
    if (this.poisonT > 0) {
      ctx.strokeStyle = 'rgba(163,230,53,0.85)';
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(this.x, y, this.size * 1.18, this.animT * 2, this.animT * 2 + TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.healPulse > 0) {
      ctx.strokeStyle = 'rgba(134,239,172,0.9)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(this.x, y, this.size * (1.3 + (0.3 - this.healPulse)), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    this.drawHpBar(ctx, y - h * 0.42);
  }

  // guaranteed-visible body if sprite assets failed to build
  drawFallback(ctx) {
    const r = Math.max(5, this.size * 0.9);
    const y = this.y - (this.flying ? 8 : 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(this.x, y, 1, this.x, y, r * 1.9);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, this.color || '#ff6b81');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(this.x, y, r * 1.9, 0, TAU);
    ctx.fill();
    ctx.restore();
    this.drawHpBar(ctx, y - r - 4);
  }

  // ---------------------------------------------------------------- capybara
  // A rounded body, a blunt snout, two ears and a stubby tail, all additive so
  // it fits the neon board. The rainbow trail is a lagging history of past
  // positions, tinted per enemy so a crowd still reads as separate animals.
  drawCapybara(ctx, game) {
    const s = Math.max(7, this.size);
    const scale = this.boss ? 1.7 : 1;
    const R = s * scale;
    const bob = Math.sin(this.animT * 4) * (this.flying ? 3 : 1.2);
    const x = this.x, y = this.y + bob - (this.flying ? 6 : 0);
    const trail = PARTY_TRAILS[this.id % PARTY_TRAILS.length];

    // ---- rainbow trail (old positions, fading out)
    if (!this._trail) this._trail = [];
    this._trail.push({ x, y });
    if (this._trail.length > 10) this._trail.shift();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this._trail.length; i++) {
      const p = this._trail[i];
      const a = (i / this._trail.length) * 0.35;
      const col = PARTY_TRAILS[(this.id + i) % PARTY_TRAILS.length];
      ctx.globalAlpha = a;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R * (0.25 + (i / this._trail.length) * 0.4), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // ---- body
    ctx.save();
    ctx.translate(x, y);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = trail;
    ctx.beginPath(); ctx.ellipse(0, 0, R * 1.15, R * 0.85, 0, 0, TAU); ctx.fill();

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = CAPYBARA.body;
    ctx.beginPath(); ctx.ellipse(0, 0, R, R * 0.74, 0, 0, TAU); ctx.fill();
    // belly
    ctx.fillStyle = CAPYBARA.belly;
    ctx.beginPath(); ctx.ellipse(0, R * 0.26, R * 0.7, R * 0.34, 0, 0, TAU); ctx.fill();
    // head sits forward-right: the lane runs left to right on every map
    const hx = R * 0.86, hy = -R * 0.14;
    ctx.fillStyle = CAPYBARA.body;
    ctx.beginPath(); ctx.ellipse(hx, hy, R * 0.46, R * 0.4, 0, 0, TAU); ctx.fill();
    // snout
    ctx.fillStyle = CAPYBARA.muzzle;
    ctx.beginPath(); ctx.ellipse(hx + R * 0.3, hy + R * 0.12, R * 0.2, R * 0.16, 0, 0, TAU); ctx.fill();
    // ears
    ctx.fillStyle = CAPYBARA.body;
    for (const dx of [-0.2, 0.16]) {
      ctx.beginPath(); ctx.arc(hx + R * dx, hy - R * 0.34, R * 0.11, 0, TAU); ctx.fill();
    }
    // eye
    ctx.fillStyle = CAPYBARA.eye;
    ctx.beginPath(); ctx.arc(hx + R * 0.16, hy - R * 0.06, Math.max(1, R * 0.075), 0, TAU); ctx.fill();
    // tail
    ctx.fillStyle = CAPYBARA.body;
    ctx.beginPath(); ctx.arc(-R * 0.98, -R * 0.16, R * 0.16, 0, TAU); ctx.fill();

    // hit feedback still has to read, so a flash ring is drawn on top
    if (this.hitFlash > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(0.9, this.hitFlash * 6);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(0, 0, R * 0.9, 0, TAU); ctx.fill();
    }
    ctx.restore();

    // status overlays that matter in play
    if (this.freezeT > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = 'rgba(200,245,255,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, R * 1.35, 0, TAU); ctx.stroke();
      ctx.restore();
    }
    if (this.stun > 0) {
      const a = 0.4 + 0.4 * Math.sin(this.animT * 18);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#7ee7ff';
      ctx.font = `700 ${Math.round(R * 0.9)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('✦', x, y - R * 1.5);
      ctx.restore();
    }
    this.drawHpBar(ctx, y - R * 1.15);
  }

  drawHpBar(ctx, top) {
    const pct = Math.max(0, Math.min(1, this.hp / this.maxHp));
    const w = Math.max(20, this.size * 2.0);
    const h = this.boss ? 4.5 : 3.4;
    const x = this.x - w / 2;
    const y = top - h - 5;

    // recessed frame
    ctx.save();
    ctx.fillStyle = 'rgba(4,8,16,0.85)';
    ctx.beginPath();
    ctx.roundRect(x - 1, y - 1, w + 2, h + 2, 2);
    ctx.fill();

    // fill: green → amber → red, with a slow drain shimmer
    const g = ctx.createLinearGradient(x, y, x + w * pct, y);
    const col = pct > 0.55
      ? ['#b6ffcf', '#42e07a', '#0f8f3f']
      : pct > 0.25 ? ['#ffe9a8', '#ffc247', '#8a5b00'] : ['#ffc0c8', '#ff5470', '#7a0f22'];
    g.addColorStop(0, col[0]);
    g.addColorStop(0.55, col[1]);
    g.addColorStop(1, col[2]);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w * pct, h);

    ctx.globalCompositeOperation = 'lighter';
    const shimmer = (this.animT * 60) % (w + 20) - 10;
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + shimmer, y, 5, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = hexA(col[1], 0.75);
    ctx.lineWidth = 0.8;
    ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
    ctx.restore();
  }
}

// ===========================================================================
// PROJECTILES
// ===========================================================================
export class Projectile {
  constructor(kind, opts) {
    this.kind = kind;
    Object.assign(this, opts);
    this.t = 0;
    this.life = opts.life ?? 0.2;
    this.dead = false;
  }
}

export class SparkBeam {
  constructor(from, to, color = '#6fe3ff') {
    this.from = from; this.to = to; this.color = color;
    this.life = 0.13; this.maxLife = 0.13; this.dead = false; this.kind = 'tracer';
    this.seed = Math.random() * 100;
    this.bolts = 3;
  }
  update(dt) { this.life -= dt; if (this.life <= 0) this.dead = true; }
  draw(ctx) {
    const a = Math.max(0, this.life / this.maxLife);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a;
    const { from: f, to: t } = this;
    // main bolt
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 2;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(f.x, f.y);
    const segs = 5;
    for (let i = 1; i <= segs; i++) {
      const p = i / segs;
      const jx = (Math.sin(this.seed + i * 2.3) * 6) * (1 - p);
      const jy = (Math.cos(this.seed + i * 1.7) * 6) * (1 - p);
      ctx.lineTo(f.x + (t.x - f.x) * p + jx, f.y + (t.y - f.y) * p + jy);
    }
    ctx.stroke();
    // white core
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 0.9;
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.restore();
  }
}

export class RailBeam {
  constructor(from, to) {
    this.from = from; this.to = to;
    this.life = 0.26; this.maxLife = 0.26; this.dead = false; this.kind = 'tracer';
    this.color = '#c98bff';
  }
  update(dt) { this.life -= dt; if (this.life <= 0) this.dead = true; }
  draw(ctx) {
    const a = Math.max(0, this.life / this.maxLife);
    const { from: f, to: t } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // wide wash
    ctx.globalAlpha = a * 0.45;
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 9 * a + 3;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 24;
    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(t.x, t.y); ctx.stroke();
    // bright core
    ctx.globalAlpha = a;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4 * a + 0.8;
    ctx.shadowBlur = 10;
    ctx.stroke();
    // travelling flare
    ctx.globalAlpha = a * 0.9;
    const p = 1 - a;
    const fx = f.x + (t.x - f.x) * p, fy = f.y + (t.y - f.y) * p;
    const g = ctx.createRadialGradient(fx, fy, 1, fx, fy, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.4, hexA(this.color, 0.7));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(fx, fy, 16, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

export class CryoCrystal {
  constructor(from, target, dmg, st) {
    this.x = from.x; this.y = from.y;
    this.tx = target.x; this.ty = target.y;
    this.target = target;
    this.dmg = dmg;
    this.st = st;
    this.speed = 300;          // deliberately slow
    this.life = 3;
    this.dead = false;
    this.kind = 'cryo';
    this.animT = 0;
    this.frames = cryoCrystalFrames();
  }
  update(dt, game) {
    this.animT += dt;
    this.life -= dt;
    // gentle homing so a slow shot still lands
    if (this.target && !this.target.dead) { this.tx = this.target.x; this.ty = this.target.y; }
    const dx = this.tx - this.x, dy = this.ty - this.y;
    const d = Math.hypot(dx, dy);
    if (d < 10 || this.life <= 0) {
      this.dead = true;
      game?.onCryoImpact?.(this);
      return;
    }
    const step = Math.min(d, this.speed * dt);
    this.x += (dx / d) * step;
    this.y += (dy / d) * step;
  }
  draw(ctx) {
    const f = this.frames[Math.floor(this.animT * 14) % this.frames.length];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.9;
    ctx.drawImage(f, this.x - f.width / 2, this.y - f.height / 2);
    ctx.globalAlpha = 0.35;
    ctx.drawImage(f, this.x - f.width, this.y - f.height, f.width * 2, f.height * 2);
    ctx.restore();
  }
}

export class BlastShell {
  constructor(from, target, dmg, splash, kind = 'blast') {
    this.x = from.x; this.y = from.y;
    this.tx = target.x; this.ty = target.y;
    this.dmg = dmg; this.splash = splash;
    this.owner = kind;
    this.speed = 620;
    this.t = 0;
    this.dead = false;
    this.kind = 'shell';
    this.frames = blastFireballFrames();
    this.trail = [];
  }
  update(dt, game) {
    this.t += dt;
    const dx = this.tx - this.x, dy = this.ty - this.y;
    const d = Math.hypot(dx, dy);
    this.trail.push({ x: this.x, y: this.y, life: 0.3 });
    if (this.trail.length > 10) this.trail.shift();
    for (const p of this.trail) p.life -= dt;
    if (d < 8) {
      this.dead = true;
      game?.onBlastImpact?.(this);
      return;
    }
    const step = Math.min(d, this.speed * dt);
    this.x += (dx / d) * step;
    this.y += (dy / d) * step;
  }
  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // ember trail
    for (const p of this.trail) {
      if (p.life <= 0) continue;
      const s = 10 * (p.life / 0.3);
      ctx.globalAlpha = p.life / 0.3 * 0.5;
      const sm = particleSprite('smoke');
      ctx.drawImage(sm, p.x - s, p.y - s, s * 2, s * 2);
    }
    const f = this.frames[Math.min(this.frames.length - 1, Math.floor(this.t * 24) % this.frames.length)];
    ctx.globalAlpha = 1;
    ctx.drawImage(f, this.x - f.width / 2, this.y - f.height / 2);
    ctx.restore();
  }
}

export class ToxGlob {
  constructor(from, target, dmg, st) {
    this.x = from.x; this.y = from.y;
    this.target = target;
    this.tx = target.x; this.ty = target.y;
    this.dmg = dmg; this.st = st;
    this.speed = 460; this.dead = false; this.kind = 'tox';
    this.animT = 0;
  }
  update(dt, game) {
    this.animT += dt;
    if (this.target && !this.target.dead) { this.tx = this.target.x; this.ty = this.target.y; }
    const dx = this.tx - this.x, dy = this.ty - this.y;
    const d = Math.hypot(dx, dy);
    if (d < 10) { this.dead = true; game?.onToxImpact?.(this); return; }
    const step = Math.min(d, this.speed * dt);
    this.x += (dx / d) * step; this.y += (dy / d) * step;
  }
  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const s = 9 + Math.sin(this.animT * 16) * 1.5;
    const g = ctx.createRadialGradient(this.x, this.y, 1, this.x, this.y, s * 1.8);
    g.addColorStop(0, '#f7ffd6');
    g.addColorStop(0.4, '#a3e635');
    g.addColorStop(1, 'rgba(60,90,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(this.x, this.y, s * 1.8, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

// ===========================================================================
// PARTICLE SYSTEM — pooled, additive
// ===========================================================================
export class Particles {
  constructor() {
    this.items = [];
  }

  spawn(kind, x, y, opts = {}) {
    const n = opts.count ?? 8;
    for (let i = 0; i < n; i++) {
      const a = opts.angle != null ? opts.angle + (Math.random() - 0.5) * (opts.spread ?? 1.2) : Math.random() * TAU;
      const sp = (opts.speed ?? 90) * (0.4 + Math.random() * 0.9);
      this.items.push({
        kind,
        x: x + (Math.random() - 0.5) * (opts.jitter ?? 4),
        y: y + (Math.random() - 0.5) * (opts.jitter ?? 4),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (opts.lift ?? 0),
        life: (opts.life ?? 0.5) * (0.6 + Math.random() * 0.8),
        maxLife: opts.life ?? 0.5,
        size: (opts.size ?? 10) * (0.6 + Math.random() * 0.8),
        rot: Math.random() * TAU,
        spin: (Math.random() - 0.5) * 12,
        gravity: opts.gravity ?? 0
      });
    }
    if (this.items.length > 900) this.items.splice(0, this.items.length - 900);
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const p = this.items[i];
      p.life -= dt;
      if (p.life <= 0) { this.items.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= 1 - dt * 1.4;
      p.vy *= 1 - dt * 1.4;
      p.rot += p.spin * dt;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.items) {
      const img = particleSprite(p.kind);
      if (!img) continue;
      const a = Math.max(0, p.life / p.maxLife);
      const s = p.size * (p.kind === 'shard' ? 1 : (1.1 - a * 0.4));
      ctx.globalAlpha = Math.min(1, a * 1.3);
      if (p.kind === 'shard') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(img, -s / 2, -s / 2, s, s);
        ctx.restore();
      } else {
        ctx.drawImage(img, p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
}

export { pathPulseSprite, lockOverlaySprite, hpBarSprite };
