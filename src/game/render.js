import { TILE, MAP, TOWERS } from '../config.js';
import { fitBox } from '../layout.js';
import { rotateDegrees, isFakeRotated } from '../orientation.js';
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

const segCache = new Map();
function segmentsFor(map) {
  let segs = segCache.get(map.key);
  if (!segs) {
    const pts = map.path.map(([x, y]) => map.centre(x, y));
    segs = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      segs.push({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) });
    }
    segCache.set(map.key, segs);
  }
  return segs;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    // a phone at 412 CSS px wide still renders 1320 model px; a 2x backing
    // store there is pure cost, so the ratio is capped by total painted pixels
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = MAP.current.width;
    this.h = MAP.current.height;
    this.resize();
    // One rAF-batched entry point. iOS/iPadOS fires visualViewport resize when
    // the Safari toolbar collapses or the keyboard opens, often without a
    // matching window resize; observing the stage catches dock/charm changes.
    this._queueResize = () => {
      if (this._raf) return;
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame
        : fn => setTimeout(fn, 16);
      this._raf = raf(() => { this._raf = 0; this.resize(); });
    };
    window.addEventListener('resize', this._queueResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._queueResize);
      window.visualViewport.addEventListener('scroll', this._queueResize);
    }
    // layout can settle after the first paint (fonts, safe areas, orientation)
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(this._queueResize);
      this._ro.observe(canvas);
      if (canvas.parentElement) this._ro.observe(canvas.parentElement);
    }
    setTimeout(this._queueResize, 120);
    window.addEventListener('orientationchange', () => {
      this._queueResize();
      setTimeout(this._queueResize, 250);
    });
    // the shell may be rotated 90deg on a portrait phone; the stage's box then
    // has the opposite aspect to the screen, which resize() has to undo
    window.addEventListener('castale:orientation', this._queueResize);
    this.selected = null;
    this.ghost = null;
    this.hoverTower = null;
    this.t = 0;
    this.pulseSprite = pathPulseSprite();
  }

  useMap(map) {
    this.w = map.width;
    this.h = map.height;
    this.canvas.style.width = '';
    this.canvas.style.height = '';
    this.canvas.style.aspectRatio = this.w + ' / ' + this.h;
    // the stage may still be sized for the old board; measure next frame
    this.resize();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this.resize());
    }
  }

  /**
   * Screen -> model point, accounting for a rotated shell.
   *
   * When the stage is rotated by 90 degrees its measured box is (h x w) while
   * the model is (w x h). Rather than rotating the context (which would move
   * every sprite's origin), the canvas keeps drawing square in its own space
   * and only the *input* is un-rotated here.
   */
  clientToModel(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, this.w), h = Math.max(1, this.h);
    if (!isFakeRotated()) {
      return {
        x: (clientX - r.left) / (r.width || 1) * w,
        y: (clientY - r.top) / (r.height || 1) * h
      };
    }
    // r is the on-screen box of the rotated canvas: (modelH, modelW) scaled
    const sx = (clientY - r.top) / (r.height || 1);       // 0..1 across model x
    const sy = (r.right - clientX) / (r.width || 1);      // 0..1 across model y
    return { x: Math.max(0, Math.min(w, sx * w)), y: Math.max(0, Math.min(h, sy * h)) };
  }

  // Size the canvas from the STAGE's inner box, not from the canvas itself.
  // Measuring the canvas while its CSS size depends on that measurement is a
  // feedback loop (grow -> clamp -> measure -> grow), and any rule that assigns
  // width and height independently (width:100% + max-height:100%) breaks the
  // aspect ratio and squeezes every sprite. Both are avoided here: the stage
  // owns the layout, the canvas gets explicit pixels that keep its ratio.
  resize() {
    const stage = this.canvas.parentElement;
    const stageBox = stage && typeof stage.getBoundingClientRect === 'function'
      ? stage.getBoundingClientRect() : null;
    const cs = stage && typeof getComputedStyle === 'function' ? getComputedStyle(stage) : null;
    const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
    const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;

    let availW = stageBox ? stageBox.width - padX : 0;
    let availH = stageBox ? stageBox.height - padY : 0;
    // a 90deg-rotated stage measures (h x w): swap so the fit uses the space
    // the canvas really gets on screen
    if (isFakeRotated()) { const t = availW; availW = availH; availH = t; }
    // before the first layout pass (or when the stage is collapsed), fall back
    // to the viewport so the board is never drawn at zero size
    if (!(availW > 40) || !(availH > 40)) {
      availW = (window.innerWidth || this.w) - 32;
      availH = (window.innerHeight || this.h) - 200;
    }

    // moving between an iPad and an external display changes the backing
    // ratio; picking it up here keeps the art sharp without a reload
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    const fit = fitBox(availW, availH, this.w, this.h);
    // Board zoom (phone dock) is a renderer concern: the CSS width/height of
    // the canvas belong to this method, so the old `.zoomed { width: 150% }`
    // rule was always overridden by the inline px and the button did nothing.
    const zoomPct = parseFloat(stage?.style?.getPropertyValue('--board-zoom')) || 100;
    const zoomed = stage?.classList?.contains('zoomed') && zoomPct > 100;
    const box = zoomed
      ? { width: Math.round(fit.width * zoomPct / 100), height: Math.round(fit.height * zoomPct / 100), scale: fit.scale * zoomPct / 100 }
      : fit;
    const ratio = Math.max(1, Math.min(this.dpr, box.scale));

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.canvas.width = Math.round(this.w * ratio);
    this.canvas.height = Math.round(this.h * ratio);
    // explicit CSS pixels + a locked aspect ratio: uniform scaling, always.
    // The clamps are cleared because this method already fitted the box to
    // the stage: leaving max-width/max-height on let a stale measurement
    // shrink one axis and squash every sprite.
    this.canvas.style.width = box.width + 'px';
    this.canvas.style.height = box.height + 'px';
    this.canvas.style.maxWidth = 'none';
    this.canvas.style.maxHeight = 'none';
    this.canvas.style.aspectRatio = this.w + ' / ' + this.h;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this._ratio = ratio;
    this._box = box;
  }


  toTile(clientX, clientY) {
    const { x, y } = this.clientToModel(clientX, clientY);
    return { tx: Math.floor(x / TILE), ty: Math.floor(y / TILE), x, y, rot: rotateDegrees() };
  }

  draw(game, dt) {
    const ctx = this.ctx;
    this.t += dt;
    ctx.clearRect(0, 0, this.w, this.h);
    const shake = game.shake || 0;
    if (shake > 0.1) {
      // deterministic-ish jitter, scaled by the engine's decaying shake value
      const a = Math.random() * Math.PI * 2;
      ctx.save();
      ctx.translate(Math.cos(a) * shake, Math.sin(a) * shake * 0.7);
      this.drawScene(ctx, game, dt);
      ctx.restore();
      return;
    }
    this.drawScene(ctx, game, dt);
  }

  drawScene(ctx, game, dt) {
    this.drawBackdrop(ctx);
    this.drawLane(ctx);
    this.drawPathPulses(ctx);
    this.drawPuddles(ctx, game);
    this.drawPad(ctx, game);
    this.drawSockets(ctx, game);
    this.drawTethers(ctx, game);
    this.drawTowers(ctx, game, dt);
    this.drawRelic(ctx, game);
    this.drawProjectiles(ctx, game);
    this.drawEnemies(ctx, game);
    game.particles.draw(ctx);
    this.drawCore(ctx, game);
    this.drawFx(ctx, game);
    this.drawGhost(ctx, game);
    // fog sits above everything the player needs to see, by design
    this.drawFog(ctx, game);
  }

  // ---- expansion visuals ---------------------------------------------------
  // Burning plasma left by a THERMITE card. Drawn under the units so it reads
  // as something on the ground rather than a screen-space effect.
  drawPuddles(ctx, game) {
    if (!game.puddles?.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of game.puddles) {
      const a = Math.max(0, Math.min(1, p.life / (p.maxLife || 1)));
      const r = TILE * 1.1 * (0.75 + 0.25 * Math.sin(p.life * 6));
      const grd = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r);
      grd.addColorStop(0, `rgba(255,196,120,${0.30 * a})`);
      grd.addColorStop(0.55, `rgba(255,120,60,${0.18 * a})`);
      grd.addColorStop(1, 'rgba(120,30,10,0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  // The relic: a cracked tile that is easy to walk past, and unmistakable
  // once it has been hit a few times.
  drawRelic(ctx, game) {
    const relic = game.relic;
    if (!relic || relic.found) return;
    const c = MAP.current.centre(relic.x, relic.y);
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 2.2);
    const hits = Math.min(1, (relic.hits || 0) / 5);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.25 + pulse * 0.12 + hits * 0.3;
    const r = TILE * (0.42 + hits * 0.12);
    const grd = ctx.createRadialGradient(c.x, c.y, 1, c.x, c.y, r);
    grd.addColorStop(0, 'rgba(255,236,190,0.85)');
    grd.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill();
    ctx.restore();

    // the rock itself: a polygon with a crack that widens as it is hit
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.strokeStyle = `rgba(255,226,164,${0.35 + hits * 0.45})`;
    ctx.lineWidth = 1 + hits * 1.4;
    ctx.beginPath();
    const sides = 6;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * TAU - Math.PI / 2;
      const rr2 = TILE * 0.30;
      const px = Math.cos(a) * rr2, py = Math.sin(a) * rr2;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    if (hits > 0) {
      ctx.strokeStyle = `rgba(255,150,90,${hits})`;
      ctx.beginPath();
      ctx.moveTo(-TILE * 0.16, -TILE * 0.18);
      ctx.lineTo(-TILE * 0.02, 0);
      ctx.lineTo(-TILE * 0.09, TILE * 0.14);
      ctx.lineTo(TILE * 0.12, TILE * 0.2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // The +25% overcharge pad the relic leaves behind.
  drawPad(ctx, game) {
    const pad = game.pad;
    if (!pad) return;
    const c = MAP.current.centre(pad.x, pad.y);
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 1.7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.28 + pulse * 0.14;
    const r = TILE * 3;
    const grd = ctx.createRadialGradient(c.x, c.y, 4, c.x, c.y, r);
    grd.addColorStop(0, 'rgba(255,214,120,0.30)');
    grd.addColorStop(0.7, 'rgba(255,150,60,0.10)');
    grd.addColorStop(1, 'rgba(255,120,0,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.4 + pulse * 0.2;
    ctx.strokeStyle = 'rgba(255,226,164,0.8)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(c.x, c.y, TILE * 0.55, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  // FOG JAMMER: the grid goes dark, but the player's own towers stay legible
  // so sabotage never feels like a broken renderer.
  drawFog(ctx, game) {
    const t = game.fogT || 0;
    if (t <= 0) return;
    const a = Math.min(0.82, t * 0.6);
    ctx.save();
    ctx.fillStyle = `rgba(6,10,20,${a})`;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';
    for (const tw of game.towers) {
      const grd = ctx.createRadialGradient(tw.px, tw.py, 2, tw.px, tw.py, TILE * 1.6);
      grd.addColorStop(0, `rgba(126,231,255,${0.18 * Math.min(1, t)})`);
      grd.addColorStop(1, 'rgba(126,231,255,0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(tw.px, tw.py, TILE * 1.6, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------- backdrop
  drawBackdrop(ctx) {
    ctx.fillStyle = '#070a13';
    ctx.fillRect(0, 0, this.w, this.h);

    const tall = MAP.current.key === 'tall';
    const gx = tall ? 0.5 : 0.6, gy = tall ? 0.12 : 0.18;
    const g = ctx.createRadialGradient(this.w * gx, this.h * gy, 30, this.w * gx, this.h * gy, Math.max(this.w, this.h) * 0.75);
    g.addColorStop(0, tall ? 'rgba(40,110,130,0.28)' : 'rgba(72,56,150,0.30)');
    g.addColorStop(0.5, tall ? 'rgba(26,60,80,0.12)' : 'rgba(38,32,84,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    ctx.strokeStyle = 'rgba(126,132,200,0.05)';
    ctx.lineWidth = 1;
    const COLS = MAP.current.cols, ROWS = MAP.current.rows;
    for (let x = 1; x < COLS; x++) {
      ctx.beginPath(); ctx.moveTo(x * TILE + 0.5, 0); ctx.lineTo(x * TILE + 0.5, this.h); ctx.stroke();
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(0, y * TILE + 0.5); ctx.lineTo(this.w, y * TILE + 0.5); ctx.stroke();
    }

    const v = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.3, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  lanePath(ctx) {
    ctx.beginPath();
    const pts = MAP.current.path.map(([x, y]) => MAP.current.centre(x, y));
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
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
    for (const seg of segmentsFor(MAP.current)) {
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
    for (let y = 0; y < MAP.current.rows; y++) {
      for (let x = 0; x < MAP.current.cols; x++) {
        if (occupied.has(x + ',' + y) || !MAP.current.isBuildable(x, y)) continue;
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
      if (t.oc) this.drawOvercharge(ctx, t);
      if (t.stun > 0) this.drawStun(ctx, t);
      if (t.mergePop > 0) {
        t.mergePop = Math.max(0, t.mergePop - dt);
        const a = t.mergePop / 0.6;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.8;
        ctx.strokeStyle = '#ffe9a8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(t.px, t.py, TILE * (0.5 + (1 - a) * 1.1), 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // OVERCHARGED towers wear spinning gold chevrons above the platform
  drawOvercharge(ctx, t) {
    const n = Math.min(3, t.oc || 0);
    ctx.save();
    ctx.translate(t.px, t.py + TILE * 0.30);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const a = 0.55 + 0.35 * Math.sin(this.t * 4 - i * 0.8);
      ctx.strokeStyle = `rgba(255,214,122,${a})`;
      ctx.lineWidth = 1.6;
      const y = -i * 3.2;
      const w = 9 - i * 1.6;
      ctx.beginPath();
      ctx.moveTo(-w, y); ctx.lineTo(0, y - 4); ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // a Disruptor EMP leaves an arcing static cage over the tower
  drawStun(ctx, t) {
    ctx.save();
    ctx.translate(t.px, t.py);
    ctx.globalCompositeOperation = 'lighter';
    const p = this.t * 9;
    ctx.strokeStyle = 'rgba(192,132,252,0.85)';
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 4; i++) {
      const a = i * (TAU / 4) + p * 0.2;
      const r0 = TILE * 0.30, r1 = TILE * (0.48 + 0.1 * Math.sin(p + i));
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a + 0.3) * r1, Math.sin(a + 0.3) * r1 - 6);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(216,180,254,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, TILE * 0.5, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // medic drones heal by line of sight; drawing the beams here (not in the
  // enemy) means they pass cleanly behind the pack instead of over it
  drawTethers(ctx, game) {
    let medics = null;
    for (const e of game.enemies) {
      if (e.type !== 'medic' || !e.mech?.tetherHeal) continue;
      (medics ||= []).push(e);
    }
    if (!medics) return;
    const r2 = (2.6 * TILE) ** 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const m of medics) {
      const pulse = 0.5 + 0.5 * Math.sin(m.animT * 5);
      for (const o of game.enemies) {
        if (o === m || o.hp >= o.maxHp) continue;
        const d2 = (o.x - m.x) ** 2 + (o.y - m.y) ** 2;
        if (d2 > r2) continue;
        ctx.strokeStyle = `rgba(74,222,128,${0.28 + pulse * 0.25})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y - (m.flying ? 7 : 0));
        const mx = (m.x + o.x) / 2 + Math.sin(m.animT * 3 + o.id) * 6;
        const my = (m.y + o.y) / 2 - 14;
        ctx.quadraticCurveTo(mx, my, o.x, o.y);
        ctx.stroke();
        // travelling mote along the beam
        const t = (m.animT * 1.6 + o.id * 0.3) % 1;
        const bx = (1 - t) * (1 - t) * m.x + 2 * (1 - t) * t * mx + t * t * o.x;
        const by = (1 - t) * (1 - t) * (m.y - 7) + 2 * (1 - t) * t * my + t * t * o.y;
        ctx.fillStyle = 'rgba(190,255,215,0.9)';
        ctx.beginPath(); ctx.arc(bx, by, 1.8, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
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
    const last = MAP.current.core;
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
      } else if (e.kind === 'dmg' || e.kind === 'shatterNum') {
        // floating damage numbers: rise, pop, fade
        const rise = (1 - a) * 26;
        const scale = e.kind === 'shatterNum' ? 1.15 : 1;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.min(1, a * 1.6);
        ctx.translate(e.x, e.y - rise);
        if (e.kind === 'shatterNum') {
          ctx.font = `700 ${13 * scale}px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(20,40,60,0.75)';
          const tw = ctx.measureText(e.text).width;
          ctx.fillRect(-tw / 2 - 5, -11, tw + 10, 15);
          ctx.fillStyle = '#c9f4ff';
          ctx.fillText(e.text, 0, 1);
        } else {
          const big = e.value >= 80 ? 1.3 : e.value >= 30 ? 1.12 : 1;
          ctx.font = `700 ${11 * big}px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = e.color || '#e8f6ff';
          ctx.fillText(e.text, 0, 0);
        }
        ctx.restore();
      } else if (e.kind === 'shatter') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a;
        const r = (1 - a) * 46 + 10;
        const grd = ctx.createRadialGradient(e.x, e.y, 2, e.x, e.y, r);
        grd.addColorStop(0, 'rgba(255,255,255,0.95)');
        grd.addColorStop(0.45, 'rgba(159,228,255,0.6)');
        grd.addColorStop(1, 'rgba(60,140,200,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'bubble') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.9;
        ctx.strokeStyle = 'rgba(190,235,255,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1 + (1 - a) * 0.5), 0, TAU); ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'emp') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.75;
        const r = (1 - a) * (e.r || 60) + 6;
        ctx.strokeStyle = 'rgba(216,180,254,0.9)';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(168,85,247,0.45)';
        ctx.lineWidth = 7;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'shockwave') {
        // ORBITAL EMP: a thick cyan ring that expands past its radius and a
        // bright core, so the player can see exactly what was caught.
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const grow = 1 - a;                       // 0 at impact, 1 at the end
        const r = (e.r || TILE * 3) * (0.25 + grow * 0.95);
        ctx.globalAlpha = a * 0.85;
        ctx.strokeStyle = 'rgba(111,227,255,0.95)';
        ctx.lineWidth = 3 + a * 5;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, TAU); ctx.stroke();
        ctx.globalAlpha = a * 0.35;
        ctx.strokeStyle = 'rgba(200,248,255,0.8)';
        ctx.lineWidth = 14 * a;
        ctx.beginPath(); ctx.arc(e.x, e.y, r * 0.86, 0, TAU); ctx.stroke();
        const grd = ctx.createRadialGradient(e.x, e.y, 1, e.x, e.y, r * 0.8);
        grd.addColorStop(0, `rgba(200,250,255,${0.5 * a})`);
        grd.addColorStop(1, 'rgba(40,140,190,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(e.x, e.y, r * 0.8, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'frozen') {
        // ABSOLUTE ZERO: a block of ice around the victim
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.8;
        ctx.fillStyle = 'rgba(190,240,255,0.5)';
        ctx.strokeStyle = 'rgba(235,252,255,0.9)';
        ctx.lineWidth = 1.4;
        const s = TILE * 0.34 * (1 + (1 - a) * 0.25);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y - s); ctx.lineTo(e.x + s * 0.8, e.y);
        ctx.lineTo(e.x, e.y + s); ctx.lineTo(e.x - s * 0.8, e.y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'overclock') {
        // a golden wash over the whole board while the surge is up
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 7);
        ctx.globalAlpha = a * (0.05 + pulse * 0.045);
        ctx.fillStyle = '#ffcf7a';
        ctx.fillRect(0, 0, this.w, this.h);
        ctx.restore();
      } else if (e.kind === 'blink') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = a * 0.85;
        ctx.strokeStyle = 'rgba(165,180,252,0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x2, e.y2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (e.kind === 'note') {
        ctx.save();
        ctx.globalAlpha = Math.min(1, a * 2);
        ctx.font = `600 11px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,207,122,0.9)';
        ctx.fillText(e.text, e.x, e.y);
        ctx.restore();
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
