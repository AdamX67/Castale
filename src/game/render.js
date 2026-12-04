import { TILE, COLS, ROWS, PATH, TOWERS, MODES } from '../config.js';
import { GROUND_PATH } from './engine.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.hover = null;
    this.selected = null;
    this.ghost = null;
  }

  resize() {
    const w = COLS * TILE, h = ROWS * TILE;
    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    this.canvas.style.aspectRatio = w + ' / ' + h;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.w = w; this.h = h;
  }

  toTile(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const x = (clientX - r.left) / r.width * this.w;
    const y = (clientY - r.top) / r.height * this.h;
    return { tx: Math.floor(x / TILE), ty: Math.floor(y / TILE), x, y };
  }

  draw(game, dt) {
    const ctx = this.ctx;
    this.t = (this.t || 0) + dt;
    ctx.clearRect(0, 0, this.w, this.h);
    this.drawGround(ctx);
    this.drawPath(ctx, game);
    this.drawBuildHints(ctx, game);

    // ranges
    if (this.selected) {
      const t = game.towers.find(o => o.id === this.selected);
      if (t) {
        const st = game.towerStats(t);
        ctx.beginPath();
        ctx.arc(t.px, t.py, st.range, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(125,211,160,0.10)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(125,211,160,0.65)';
        ctx.setLineDash([6, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (this.ghost && this.ghost.tx >= 0) {
      const c = { x: this.ghost.tx * TILE + TILE / 2, y: this.ghost.ty * TILE + TILE / 2 };
      const def = TOWERS[this.ghost.type];
      if (def) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, def.levels[0].range * TILE, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,209,102,0.08)';
        ctx.fill();
      }
    }

    this.drawTowers(ctx, game);
    this.drawEnemies(ctx, game);
    this.drawProjectiles(ctx, game);
    this.drawKeep(ctx, game);
    this.drawEffects(ctx, game);
  }

  drawGround(ctx) {
    const g = ctx.createLinearGradient(0, 0, this.w, this.h);
    g.addColorStop(0, '#0e1a17');
    g.addColorStop(0.5, '#0b1512');
    g.addColorStop(1, '#0a1118');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = 'rgba(125,211,160,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= COLS; x++) {
      ctx.beginPath(); ctx.moveTo(x * TILE + 0.5, 0); ctx.lineTo(x * TILE + 0.5, this.h); ctx.stroke();
    }
    for (let y = 0; y <= ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(0, y * TILE + 0.5); ctx.lineTo(this.w, y * TILE + 0.5); ctx.stroke();
    }
  }

  drawPath(ctx) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(GROUND_PATH[0].x, GROUND_PATH[0].y);
    for (let i = 1; i < GROUND_PATH.length; i++) ctx.lineTo(GROUND_PATH[i].x, GROUND_PATH[i].y);
    ctx.strokeStyle = 'rgba(240,163,94,0.14)';
    ctx.lineWidth = TILE * 0.95;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(240,163,94,0.30)';
    ctx.lineWidth = TILE * 0.62;
    ctx.stroke();
    ctx.setLineDash([10, 14]);
    ctx.lineDashOffset = -(this.t || 0) * 26;
    ctx.strokeStyle = 'rgba(255,224,178,0.30)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawBuildHints(ctx, game) {
    if (!this.ghost) return;
    const { tx, ty } = this.ghost;
    ctx.strokeStyle = this.ghost.valid ? 'rgba(125,211,160,0.9)' : 'rgba(239,68,68,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(tx * TILE + 2, ty * TILE + 2, TILE - 4, TILE - 4);
  }

  drawTowers(ctx, game) {
    for (const t of game.towers) {
      const def = TOWERS[t.type];
      const r = TILE * 0.34;
      // base
      ctx.beginPath();
      ctx.arc(t.px, t.py, r + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(t.px, t.py, r, 0, Math.PI * 2);
      const grd = ctx.createRadialGradient(t.px - 6, t.py - 6, 2, t.px, t.py, r);
      grd.addColorStop(0, def.color);
      grd.addColorStop(1, 'rgba(10,18,24,0.95)');
      ctx.fillStyle = grd;
      ctx.fill();
      ctx.strokeStyle = this.selected === t.id ? '#ffd166' : 'rgba(255,255,255,0.18)';
      ctx.lineWidth = this.selected === t.id ? 2.5 : 1.2;
      ctx.stroke();

      // barrel
      if (def.levels[0].rate > 0) {
        ctx.save();
        ctx.translate(t.px, t.py);
        ctx.rotate(t.angle);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillRect(r * 0.2, -2.5, r * 1.15, 5);
        ctx.restore();
      }
      // glyph
      ctx.font = `${Math.round(TILE * 0.34)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.glyph, t.px, t.py + 1);
      // level pips
      for (let i = 0; i <= t.level; i++) {
        ctx.beginPath();
        ctx.arc(t.px - 9 + i * 9, t.py + TILE * 0.36, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd166';
        ctx.fill();
      }
    }
  }

  drawEnemies(ctx, game) {
    for (const e of game.enemies) {
      const bob = e.flying ? Math.sin(this.t * 6 + e.id) * 3 : 0;
      const y = e.y + bob - (e.flying ? 6 : 0);
      // shadow
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + e.size * 0.7, e.size * 0.9, e.size * 0.35, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(e.x, y, e.size, 0, Math.PI * 2);
      ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : e.color;
      ctx.fill();
      if (e.slowAmt > 0) {
        ctx.strokeStyle = 'rgba(127,214,240,0.95)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (e.poisonT > 0) {
        ctx.strokeStyle = 'rgba(163,230,53,0.95)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      if (e.healPulse > 0) {
        ctx.beginPath();
        ctx.arc(e.x, y, e.size + 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(134,239,172,0.8)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (e.flying) {
        ctx.beginPath();
        ctx.moveTo(e.x - e.size, y - 2);
        ctx.lineTo(e.x, y - e.size * 1.9);
        ctx.lineTo(e.x + e.size, y - 2);
        ctx.closePath();
        ctx.fillStyle = 'rgba(103,232,249,0.45)';
        ctx.fill();
      }
      // hp bar
      const w = e.size * 2.1;
      const pct = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(e.x - w / 2, y - e.size - 9, w, 4);
      ctx.fillStyle = pct > 0.55 ? '#4ade80' : pct > 0.25 ? '#facc15' : '#ef4444';
      ctx.fillRect(e.x - w / 2, y - e.size - 9, w * pct, 4);
    }
  }

  drawProjectiles(ctx, game) {
    for (const p of game.projectiles) {
      if (p.kind === 'shell') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#fdba74';
        ctx.fill();
      } else if (p.kind === 'tracer') {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.moveTo(p.x1, p.y1);
        ctx.lineTo(p.x2, p.y2);
        ctx.strokeStyle = p.color || '#fff';
        ctx.lineWidth = p.thick ? 3.5 : 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (p.kind === 'arc') {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.moveTo(p.points[0].x, p.points[0].y);
        for (let i = 1; i < p.points.length; i++) {
          const prev = p.points[i - 1], cur = p.points[i];
          const mx = (prev.x + cur.x) / 2 + (Math.random() - 0.5) * 12;
          const my = (prev.y + cur.y) / 2 + (Math.random() - 0.5) * 12;
          ctx.quadraticCurveTo(mx, my, cur.x, cur.y);
        }
        ctx.strokeStyle = '#d8b4fe';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  drawKeep(ctx, game) {
    const last = GROUND_PATH[GROUND_PATH.length - 1];
    const x = Math.min(this.w - TILE * 0.7, last.x), y = last.y;
    ctx.save();
    ctx.translate(x, y);
    const hurt = game.lives <= 5;
    ctx.fillStyle = hurt ? '#7f1d1d' : '#1f2937';
    ctx.strokeStyle = hurt ? '#f87171' : '#7dd3a0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-TILE * 0.5, -TILE * 0.45, TILE, TILE * 0.9, 6);
    ctx.fill();
    ctx.stroke();
    ctx.font = `${Math.round(TILE * 0.5)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🏰', 0, 2);
    ctx.restore();
  }

  drawEffects(ctx, game) {
    for (const e of game.effects) {
      const a = Math.max(0, e.life / (e.maxLife || 1));
      if (e.kind === 'float') {
        ctx.globalAlpha = a;
        ctx.fillStyle = '#fde68a';
        ctx.font = 'bold 13px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(e.text, e.x, e.y - (1 - a) * 22);
        ctx.globalAlpha = 1;
      } else if (e.kind === 'burst') {
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * (e.size || 12) + 4, 0, Math.PI * 2);
        ctx.strokeStyle = e.color || '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'ring') {
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * 26 + 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,209,102,0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'banner') {
        ctx.globalAlpha = Math.min(1, a * 2);
        ctx.fillStyle = 'rgba(6,12,16,0.72)';
        ctx.font = 'bold 18px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(e.text).width + 28;
        ctx.beginPath();
        ctx.roundRect(e.x - w / 2, e.y - 16, w, 32, 8);
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillText(e.text, e.x, e.y);
        ctx.globalAlpha = 1;
      }
    }
  }
}
