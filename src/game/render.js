import { TILE, COLS, ROWS, TOWERS, ENEMIES, isBuildable } from '../config.js';
import { GROUND_PATH, AIR, pointAt } from './engine.js';

// ---------------------------------------------------------------------------
// Neon-tech renderer: dotted lane, glowing nodes, angular enemies.
// ---------------------------------------------------------------------------
const FONT = '"Rajdhani", "Inter", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = COLS * TILE;
    this.h = ROWS * TILE;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.hover = null;
    this.selected = null;
    this.ghost = null;
    this.t = 0;
    this.particles = [];
  }

  resize() {
    this.canvas.width = this.w * this.dpr;
    this.canvas.height = this.h * this.dpr;
    this.canvas.style.aspectRatio = this.w + ' / ' + this.h;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  toTile(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const x = (clientX - r.left) / r.width * this.w;
    const y = (clientY - r.top) / r.height * this.h;
    return { tx: Math.floor(x / TILE), ty: Math.floor(y / TILE), x, y };
  }

  draw(game, dt) {
    const ctx = this.ctx;
    this.t += dt;
    ctx.clearRect(0, 0, this.w, this.h);
    this.drawVoid(ctx);
    this.drawLane(ctx);
    this.drawSockets(ctx, game);
    this.drawRangePreviews(ctx, game);
    this.drawTowers(ctx, game);
    this.drawEnemies(ctx, game);
    this.drawShots(ctx, game);
    this.drawCore(ctx, game);
    this.drawFx(ctx, game);
    this.drawGhost(ctx);
  }

  // ---------------------------------------------------------------- backdrop
  drawVoid(ctx) {
    ctx.fillStyle = '#070a13';
    ctx.fillRect(0, 0, this.w, this.h);

    // faint horizon glow
    const g = ctx.createRadialGradient(this.w * 0.62, this.h * 0.18, 20, this.w * 0.62, this.h * 0.18, this.w * 0.7);
    g.addColorStop(0, 'rgba(72,56,150,0.30)');
    g.addColorStop(0.5, 'rgba(38,32,84,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    // tech grid dots
    ctx.fillStyle = 'rgba(126,132,200,0.16)';
    for (let y = 1; y < ROWS; y++) {
      for (let x = 1; x < COLS; x++) {
        ctx.beginPath();
        ctx.arc(x * TILE, y * TILE, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // corner brackets marking the build field
    const b = 18, m = 6;
    ctx.strokeStyle = 'rgba(142,124,255,0.35)';
    ctx.lineWidth = 1.5;
    const corners = [[m, m, 1, 1], [this.w - m, m, -1, 1], [m, this.h - m, 1, -1], [this.w - m, this.h - m, -1, -1]];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * b);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * b, cy);
      ctx.stroke();
    }

    // vignette
    const v = ctx.createRadialGradient(this.w / 2, this.h / 2, this.h * 0.3, this.w / 2, this.h / 2, this.w * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  lanePath(ctx) {
    ctx.beginPath();
    ctx.moveTo(GROUND_PATH[0].x, GROUND_PATH[0].y);
    for (let i = 1; i < GROUND_PATH.length; i++) ctx.lineTo(GROUND_PATH[i].x, GROUND_PATH[i].y);
  }

  drawLane(ctx) {
    const pad = TILE * 0.66;

    // faint blueprint grid
    ctx.strokeStyle = 'rgba(126,132,200,0.055)';
    ctx.lineWidth = 1;
    for (let x = 1; x < COLS; x++) {
      ctx.beginPath();
      ctx.moveTo(x * TILE + 0.5, 0);
      ctx.lineTo(x * TILE + 0.5, this.h);
      ctx.stroke();
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * TILE + 0.5);
      ctx.lineTo(this.w, y * TILE + 0.5);
      ctx.stroke();
    }

    // outer field body
    ctx.save();
    ctx.shadowColor = 'rgba(120,96,255,0.55)';
    ctx.shadowBlur = 26;
    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(48,40,104,0.55)';
    ctx.lineWidth = pad * 2;
    ctx.stroke();
    ctx.restore();

    // inner field
    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(23,20,54,0.96)';
    ctx.lineWidth = pad * 2 - 5;
    ctx.stroke();

    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(70,58,140,0.45)';
    ctx.lineWidth = pad * 2 - 5;
    ctx.stroke();

    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(18,16,44,1)';
    ctx.lineWidth = pad * 2 - 12;
    ctx.stroke();

    // rail lines
    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(86,72,168,0.30)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // marching dashes down the middle
    this.lanePath(ctx);
    ctx.setLineDash([14, 26]);
    ctx.lineDashOffset = -(this.t * 34) % 40;
    ctx.strokeStyle = 'rgba(142,124,255,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // bright edge glow
    ctx.setLineDash([]);
    ctx.save();
    ctx.globalAlpha = 0.5;
    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(150,132,255,0.35)';
    ctx.lineWidth = pad * 2;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  drawSockets(ctx, game) {
    const occupied = new Set(game.towers.map(t => t.x + ',' + t.y));
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (occupied.has(x + ',' + y)) continue;
        if (!this.isSocket(x, y)) continue;
        const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
        const near = this.ghost && (Math.abs(this.ghost.tx - x) <= 1 && Math.abs(this.ghost.ty - y) <= 1);
        ctx.globalAlpha = near ? 0.55 : 0.22;
        ctx.strokeStyle = near ? '#ffd9a0' : 'rgba(150,136,255,0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - 4, cy); ctx.lineTo(cx, cy - 4);
        ctx.lineTo(cx + 4, cy); ctx.lineTo(cx, cy + 4);
        ctx.closePath();
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  isSocket(x, y) {
    if (!this._socketCache) {
      this._socketCache = new Set();
      for (let yy = 0; yy < ROWS; yy++) {
        for (let xx = 0; xx < COLS; xx++) {
          if (!isBuildable(xx, yy)) continue;
          if (((xx + yy) % 3) !== 0) continue;
          this._socketCache.add(xx + ',' + yy);
        }
      }
    }
    return this._socketCache.has(x + ',' + y);
  }

  drawRangePreviews(ctx, game) {
    const g = this.ghost;
    if (g && g.valid !== undefined) {
      const def = TOWERS[g.type];
      if (def && def.levels[0].range > 0) {
        this.rangeCircle(ctx, g.tx * TILE + TILE / 2, g.ty * TILE + TILE / 2,
          def.levels[0].range * TILE, 'rgba(255,178,102,0.10)', 'rgba(255,178,102,0.35)');
      }
    }
    const sel = game.towers.find(t => t.id === this.selected);
    if (sel) {
      const st = game.towerStats(sel);
      this.rangeCircle(ctx, sel.px, sel.py, st.range, 'rgba(126,231,255,0.09)', 'rgba(126,231,255,0.55)');
    }
  }

  rangeCircle(ctx, x, y, r, fill, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.setLineDash([5, 7]);
    ctx.lineDashOffset = -this.t * 18;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // ------------------------------------------------------------------ towers
  drawTowers(ctx, game) {
    for (const t of game.towers) {
      const def = TOWERS[t.type];
      const color = def.color;
      const hover = this.selected === t.id;
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 3 + t.id);

      // frame
      const s = TILE * 0.86;
      ctx.save();
      ctx.translate(t.px, t.py);
      ctx.strokeStyle = hover ? '#fff2cc' : color;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.6;
      rr(ctx, -s / 2, -s / 2, s, s, 7);
      const grad = ctx.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2);
      grad.addColorStop(0, hexA(color, 0.34));
      grad.addColorStop(1, 'rgba(9,11,24,0.94)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;

      // inner ring
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(6,8,18,0.85)';
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.45 + pulse * 0.4);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // vector icon
      ctx.shadowColor = color;
      ctx.shadowBlur = 9;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      drawTowerIcon(ctx, def.tech, TILE * 0.30);
      ctx.shadowBlur = 0;

      // level ticks bottom-right
      for (let i = 0; i <= t.level; i++) {
        ctx.beginPath();
        ctx.arc(s * 0.16 + i * 5.5, s * 0.34, 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd9a0';
        ctx.fill();
      }

      // muzzle for direct-fire towers
      if (def.levels[0].rate > 0) {
        ctx.rotate(t.angle);
        ctx.fillStyle = hexA(color, 0.85);
        ctx.fillRect(s * 0.22, -1.6, s * 0.2, 3.2);
      }
      ctx.restore();
    }
  }

  // ----------------------------------------------------------------- enemies
  drawEnemies(ctx, game) {
    for (const e of game.enemies) {
      const y = e.y - (e.flying ? 8 + Math.sin(this.t * 5 + e.id) * 2 : 0);
      const r = e.size * 0.95;

      // shadow
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + e.size * 0.65, r * 0.9, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fill();

      ctx.save();
      ctx.translate(e.x, y);
      ctx.shadowColor = e.color;
      ctx.shadowBlur = 12;

      // polygon body
      const sides = e.flying ? 3 : (e.armor > 6 ? 6 : 4);
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : hexA(e.color, 0.28);
      ctx.fill();
      ctx.strokeStyle = e.hitFlash > 0 ? '#fff' : e.color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // inner core
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = e.hitFlash > 0 ? '#fff' : e.color;
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;

      // status rings
      if (e.slowAmt > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(143,208,255,0.9)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (e.poisonT > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, r + 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(163,230,53,0.8)';
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (e.healPulse > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, r + 8, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(134,239,172,0.85)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();

      // hp bar (thin, top)
      const bw = Math.max(20, e.size * 2.2);
      const pct = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = 'rgba(8,10,20,0.85)';
      ctx.fillRect(e.x - bw / 2, y - r - 9, bw, 3);
      ctx.fillStyle = pct > 0.5 ? '#7ee7a0' : pct > 0.22 ? '#ffc75a' : '#ff6b81';
      ctx.fillRect(e.x - bw / 2, y - r - 9, bw * pct, 3);
    }
  }

  // ------------------------------------------------------------- projectiles
  drawShots(ctx, game) {
    for (const p of game.projectiles) {
      if (p.kind === 'shell') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#ffb066';
        ctx.shadowColor = '#ffb066';
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.shadowBlur = 0;
      } else if (p.kind === 'tracer') {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.moveTo(p.x1, p.y1);
        ctx.lineTo(p.x2, p.y2);
        ctx.strokeStyle = p.color || '#fff';
        ctx.lineWidth = p.thick ? 2.6 : 1.6;
        ctx.shadowColor = p.color || '#fff';
        ctx.shadowBlur = p.thick ? 12 : 6;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      } else if (p.kind === 'arc') {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.moveTo(p.points[0].x, p.points[0].y);
        for (let i = 1; i < p.points.length; i++) {
          const prev = p.points[i - 1], cur = p.points[i];
          const mx = (prev.x + cur.x) / 2 + (((i * 7 + Math.floor(this.t * 20)) % 9) - 4);
          const my = (prev.y + cur.y) / 2 + (((i * 13 + Math.floor(this.t * 20)) % 9) - 4);
          ctx.quadraticCurveTo(mx, my, cur.x, cur.y);
        }
        ctx.strokeStyle = '#c4a6ff';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#b98cff';
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    }
  }

  // ------------------------------------------------------------------- core
  drawCore(ctx, game) {
    const last = GROUND_PATH[GROUND_PATH.length - 1];
    const x = last.x, y = last.y;
    const danger = game.lives <= 5;
    const c1 = danger ? '#ff6b81' : '#ffcf7a';
    const c2 = danger ? '#a01f36' : '#a86a1e';
    const pulse = 0.55 + 0.25 * Math.sin(this.t * 2.4);

    ctx.save();
    ctx.translate(x, y);

    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, TILE * 2.6);
    glow.addColorStop(0, hexA(c1, 0.25 * pulse + 0.12));
    glow.addColorStop(0.55, hexA(c1, 0.06));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, TILE * 2.6, 0, Math.PI * 2);
    ctx.fill();

    // rotating arcs
    for (let i = 0; i < 2; i++) {
      const r = TILE * (0.52 + i * 0.16);
      ctx.beginPath();
      const start = this.t * (i ? -0.9 : 1.3) + i;
      ctx.arc(0, 0, r, start, start + Math.PI * 1.15);
      ctx.strokeStyle = hexA(c1, 0.75 - i * 0.3);
      ctx.lineWidth = 2 - i * 0.6;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // core orb
    const orb = ctx.createRadialGradient(-3, -4, 2, 0, 0, TILE * 0.34);
    orb.addColorStop(0, '#fff6e0');
    orb.addColorStop(0.5, c1);
    orb.addColorStop(1, c2);
    ctx.beginPath();
    ctx.arc(0, 0, TILE * 0.26 * (0.94 + pulse * 0.08), 0, Math.PI * 2);
    ctx.fillStyle = orb;
    ctx.shadowColor = c1;
    ctx.shadowBlur = 26;
    ctx.fill();
    ctx.shadowBlur = 0;

    // lives ring
    const maxLives = 20;
    ctx.beginPath();
    ctx.arc(0, 0, TILE * 0.72, -Math.PI / 2, -Math.PI / 2 + (game.lives / maxLives) * Math.PI * 2);
    ctx.strokeStyle = hexA(c1, 0.9);
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = `600 11px ${MONO}`;
    ctx.fillStyle = hexA(c1, 0.95);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(game.lives), 0, TILE * 0.95);
    ctx.restore();
  }

  // ---------------------------------------------------------------- effects
  drawFx(ctx, game) {
    for (const e of game.effects) {
      const a = Math.max(0, e.life / (e.maxLife || 1));
      if (e.kind === 'float') {
        ctx.globalAlpha = a;
        ctx.fillStyle = '#ffd9a0';
        ctx.font = `600 12px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.fillText(e.text, e.x, e.y - (1 - a) * 24);
        ctx.globalAlpha = 1;
      } else if (e.kind === 'burst') {
        ctx.globalAlpha = a * 0.9;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * (e.size || 12) + 3, 0, Math.PI * 2);
        ctx.strokeStyle = e.color || '#fff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'ring') {
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * 28 + 8, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,207,122,0.9)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'banner') {
        ctx.globalAlpha = Math.min(1, a * 2);
        ctx.font = `600 13px ${MONO}`;
        ctx.textAlign = 'center';
        const w = ctx.measureText(e.text).width + 26;
        ctx.fillStyle = 'rgba(10,12,26,0.85)';
        rr(ctx, e.x - w / 2, e.y - 15, w, 30, 6);
        ctx.fill();
        ctx.strokeStyle = 'rgba(142,124,255,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#e8e4ff';
        ctx.fillText(e.text, e.x, e.y + 1);
        ctx.globalAlpha = 1;
      }
    }
  }

  drawGhost(ctx) {
    const g = this.ghost;
    if (!g) return;
    const x = g.tx * TILE + TILE / 2, y = g.ty * TILE + TILE / 2;
    const ok = g.valid !== false;
    const s = TILE * 0.78;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 0.85;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = ok ? '#ffcf7a' : '#ff6b81';
    ctx.lineWidth = 1.6;
    rr(ctx, -s / 2, -s / 2, s, s, 7);
    ctx.fillStyle = ok ? 'rgba(255,207,122,0.10)' : 'rgba(255,107,129,0.12)';
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    if (g.type && TOWERS[g.type]) {
      ctx.font = `${Math.round(TILE * 0.36)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ok ? '#ffd9a0' : '#ff9aa8';
      ctx.fillText(TOWERS[g.type].glyph, 0, 1);
    }
    ctx.restore();
  }
}

function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}


// ---------------------------------------------------------------------------
// Vector tower icons (crisp on canvas, no emoji dependency)
// ---------------------------------------------------------------------------
export function drawTowerIcon(ctx, tech, s) {
  const h = s;
  ctx.save();
  switch (tech) {
    case 'tesla': { // bolt
      ctx.beginPath();
      ctx.moveTo(h * 0.18, -h);
      ctx.lineTo(-h * 0.34, h * 0.08);
      ctx.lineTo(h * 0.02, h * 0.08);
      ctx.lineTo(-h * 0.18, h);
      ctx.lineTo(h * 0.44, -h * 0.12);
      ctx.lineTo(h * 0.06, -h * 0.12);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'cannon': { // blast core
      ctx.beginPath();
      ctx.arc(0, 0, h * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, h * 0.82, 0, Math.PI * 2);
      ctx.globalAlpha = 0.85;
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * h * 0.86, Math.sin(a) * h * 0.86);
        ctx.lineTo(Math.cos(a) * h * 1.12, Math.sin(a) * h * 1.12);
        ctx.stroke();
      }
      break;
    }
    case 'frost': { // snowflake
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * h, Math.sin(a) * h);
        ctx.lineTo(-Math.cos(a) * h, -Math.sin(a) * h);
        ctx.stroke();
        for (const t of [-0.62, 0.62]) {
          const bx = Math.cos(a) * h * t, by = Math.sin(a) * h * t;
          for (const d of [-0.5, 0.5]) {
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(a + d) * h * 0.42, by + Math.sin(a + d) * h * 0.42);
            ctx.stroke();
          }
        }
      }
      break;
    }
    case 'sniper': { // rail chevrons
      for (const off of [-0.34, 0.34]) {
        ctx.beginPath();
        ctx.moveTo(-h * 0.6 + off * h, -h * 0.72);
        ctx.lineTo(h * 0.42 + off * h, 0);
        ctx.lineTo(-h * 0.6 + off * h, h * 0.72);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(h * 0.62, 0, h * 0.16, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'tesla2': { // chained nodes
      const pts = [[-h * 0.72, h * 0.44], [0, -h * 0.5], [h * 0.72, h * 0.44]];
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.lineTo(pts[2][0], pts[2][1]);
      ctx.stroke();
      for (const [x, y] of pts) {
        ctx.beginPath();
        ctx.arc(x, y, h * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'venom': { // biohazard
      ctx.beginPath();
      ctx.moveTo(0, -h);
      ctx.lineTo(h * 0.92, h * 0.66);
      ctx.lineTo(-h * 0.92, h * 0.66);
      ctx.closePath();
      ctx.globalAlpha = 0.9;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(0, h * 0.18, h * 0.26, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'beacon': { // relay
      ctx.beginPath();
      ctx.arc(0, h * 0.42, h * 0.2, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(0, h * 0.42, h * (0.2 + i * 0.34), -Math.PI * 0.82, -Math.PI * 0.18);
        ctx.globalAlpha = 1 - i * 0.28;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    default: {
      ctx.beginPath();
      ctx.arc(0, 0, h * 0.7, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}
