import { TILE, COLS, ROWS, TOWERS, isBuildable } from '../config.js';
import { GROUND_PATH } from './engine.js';
import { pathPulseSprite } from '../sprites/atlas.js';

const FONT = '"Rajdhani", "Inter", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const TAU = Math.PI * 2;

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  return `rgba(${parseInt(n.slice(0, 2), 16)},${parseInt(n.slice(2, 4), 16)},${parseInt(n.slice(4, 6), 16)},${a})`;
}

const SEGMENTS = (() => {
  const segs = [];
  for (let i = 1; i < GROUND_PATH.length; i++) {
    const a = GROUND_PATH[i - 1], b = GROUND_PATH[i];
    segs.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) });
  }
  return segs;
})();

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    // a phone at 412 CSS px wide still renders 1320 model px; a 2x backing
    // store there is pure cost, so the ratio is capped by total painted pixels
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = COLS * TILE;
    this.h = ROWS * TILE;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    // layout can settle after the first paint (fonts, safe areas, orientation)
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(canvas);
    }
    setTimeout(() => this.resize(), 120);
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    this.selected = null;
    this.ghost = null;
    this.hoverTower = null;
    this.t = 0;
    this.pulseSprite = pathPulseSprite();
  }

  resize() {
    const cssW = this.canvas.getBoundingClientRect().width || window.innerWidth || this.w;
    const ratio = Math.max(1, Math.min(this.dpr, cssW / this.w));
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.canvas.width = Math.round(this.w * ratio);
    this.canvas.height = Math.round(this.h * ratio);
    this.canvas.style.aspectRatio = this.w + ' / ' + this.h;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this._ratio = ratio;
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
    this.drawBackdrop(ctx);
    this.drawLane(ctx);
    this.drawPathPulses(ctx);
    this.drawSockets(ctx, game);
    this.drawTowers(ctx, game, dt);
    this.drawProjectiles(ctx, game);
    this.drawEnemies(ctx, game);
    game.particles.draw(ctx);
    this.drawCore(ctx, game);
    this.drawFx(ctx, game);
    this.drawGhost(ctx, game);
  }

  // ------------------------------------------------------------- backdrop
  drawBackdrop(ctx) {
    ctx.fillStyle = '#070a13';
    ctx.fillRect(0, 0, this.w, this.h);

    const g = ctx.createRadialGradient(this.w * 0.6, this.h * 0.18, 30, this.w * 0.6, this.h * 0.18, this.w * 0.75);
    g.addColorStop(0, 'rgba(72,56,150,0.30)');
    g.addColorStop(0.5, 'rgba(38,32,84,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    ctx.strokeStyle = 'rgba(126,132,200,0.05)';
    ctx.lineWidth = 1;
    for (let x = 1; x < COLS; x++) {
      ctx.beginPath(); ctx.moveTo(x * TILE + 0.5, 0); ctx.lineTo(x * TILE + 0.5, this.h); ctx.stroke();
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(0, y * TILE + 0.5); ctx.lineTo(this.w, y * TILE + 0.5); ctx.stroke();
    }

    const v = ctx.createRadialGradient(this.w / 2, this.h / 2, this.h * 0.32, this.w / 2, this.h / 2, this.w * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.68)');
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
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';

    // glowing field edges
    ctx.save();
    ctx.shadowColor = 'rgba(142,124,255,0.5)';
    ctx.shadowBlur = 26;
    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(48,40,104,0.55)';
    ctx.lineWidth = pad * 2;
    ctx.stroke();
    ctx.restore();

    this.lanePath(ctx);
    ctx.strokeStyle = 'rgba(20,17,48,0.96)';
    ctx.lineWidth = pad * 2 - 6;
    ctx.stroke();

    // subtle inner gradient sheen
    this.lanePath(ctx);
    const sheen = ctx.createLinearGradient(0, 0, this.w, this.h);
    sheen.addColorStop(0, 'rgba(90,74,190,0.20)');
    sheen.addColorStop(0.5, 'rgba(50,40,120,0.10)');
    sheen.addColorStop(1, 'rgba(120,60,180,0.16)');
    ctx.strokeStyle = sheen;
    ctx.lineWidth = pad * 2 - 8;
    ctx.stroke();

    // marching dashes
    this.lanePath(ctx);
    ctx.setLineDash([14, 26]);
    ctx.lineDashOffset = -(this.t * 34) % 40;
    ctx.strokeStyle = 'rgba(150,134,255,0.60)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // animated pulse-lines running along the path
  drawPathPulses(ctx) {
    if (!this.pulseSprite) return;
    const PW = 128, PH = 24;
    const speed = 190;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const seg of SEGMENTS) {
      const count = Math.max(1, Math.floor(seg.len / 220));
      for (let i = 0; i < count; i++) {
        const phase = ((this.t * speed) + i * 260) % (seg.len + PW);
        const d = phase - PW / 2;
        if (d < -PW / 2 || d > seg.len + PW / 2) continue;
        const px = seg.a.x + Math.cos(seg.angle) * d;
        const py = seg.a.y + Math.sin(seg.angle) * d;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(seg.angle);
        ctx.globalAlpha = 0.55;
        ctx.drawImage(this.pulseSprite, -PW / 2, -PH / 2, PW, PH);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  drawSockets(ctx, game) {
    const occupied = new Set(game.towers.map(t => t.x + ',' + t.y));
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (occupied.has(x + ',' + y) || !isBuildable(x, y)) continue;
        if (((x + y) % 3) !== 0) continue;
        const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
        const near = this.ghost && Math.abs(this.ghost.tx - x) <= 1 && Math.abs(this.ghost.ty - y) <= 1;
        ctx.globalAlpha = near ? 0.55 : 0.20;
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

  drawTowers(ctx, game, dt) {
    for (const t of game.towers) {
      const hovered = this.hoverTower === t.id || this.ghost === t.id;
      const selected = this.selected === t.id;
      t.draw(ctx, game, dt, hovered, selected);
    }
  }

  drawProjectiles(ctx, game) {
    for (const p of game.projectiles) {
      if (typeof p.draw === 'function') p.draw(ctx);
    }
  }

  drawEnemies(ctx, game) {
    // draw furthest-along enemies last so they layer on top
    const sorted = [...game.enemies].sort((a, b) => a.dist - b.dist);
    for (const e of sorted) e.draw(ctx, game);
  }

  // ------------------------------------------------------------------ core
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
    ctx.arc(0, 0, TILE * 2.6, 0, TAU);
    ctx.fill();

    for (let i = 0; i < 2; i++) {
      const r = TILE * (0.52 + i * 0.16);
      const start = this.t * (i ? -0.9 : 1.3) + i;
      ctx.beginPath();
      ctx.arc(0, 0, r, start, start + Math.PI * 1.15);
      ctx.strokeStyle = hexA(c1, 0.75 - i * 0.3);
      ctx.lineWidth = 2 - i * 0.6;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    const orb = ctx.createRadialGradient(-3, -4, 2, 0, 0, TILE * 0.34);
    orb.addColorStop(0, '#fff6e0');
    orb.addColorStop(0.5, c1);
    orb.addColorStop(1, c2);
    ctx.beginPath();
    ctx.arc(0, 0, TILE * 0.26 * (0.94 + pulse * 0.08), 0, TAU);
    ctx.fillStyle = orb;
    ctx.shadowColor = c1;
    ctx.shadowBlur = 26;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc(0, 0, TILE * 0.72, -Math.PI / 2, -Math.PI / 2 + (game.lives / 20) * TAU);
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

  // --------------------------------------------------------------- effects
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
      } else if (e.kind === 'frost') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.85;
        const r = (1 - a) * 42 + 8;
        const grd = ctx.createRadialGradient(e.x, e.y, 2, e.x, e.y, r);
        grd.addColorStop(0, 'rgba(230,251,255,0.9)');
        grd.addColorStop(0.5, 'rgba(159,228,255,0.45)');
        grd.addColorStop(1, 'rgba(47,127,168,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'fire') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.9;
        const r = (1 - a) * 56 + 10;
        const grd = ctx.createRadialGradient(e.x, e.y, 2, e.x, e.y, r);
        grd.addColorStop(0, 'rgba(255,250,220,0.95)');
        grd.addColorStop(0.4, 'rgba(255,160,77,0.6)');
        grd.addColorStop(1, 'rgba(255,60,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'flash') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.8;
        const r = (1 - a) * 70 + 12;
        const grd = ctx.createRadialGradient(e.x, e.y, 1, e.x, e.y, r);
        grd.addColorStop(0, 'rgba(255,255,255,0.95)');
        grd.addColorStop(0.35, 'rgba(201,139,255,0.55)');
        grd.addColorStop(1, 'rgba(75,29,122,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'burst') {
        ctx.globalAlpha = a * 0.9;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * (e.size || 12) + 3, 0, TAU);
        ctx.strokeStyle = e.color || '#fff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'ring') {
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(e.x, e.y, (1 - a) * 30 + 8, 0, TAU);
        ctx.strokeStyle = 'rgba(255,207,122,0.85)';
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

  drawGhost(ctx, game) {
    const g = this.ghost;
    if (!g || g.tx < 0) return;
    const x = g.tx * TILE + TILE / 2, y = g.ty * TILE + TILE / 2;
    const ok = g.valid !== false;
    const def = TOWERS[g.type];
    const s = TILE * 0.86;
    ctx.save();
    ctx.translate(x, y);
    if (def && def.levels[0].range > 0) {
      const r = def.levels[0].range * TILE;
      const grd = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r);
      grd.addColorStop(0, 'rgba(255,207,122,0)');
      grd.addColorStop(1, ok ? 'rgba(255,207,122,0.09)' : 'rgba(255,107,129,0.12)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
      ctx.setLineDash([5, 7]);
      ctx.strokeStyle = ok ? 'rgba(255,207,122,0.38)' : 'rgba(255,107,129,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 0.9;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = ok ? '#ffcf7a' : '#ff6b81';
    ctx.lineWidth = 1.6;
    rr(ctx, -s / 2, -s / 2, s, s, 7);
    ctx.fillStyle = ok ? 'rgba(255,207,122,0.10)' : 'rgba(255,107,129,0.12)';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
