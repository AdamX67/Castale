// ---------------------------------------------------------------------------
// Castale sprite atlas — every asset is drawn procedurally into offscreen
// canvases at load time, then blitted with additive blending. No image files.
// ---------------------------------------------------------------------------
const hasDOM = () => typeof document !== 'undefined' && !!document.createElement;

// Headless/no-DOM fallback so the simulation stays runnable in Node tests.
const NULL_SURFACE = { width: 1, height: 1, getContext: () => new Proxy({}, {
  get: (_t, k) => {
    if (k === 'canvas') return NULL_SURFACE;
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => ({ addColorStop() {} });
    return () => {};
  },
  set: () => true
}) };

export function surface(w, h) {
  if (!hasDOM()) return NULL_SURFACE;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function ctx2d(c) {
  const x = c.getContext('2d');
  if (x) x.imageSmoothingEnabled = true;
  return x;
}

export const PAL = {
  emp: '#c084fc',
  medic: '#4ade80',
  phase: '#a5b4fc',
  spark: '#6fe3ff',
  cryo: '#9fe4ff',
  blast: '#ffa04d',
  rail: '#c98bff',
  chain: '#b98cff',
  tox: '#a3e635',
  buff: '#ff9ad5',
  scout: '#ffe066',
  brute: '#8fbcff',
  shielder: '#7ce7c8',
  splitter: '#ff5470',
  mini: '#ff8fa3',
  danger: '#ff6b81'
};

export function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  return `rgba(${parseInt(n.slice(0, 2), 16)},${parseInt(n.slice(2, 4), 16)},${parseInt(n.slice(4, 6), 16)},${a})`;
}

function poly(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function ngon(ctx, r, sides, rot = 0) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

function glowStroke(ctx, color, width, blur) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.shadowBlur = blur * 0.45;
  ctx.lineWidth = Math.max(0.8, width * 0.45);
  ctx.strokeStyle = '#ffffff';
  ctx.globalAlpha = 0.85;
  ctx.stroke();
  ctx.restore();
}

function glowFill(ctx, color, blur) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fill();
  ctx.restore();
}

// add a blurred halo copy of the current canvas contents (cheap bloom)
function bloom(canvas, blur = 8, alpha = 0.9) {
  if (!hasDOM()) return canvas;
  const c = surface(canvas.width, canvas.height);
  const x = ctx2d(c);
  x.globalCompositeOperation = 'lighter';
  if ('filter' in x) x.filter = `blur(${blur}px)`;
  x.globalAlpha = alpha;
  x.drawImage(canvas, 0, 0);
  return c;
}

// ===========================================================================
// TOWERS — platform + turret, 3 detail tiers
// ===========================================================================
const TOWER_TYPES = ['spark', 'cryo', 'blast', 'rail'];
const towerCache = new Map();

// ---- cosmetics ---------------------------------------------------------------
// A skin tints the finished sprites instead of re-drawing them, which keeps
// every art change in one place and costs one canvas pass per skin+type+level.
export const SKIN_TINTS = {
  neon:   { color: null,      mode: 'source-atop', alpha: 0 },
  gold:   { color: '#ffcf7a', mode: 'overlay',     alpha: 0.55 },
  dragon: { color: '#34d399', mode: 'overlay',     alpha: 0.50 },
  void:   { color: '#a78bfa', mode: 'overlay',     alpha: 0.52 }
};

function tintCanvas(src, tint) {
  if (!tint || !tint.color || !tint.alpha) return src;
  const c = surface(src.width, src.height);
  const x = ctx2d(c);
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = tint.mode;
  x.globalAlpha = tint.alpha;
  x.fillStyle = tint.color;
  x.fillRect(0, 0, c.width, c.height);
  // a second pass in source-atop keeps the glow inside the sprite silhouette
  x.globalCompositeOperation = 'source-atop';
  x.globalAlpha = tint.alpha * 0.35;
  x.fillStyle = tint.color;
  x.fillRect(0, 0, c.width, c.height);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  return c;
}

let activeSkin = 'neon';
export function setTowerSkin(skin) { activeSkin = SKIN_TINTS[skin] ? skin : 'neon'; }
export function getTowerSkin() { return activeSkin; }

export function towerSprites(type, level = 0, skin = activeSkin) {
  const key = skin === 'neon' ? `${type}-${level}` : `${type}-${level}-${skin}`;
  if (towerCache.has(key)) return towerCache.get(key);
  if (!hasDOM()) return null;
  const tint = SKIN_TINTS[skin] || SKIN_TINTS.neon;
  const set = {
    platform: tintCanvas(buildPlatform(type, level), tint),
    turret: tintCanvas(buildTurret(type, level), tint),
    halo: null
  };
  set.platformHalo = bloom(set.platform, 9, 0.5);
  set.turretHalo = bloom(set.turret, 6, 0.45);
  towerCache.set(key, set);
  return set;
}

function buildPlatform(type, level) {
  const S = 132;
  const c = surface(S, S);
  const x = ctx2d(c);
  const accent = PAL[type];
  x.translate(S / 2, S / 2);

  // ground glow
  const g = x.createRadialGradient(0, 0, 4, 0, 0, S * 0.46);
  g.addColorStop(0, hexA(accent, 0.20));
  g.addColorStop(0.6, hexA(accent, 0.07));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.beginPath();
  x.arc(0, 0, S * 0.46, 0, Math.PI * 2);
  x.fill();

  // outer octagon plate (iso feel via vertical squash)
  x.save();
  x.scale(1, 0.84);
  poly(x, ngon(x, S * 0.33, 8, Math.PI / 8));
  const plate = x.createLinearGradient(0, -S * 0.33, 0, S * 0.33);
  plate.addColorStop(0, '#1a2348');
  plate.addColorStop(0.55, '#101733');
  plate.addColorStop(1, '#080c1e');
  x.fillStyle = plate;
  x.fill();
  glowStroke(x, hexA(accent, 0.85), 1.8, 12);

  // inner hex
  poly(x, ngon(x, S * 0.22, 6, Math.PI / 6));
  const inner = x.createLinearGradient(0, -S * 0.22, 0, S * 0.22);
  inner.addColorStop(0, '#0d1330');
  inner.addColorStop(1, '#060a18');
  x.fillStyle = inner;
  x.fill();
  x.strokeStyle = hexA(accent, 0.45);
  x.lineWidth = 1;
  x.stroke();

  // level 1 detail: rivets + service arc
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    x.beginPath();
    x.arc(Math.cos(a) * S * 0.275, Math.sin(a) * S * 0.275, 2.1, 0, Math.PI * 2);
    glowFill(x, hexA(accent, 0.9), 6);
  }
  x.beginPath();
  x.arc(0, 0, S * 0.30, -0.7, 0.75);
  glowStroke(x, hexA(accent, 0.75), 1.4, 8);

  if (level >= 1) {
    // plating fins + second tube ring
    for (const s of [-1, 1]) {
      x.save();
      x.translate(s * S * 0.30, 0);
      poly(x, [[0, -S * 0.10], [S * 0.085, 0], [0, S * 0.10], [-S * 0.03, 0]]);
      x.fillStyle = '#141b3c';
      x.fill();
      glowStroke(x, hexA(accent, 0.7), 1.2, 8);
      x.restore();
    }
    x.beginPath();
    x.arc(0, 0, S * 0.345, 2.1, 4.2);
    glowStroke(x, hexA(accent, 0.6), 1.2, 7);
  }

  if (level >= 2) {
    // winged brackets + node ring
    for (const s of [-1, 1]) {
      x.save();
      x.translate(s * S * 0.385, 0);
      x.rotate(s * 0.28);
      poly(x, [[0, -S * 0.14], [S * 0.11, -S * 0.05], [S * 0.11, S * 0.05], [0, S * 0.14]]);
      x.fillStyle = hexA(accent, 0.20);
      x.fill();
      glowStroke(x, accent, 1.6, 12);
      x.restore();
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      x.beginPath();
      x.arc(Math.cos(a) * S * 0.355, Math.sin(a) * S * 0.355, 1.6, 0, Math.PI * 2);
      glowFill(x, '#ffffff', 5);
    }
    // core emblem
    poly(x, ngon(x, S * 0.10, 3, -Math.PI / 2));
    glowStroke(x, accent, 1.4, 10);
  }

  // vertical posts for depth
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + i * (Math.PI * 2 / 3);
    x.beginPath();
    x.moveTo(Math.cos(a) * S * 0.22, Math.sin(a) * S * 0.22);
    x.lineTo(Math.cos(a) * S * 0.31, Math.sin(a) * S * 0.31 - 4);
    x.strokeStyle = 'rgba(255,255,255,0.14)';
    x.lineWidth = 2;
    x.stroke();
  }
  x.restore();
  return c;
}

function buildTurret(type, level) {
  const S = 132;
  const c = surface(S, S);
  const x = ctx2d(c);
  const accent = PAL[type];
  x.translate(S / 2, S / 2);

  // shared hub
  const hub = x.createRadialGradient(-4, -5, 2, 0, 0, S * 0.20);
  hub.addColorStop(0, '#26305c');
  hub.addColorStop(0.6, '#131a36');
  hub.addColorStop(1, '#0a0f22');
  x.beginPath();
  x.arc(0, 0, S * 0.185, 0, Math.PI * 2);
  x.fillStyle = hub;
  x.fill();
  glowStroke(x, hexA(accent, 0.8), 1.5, 10);

  x.save();
  x.rotate(0); // turret art points along +X
  if (type === 'spark') {
    // twin prongs with arcing tips
    for (const s of [-1, 1]) {
      x.beginPath();
      x.moveTo(S * 0.06, s * S * 0.055);
      x.lineTo(S * 0.30, s * S * 0.075);
      x.lineTo(S * 0.38, s * S * 0.02);
      glowStroke(x, accent, 2.4, 12);
    }
    if (level >= 1) {
      x.beginPath();
      x.moveTo(0, 0);
      x.lineTo(S * 0.26, 0);
      glowStroke(x, '#ffffff', 1.4, 10);
    }
    if (level >= 2) {
      for (const s of [-1, 1]) {
        x.beginPath();
        x.moveTo(S * 0.26, s * S * 0.075);
        x.lineTo(S * 0.30, s * S * 0.12);
        x.lineTo(S * 0.34, s * S * 0.075);
        glowStroke(x, accent, 1.4, 9);
      }
      x.beginPath();
      x.arc(S * 0.36, 0, S * 0.035, 0, Math.PI * 2);
      glowFill(x, '#ffffff', 14);
    }
  } else if (type === 'cryo') {
    // crystal projector forks
    for (let i = -1; i <= 1; i++) {
      x.save();
      x.rotate(i * 0.34);
      x.beginPath();
      x.moveTo(S * 0.05, 0);
      x.lineTo(S * 0.34, 0);
      glowStroke(x, accent, 2.1, 11);
      x.restore();
    }
    poly(x, [[S * 0.30, -S * 0.045], [S * 0.40, 0], [S * 0.30, S * 0.045]]);
    glowFill(x, '#eaffff', 16);
    if (level >= 1) {
      for (const s of [-1, 1]) {
        x.beginPath();
        x.moveTo(S * 0.10, s * S * 0.14);
        x.lineTo(S * 0.22, s * S * 0.16);
        glowStroke(x, hexA(accent, 0.8), 1.4, 8);
      }
    }
    if (level >= 2) {
      x.beginPath();
      x.arc(0, 0, S * 0.26, -0.9, 0.9);
      x.setLineDash([4, 5]);
      glowStroke(x, hexA(accent, 0.85), 1.4, 10);
      x.setLineDash([]);
    }
  } else if (type === 'blast') {
    // heavy cannon with muzzle brake
    x.beginPath();
    x.roundRect(S * 0.02, -S * 0.085, S * 0.30, S * 0.17, 4);
    const metal = x.createLinearGradient(0, -S * 0.09, 0, S * 0.09);
    metal.addColorStop(0, '#4a3524');
    metal.addColorStop(0.5, '#2a1c12');
    metal.addColorStop(1, '#120b06');
    x.fillStyle = metal;
    x.fill();
    glowStroke(x, hexA(accent, 0.8), 1.4, 10);
    x.beginPath();
    x.roundRect(S * 0.30, -S * 0.11, S * 0.075, S * 0.22, 3);
    x.fillStyle = hexA(accent, 0.55);
    x.fill();
    glowStroke(x, '#ffd9a0', 1.1, 8);
    if (level >= 1) {
      x.beginPath();
      x.roundRect(S * 0.06, -S * 0.17, S * 0.23, S * 0.05, 2);
      x.fillStyle = '#1a1208';
      x.fill();
      glowStroke(x, hexA(accent, 0.55), 1, 6);
    }
    if (level >= 2) {
      x.beginPath();
      x.arc(-S * 0.06, S * 0.10, S * 0.075, 0, Math.PI * 2);
      x.fillStyle = '#2a1c12';
      x.fill();
      glowStroke(x, accent, 1.3, 9);
      for (let i = 0; i < 3; i++) {
        const t = S * 0.16 + i * S * 0.055;
        x.beginPath();
        x.moveTo(t, -S * 0.085);
        x.lineTo(t, S * 0.085);
        x.strokeStyle = hexA(accent, 0.45);
        x.lineWidth = 1.1;
        x.stroke();
      }
    }
  } else if (type === 'rail') {
    // twin rails + capacitor rings
    for (const s of [-1, 1]) {
      x.beginPath();
      x.moveTo(S * 0.04, s * S * 0.05);
      x.lineTo(S * 0.42, s * S * 0.05);
      glowStroke(x, accent, 2.6, 13);
    }
    x.beginPath();
    x.moveTo(S * 0.04, 0);
    x.lineTo(S * 0.42, 0);
    glowStroke(x, '#ffffff', 1.2, 12);
    for (let i = 0; i < (level >= 1 ? 4 : 2); i++) {
      const t = S * 0.12 + i * S * 0.085;
      x.beginPath();
      x.ellipse(t, 0, S * 0.017, S * 0.085, 0, 0, Math.PI * 2);
      x.strokeStyle = hexA(accent, 0.8);
      x.lineWidth = 1.2;
      x.stroke();
    }
    if (level >= 2) {
      x.beginPath();
      x.moveTo(S * 0.20, -S * 0.09);
      x.lineTo(S * 0.30, -S * 0.09);
      x.lineTo(S * 0.30, -S * 0.14);
      glowStroke(x, accent, 1.4, 10);
    }
  }
  x.restore();

  // hub core light (pulses in draw loop via additive overlay)
  x.beginPath();
  x.arc(0, 0, S * 0.075, 0, Math.PI * 2);
  glowFill(x, hexA(accent, 0.95), 18);
  return c;
}

// ===========================================================================
// ENEMIES — 6-frame animated sheets
// ===========================================================================
const enemyCache = new Map();
export const ENEMY_FRAMES = 6;

export function enemyFrames(type) {
  if (enemyCache.has(type)) return enemyCache.get(type);
  if (!hasDOM()) return null;
  const frames = [];
  for (let f = 0; f < ENEMY_FRAMES; f++) frames.push(buildEnemyFrame(type, f));
  const halos = frames.map(fr => bloom(fr, 7, 0.55));
  const set = { frames, halos };
  enemyCache.set(type, set);
  return set;
}

function buildEnemyFrame(type, frame) {
  const S = 96;
  const c = surface(S, S);
  const x = ctx2d(c);
  const p = frame / ENEMY_FRAMES;      // 0..1 animation phase
  const wave = Math.sin(p * Math.PI * 2);
  x.translate(S / 2, S / 2);
  const R = S * 0.30;

  if (type === 'scout') {
    const accent = PAL.scout;
    const s = 1 + wave * 0.09;
    x.scale(s, s);
    // jet flare behind
    const jet = x.createLinearGradient(-R * 2.2, 0, -R * 0.4, 0);
    jet.addColorStop(0, 'rgba(255,224,102,0)');
    jet.addColorStop(1, hexA(accent, 0.65 + 0.2 * wave));
    x.fillStyle = jet;
    poly(x, [[-R * 2.2, -R * 0.18], [-R * 0.5, -R * 0.42], [-R * 0.5, R * 0.42], [-R * 2.2, R * 0.18]]);
    x.fill();
    // hull
    poly(x, [[R * 1.25, 0], [-R * 0.85, -R * 0.92], [-R * 0.35, 0], [-R * 0.85, R * 0.92]]);
    const hull = x.createLinearGradient(-R, 0, R, 0);
    hull.addColorStop(0, '#3a2f08');
    hull.addColorStop(0.6, '#6b5510');
    hull.addColorStop(1, '#ffe066');
    x.fillStyle = hull;
    x.fill();
    glowStroke(x, accent, 1.6, 12);
    // inner energy core
    x.beginPath();
    x.arc(-R * 0.1, 0, R * 0.26 * (0.85 + wave * 0.15), 0, Math.PI * 2);
    glowFill(x, '#fffbe6', 16);
    // engine rings
    for (let i = 1; i <= 2; i++) {
      x.beginPath();
      x.arc(-R * (0.85 + i * 0.22), 0, R * 0.16 + i * 2, 0, Math.PI * 2);
      x.strokeStyle = hexA(accent, 0.5 - i * 0.12);
      x.lineWidth = 1.2;
      x.stroke();
    }
  } else if (type === 'brute') {
    const accent = PAL.brute;
    // heavy hex chassis
    poly(x, ngon(x, R * 1.08, 6, Math.PI / 6));
    const body = x.createRadialGradient(-R * 0.3, -R * 0.3, R * 0.2, 0, 0, R * 1.2);
    body.addColorStop(0, '#20304f');
    body.addColorStop(1, '#0a1224');
    x.fillStyle = body;
    x.fill();
    glowStroke(x, accent, 1.8, 12);

    // segmented armor plates
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + i * Math.PI / 3;
      const lift = Math.sin(p * Math.PI * 2 + i) * R * 0.04;
      x.save();
      x.rotate(a);
      x.translate(R * 0.72 + lift, 0);
      poly(x, [[0, -R * 0.24], [R * 0.30, -R * 0.16], [R * 0.30, R * 0.16], [0, R * 0.24]]);
      x.fillStyle = hexA(accent, 0.20);
      x.fill();
      x.strokeStyle = hexA(accent, 0.9);
      x.lineWidth = 1.2;
      x.stroke();
      x.restore();
    }
    // glowing seams
    x.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3;
      x.moveTo(-Math.cos(a) * R * 0.9, -Math.sin(a) * R * 0.9);
      x.lineTo(Math.cos(a) * R * 0.9, Math.sin(a) * R * 0.9);
    }
    x.strokeStyle = hexA(accent, 0.35);
    x.lineWidth = 1;
    x.stroke();
    // core eye
    x.beginPath();
    x.arc(0, 0, R * 0.30, 0, Math.PI * 2);
    glowFill(x, '#dbeafe', 18);
    x.beginPath();
    x.arc(0, 0, R * 0.30 + 3 + wave * 1.5, 0, Math.PI * 2);
    x.strokeStyle = hexA(accent, 0.7);
    x.lineWidth = 1.4;
    x.stroke();
  } else if (type === 'shielder') {
    const accent = PAL.shielder;
    // energy field
    const fieldR = R * 1.35;
    const fg = x.createRadialGradient(0, 0, fieldR * 0.55, 0, 0, fieldR);
    fg.addColorStop(0, 'rgba(124,231,200,0.02)');
    fg.addColorStop(0.75, hexA(accent, 0.14 + 0.05 * wave));
    fg.addColorStop(1, 'rgba(124,231,200,0)');
    x.fillStyle = fg;
    x.beginPath();
    x.arc(0, 0, fieldR, 0, Math.PI * 2);
    x.fill();
    for (let i = 0; i < 3; i++) {
      x.beginPath();
      x.arc(0, 0, fieldR * (0.72 + i * 0.11), p * Math.PI * 2 * (i % 2 ? -1 : 1) + i,
        p * Math.PI * 2 * (i % 2 ? -1 : 1) + i + 1.9);
      x.strokeStyle = hexA(accent, 0.55 - i * 0.14);
      x.lineWidth = 1.3;
      x.stroke();
    }
    // diamond hull
    poly(x, [[0, -R], [R * 0.72, 0], [0, R], [-R * 0.72, 0]]);
    const hull = x.createLinearGradient(-R, -R, R, R);
    hull.addColorStop(0, '#0d2a26');
    hull.addColorStop(1, '#08181c');
    x.fillStyle = hull;
    x.fill();
    glowStroke(x, accent, 1.7, 13);
    poly(x, [[0, -R * 0.5], [R * 0.36, 0], [0, R * 0.5], [-R * 0.36, 0]]);
    x.strokeStyle = hexA(accent, 0.8);
    x.lineWidth = 1.1;
    x.stroke();
    x.beginPath();
    x.arc(0, 0, R * 0.18 * (0.9 + wave * 0.12), 0, Math.PI * 2);
    glowFill(x, '#eafff8', 16);
  } else if (type === 'splitter' || type === 'mini') {
    const accent = type === 'mini' ? PAL.mini : PAL.splitter;
    const rr = type === 'mini' ? R * 0.62 : R;
    const pulse = 1 + wave * 0.07;
    // unstable aura
    const ag = x.createRadialGradient(0, 0, rr * 0.6, 0, 0, rr * 1.7);
    ag.addColorStop(0, hexA(accent, 0.25));
    ag.addColorStop(1, 'rgba(255,84,112,0)');
    x.fillStyle = ag;
    x.beginPath();
    x.arc(0, 0, rr * 1.7, 0, Math.PI * 2);
    x.fill();
    // sphere
    x.save();
    x.scale(pulse, pulse);
    const sg = x.createRadialGradient(-rr * 0.3, -rr * 0.35, rr * 0.1, 0, 0, rr);
    sg.addColorStop(0, '#ffd0d8');
    sg.addColorStop(0.45, '#ff5470');
    sg.addColorStop(1, '#5c0a1a');
    x.beginPath();
    x.arc(0, 0, rr, 0, Math.PI * 2);
    x.fillStyle = sg;
    x.fill();
    glowStroke(x, accent, 1.5, 14);
    // cracks
    x.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + p * 0.6;
      x.moveTo(0, 0);
      x.lineTo(Math.cos(a) * rr * 0.35, Math.sin(a) * rr * 0.35);
      x.lineTo(Math.cos(a + 0.25) * rr * 0.9, Math.sin(a + 0.25) * rr * 0.9);
    }
    x.strokeStyle = 'rgba(255,255,255,0.75)';
    x.lineWidth = 1.1;
    x.stroke();
    x.restore();
    // orbiting debris
    for (let i = 0; i < 3; i++) {
      const a = p * Math.PI * 2 + (i / 3) * Math.PI * 2;
      x.beginPath();
      x.arc(Math.cos(a) * rr * 1.35, Math.sin(a) * rr * 1.35, 1.8, 0, Math.PI * 2);
      glowFill(x, '#ffd0d8', 8);
    }
  } else if (type === 'disruptor') {
    // EMP: a squat emitter with an arcing purple coil
    const accent = PAL.emp;
    x.rotate(p * Math.PI * 2 * 0.25);
    poly(x, ngon(x, R * 0.95, 8, Math.PI / 8));
    const hull = x.createLinearGradient(-R, -R, R, R);
    hull.addColorStop(0, '#2a1240');
    hull.addColorStop(1, '#120a20');
    x.fillStyle = hull;
    x.fill();
    glowStroke(x, accent, 1.6, 12);
    // coil rings
    for (let i = 1; i <= 2; i++) {
      x.beginPath();
      x.arc(0, 0, R * 0.28 * i, 0, Math.PI * 2);
      x.strokeStyle = hexA(accent, 0.7 - i * 0.15);
      x.lineWidth = 1.2;
      x.stroke();
    }
    // arc spikes
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + p * 2;
      const len = R * (0.55 + 0.35 * Math.abs(Math.sin(p * Math.PI * 2 + i)));
      x.beginPath();
      x.moveTo(Math.cos(a) * R * 0.42, Math.sin(a) * R * 0.42);
      x.lineTo(Math.cos(a + 0.12) * len, Math.sin(a + 0.12) * len);
      x.strokeStyle = 'rgba(216,180,254,0.85)';
      x.lineWidth = 1.3;
      x.stroke();
    }
    x.beginPath();
    x.arc(0, 0, R * 0.16 * (0.85 + wave * 0.3), 0, Math.PI * 2);
    glowFill(x, '#f5e8ff', 18);
  } else if (type === 'medic') {
    // a hovering drone with rotor blades and a green cross
    const accent = PAL.medic;
    const lift = -wave * 1.2;
    x.translate(0, lift);
    // rotors
    for (const sx of [-1, 1]) {
      x.beginPath();
      x.ellipse(sx * R * 0.85, -R * 0.42, R * 0.5, R * 0.1, p * Math.PI * 2 * sx, 0, Math.PI * 2);
      x.strokeStyle = hexA(accent, 0.5);
      x.lineWidth = 1.2;
      x.stroke();
    }
    // body
    poly(x, [[-R * 0.8, -R * 0.18], [R * 0.8, -R * 0.18], [R * 0.55, R * 0.5], [-R * 0.55, R * 0.5]]);
    const hull = x.createLinearGradient(0, -R, 0, R);
    hull.addColorStop(0, '#0b2a1a');
    hull.addColorStop(1, '#07160f');
    x.fillStyle = hull;
    x.fill();
    glowStroke(x, accent, 1.5, 12);
    // cross
    x.fillStyle = hexA(accent, 0.95);
    x.fillRect(-R * 0.09, -R * 0.34, R * 0.18, R * 0.5);
    x.fillRect(-R * 0.28, -R * 0.12, R * 0.56, R * 0.18);
    // underglow
    x.beginPath();
    x.ellipse(0, R * 0.62, R * 0.5, R * 0.12, 0, 0, Math.PI * 2);
    glowFill(x, hexA(accent, 0.5), 14);
  } else if (type === 'phantom') {
    // PHASE RUNNER: a thin arrow that trails into static
    const accent = PAL.phase;
    const fade = 0.55 + 0.45 * wave;
    for (let i = 3; i >= 1; i--) {
      x.globalAlpha = 0.14 * i * fade;
      poly(x, [[R * 0.9 - i * R * 0.36, 0], [-R * 0.3 - i * R * 0.36, -R * 0.45], [-R * 0.05 - i * R * 0.36, 0], [-R * 0.3 - i * R * 0.36, R * 0.45]]);
      x.fillStyle = hexA(accent, 0.5);
      x.fill();
    }
    x.globalAlpha = 1;
    poly(x, [[R * 1.15, 0], [-R * 0.75, -R * 0.78], [-R * 0.35, 0], [-R * 0.75, R * 0.78]]);
    const hull = x.createLinearGradient(-R, 0, R, 0);
    hull.addColorStop(0, '#1a1f45');
    hull.addColorStop(1, '#a5b4fc');
    x.fillStyle = hull;
    x.fill();
    glowStroke(x, accent, 1.5, 12);
    x.beginPath();
    x.arc(R * 0.15, 0, R * 0.17 * (0.8 + wave * 0.2), 0, Math.PI * 2);
    glowFill(x, '#eef2ff', 14);
  }
  return c;
}

// floating HP bar sprite (green → amber → red), stretched at draw time
export function hpBarSprite(w = 64, h = 8) {
  if (!hasDOM()) return null;
  const c = surface(w, h);
  const x = ctx2d(c);
  x.fillStyle = 'rgba(4,8,16,0.85)';
  x.roundRect ? x.roundRect(0, 0, w, h, 3) : x.rect(0, 0, w, h);
  x.fill();
  const g = x.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#b6ffcf');
  g.addColorStop(0.5, '#42e07a');
  g.addColorStop(1, '#0f8f3f');
  x.fillStyle = g;
  x.fillRect(1, 1, w - 2, h - 2);
  x.strokeStyle = 'rgba(180,255,210,0.7)';
  x.lineWidth = 1;
  x.strokeRect(0.5, 0.5, w - 1, h - 1);
  return c;
}

// ===========================================================================
// PROJECTILES & FX particles
// ===========================================================================
const projCache = new Map();

export function cryoCrystalFrames() {
  if (projCache.has('cryo')) return projCache.get('cryo');
  if (!hasDOM()) { const stub = [[surface(8,8)]] [0]; projCache.set('cryo', stub); return stub; }
  const frames = [];
  for (let i = 0; i < 4; i++) {
    const S = 48;
    const c = surface(S, S);
    const x = ctx2d(c);
    x.translate(S / 2, S / 2);
    x.rotate((i / 4) * Math.PI * 0.5);
    poly(x, [[0, -S * 0.30], [S * 0.16, 0], [0, S * 0.30], [-S * 0.16, 0]]);
    const g = x.createLinearGradient(-S * 0.16, 0, S * 0.16, 0);
    g.addColorStop(0, '#e6fbff');
    g.addColorStop(0.5, PAL.cryo);
    g.addColorStop(1, '#2f7fa8');
    x.fillStyle = g;
    x.fill();
    glowStroke(x, PAL.cryo, 1.6, 14);
    x.beginPath();
    x.moveTo(0, -S * 0.30);
    x.lineTo(0, S * 0.30);
    x.strokeStyle = 'rgba(255,255,255,0.85)';
    x.lineWidth = 1;
    x.stroke();
    frames.push(c);
  }
  projCache.set('cryo', frames);
  return frames;
}

export function blastFireballFrames() {
  if (projCache.has('blast')) return projCache.get('blast');
  if (!hasDOM()) { const stub = [surface(8,8)]; projCache.set('blast', stub); return stub; }
  const frames = [];
  for (let i = 0; i < 5; i++) {
    const S = 64;
    const c = surface(S, S);
    const x = ctx2d(c);
    const t = i / 4;
    x.translate(S / 2, S / 2);
    const r = S * (0.14 + t * 0.20);
    const g = x.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.6);
    g.addColorStop(0, 'rgba(255,255,235,1)');
    g.addColorStop(0.35, hexA('#ffd166', 0.95));
    g.addColorStop(0.7, hexA('#ff6b2b', 0.55));
    g.addColorStop(1, 'rgba(120,20,0,0)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(0, 0, r * 1.6, 0, Math.PI * 2);
    x.fill();
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + t * 2;
      x.beginPath();
      x.arc(Math.cos(a) * r * 1.1, Math.sin(a) * r * 1.1, r * 0.22, 0, Math.PI * 2);
      x.fillStyle = hexA('#ffb066', 0.5 - t * 0.3);
      x.fill();
    }
    frames.push(c);
  }
  projCache.set('blast', frames);
  return frames;
}

export function particleSprite(kind) {
  const key = 'p-' + kind;
  if (projCache.has(key)) return projCache.get(key);
  if (!hasDOM()) { const stub = surface(8,8); projCache.set(key, stub); return stub; }
  const S = 32;
  const c = surface(S, S);
  const x = ctx2d(c);
  x.translate(S / 2, S / 2);
  const colors = {
    spark: ['#ffffff', PAL.spark, '#1b5f7a'],
    ember: ['#fff6cc', '#ffb347', '#7c2d00'],
    smoke: ['rgba(140,150,180,0.55)', 'rgba(60,66,90,0.25)', 'rgba(20,22,34,0)'],
    shard: ['#ffffff', PAL.cryo, '#2f7fa8'],
    violet: ['#ffffff', PAL.rail, '#4b1d7a'],
    tox: ['#f7ffd6', PAL.tox, '#2f4a02'],
    heal: ['#ffffff', '#7ee7a0', '#0d5a2a']
  }[kind] || ['#fff', '#888', '#000'];
  const g = x.createRadialGradient(0, 0, 1, 0, 0, S / 2);
  g.addColorStop(0, colors[0]);
  g.addColorStop(0.35, colors[1]);
  g.addColorStop(1, colors[2]);
  if (kind === 'shard') {
    poly(x, [[0, -S * 0.42], [S * 0.16, 0], [0, S * 0.42], [-S * 0.16, 0]]);
    x.fillStyle = g;
    x.fill();
    glowStroke(x, '#eafcff', 1.2, 8);
  } else {
    x.beginPath();
    x.arc(0, 0, S / 2, 0, Math.PI * 2);
    x.fillStyle = g;
    x.fill();
  }
  projCache.set(key, c);
  return c;
}

// ===========================================================================
// MAP & UI SPRITES
// ===========================================================================
export function pathPulseSprite() {
  if (projCache.has('pathpulse')) return projCache.get('pathpulse');
  if (!hasDOM()) return null;
  const W = 128, H = 24;
  const c = surface(W, H);
  const x = ctx2d(c);
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(142,124,255,0)');
  g.addColorStop(0.45, 'rgba(180,168,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.55, 'rgba(180,168,255,0.55)');
  g.addColorStop(1, 'rgba(142,124,255,0)');
  x.fillStyle = g;
  x.fillRect(0, H * 0.35, W, H * 0.3);
  x.shadowColor = '#b3a6ff';
  x.shadowBlur = 10;
  x.fillRect(0, H * 0.42, W, H * 0.16);
  projCache.set('pathpulse', c);
  return c;
}

// HUD button sprite: neon chassis, two palettes (idle cyan → hover magenta)
export function buttonSprite(label, { hover = false, locked = false, w = 132, h = 44 } = {}) {
  if (!hasDOM()) return null;
  const c = surface(w, h);
  const x = ctx2d(c);
  const accent = locked ? '#5b6480' : hover ? '#ff5cf0' : '#5ee9ff';
  const pad = 6;
  x.translate(w / 2, h / 2);

  // chassis with clipped corners
  const cut = 8;
  const path = () => {
    x.beginPath();
    x.moveTo(-w / 2 + pad + cut, -h / 2 + pad);
    x.lineTo(w / 2 - pad, -h / 2 + pad);
    x.lineTo(w / 2 - pad, h / 2 - pad - cut);
    x.lineTo(w / 2 - pad - cut, h / 2 - pad);
    x.lineTo(-w / 2 + pad, h / 2 - pad);
    x.lineTo(-w / 2 + pad, -h / 2 + pad + cut);
    x.closePath();
  };
  path();
  const bg = x.createLinearGradient(0, -h / 2, 0, h / 2);
  bg.addColorStop(0, hexA(accent, hover ? 0.22 : 0.16));
  bg.addColorStop(1, 'rgba(6,10,22,0.92)');
  x.fillStyle = bg;
  x.fill();
  glowStroke(x, accent, 1.4, hover ? 16 : 9);

  // inner scanline
  x.globalAlpha = 0.25;
  x.fillStyle = accent;
  x.fillRect(-w / 2 + pad + 2, h / 2 - pad - 8, w - pad * 2 - 4, 1);
  x.globalAlpha = 1;

  // corner ticks
  for (const [sx, sy] of [[-1, -1], [1, 1]]) {
    x.beginPath();
    x.moveTo(sx * (w / 2 - pad - 16), sy * (h / 2 - pad));
    x.lineTo(sx * (w / 2 - pad), sy * (h / 2 - pad));
    x.strokeStyle = accent;
    x.lineWidth = 1.6;
    x.stroke();
  }

  // label
  x.font = '700 13px "Rajdhani", system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = locked ? '#7d86ad' : accent;
  x.shadowColor = accent;
  x.shadowBlur = 10;
  x.fillText(label.toUpperCase(), 0, 1);
  return c;
}

// small round icon button sprite (speed, pause, play)
export function iconButtonSprite(kind, { hover = false } = {}) {
  if (!hasDOM()) return null;
  const S = 48;
  const c = surface(S, S);
  const x = ctx2d(c);
  const accent = hover ? '#ff5cf0' : '#5ee9ff';
  x.translate(S / 2, S / 2);
  poly(x, ngon(x, S * 0.40, 6, Math.PI / 6));
  const g = x.createLinearGradient(0, -S / 2, 0, S / 2);
  g.addColorStop(0, hexA(accent, 0.20));
  g.addColorStop(1, 'rgba(6,10,22,0.92)');
  x.fillStyle = g;
  x.fill();
  glowStroke(x, accent, 1.4, hover ? 16 : 9);

  x.fillStyle = accent;
  x.shadowColor = accent;
  x.shadowBlur = 10;
  if (kind === 'play') {
    poly(x, [[-S * 0.10, -S * 0.16], [S * 0.17, 0], [-S * 0.10, S * 0.16]]);
    x.fill();
  } else if (kind === 'pause') {
    x.fillRect(-S * 0.12, -S * 0.15, S * 0.07, S * 0.30);
    x.fillRect(S * 0.05, -S * 0.15, S * 0.07, S * 0.30);
  } else if (kind === 'speed') {
    for (const dx of [-0.14, 0.02]) {
      poly(x, [[S * dx, -S * 0.15], [S * (dx + 0.17), 0], [S * dx, S * 0.15]]);
      x.fill();
    }
  }
  return c;
}

// locked overlay for gated towers
export function lockOverlaySprite() {
  if (projCache.has('lock')) return projCache.get('lock');
  const S = 128;
  const c = surface(S, S);
  const x = ctx2d(c);
  x.translate(S / 2, S / 2);
  x.fillStyle = 'rgba(4,7,16,0.72)';
  x.fillRect(-S / 2, -S / 2, S, S);
  // padlock
  x.strokeStyle = '#8f9bc4';
  x.lineWidth = 6;
  x.beginPath();
  x.arc(0, -8, 17, Math.PI, 0);
  x.stroke();
  x.fillStyle = '#59647f';
  x.beginPath();
  x.roundRect(-24, -8, 48, 40, 6);
  x.fill();
  x.strokeStyle = '#a9b6dd';
  x.lineWidth = 2;
  x.stroke();
  // keyhole
  x.fillStyle = '#0b1020';
  x.beginPath();
  x.arc(0, 6, 6, 0, Math.PI * 2);
  x.fill();
  x.fillRect(-2.5, 6, 5, 14);
  projCache.set('lock', c);
  return c;
}

// pre-render everything the HUD needs, as data URLs
// square icon panel used by the tower dock: pure art, no baked-in text, so the
// name can be real DOM text that never gets clipped at small sizes
export function towerIconDataURL(type, level = 1, { locked = false } = {}) {
  if (!hasDOM()) return '';
  const S = 64;
  const c = surface(S, S);
  const x = ctx2d(c);
  const set = towerSprites(type, level);
  if (!set) return '';
  x.save();
  if (locked) x.globalAlpha = 0.45;
  // Platform and turret are both square art on the board, so they must be
  // drawn square here too. Drawing the platform into a wide, short rectangle
  // (and then letting CSS stretch the whole icon into a dock card) flattened
  // the tower twice over.
  const pw = S * 0.78;
  x.drawImage(set.platform, (S - pw) / 2, S - pw, pw, pw);
  const tw = S * 0.62;
  x.drawImage(set.turret, (S - tw) / 2, S * 0.06, tw, tw);
  x.restore();
  return c.toDataURL();
}

export function buttonDataURL(label, opts) {
  const c = buttonSprite(label, opts);
  return c ? c.toDataURL() : '';
}

export function warmAtlas() {
  if (!hasDOM()) return;
  for (const t of TOWER_TYPES) for (let l = 0; l < 3; l++) towerSprites(t, l);
  for (const e of ['scout', 'brute', 'shielder', 'splitter', 'mini']) enemyFrames(e);
  cryoCrystalFrames();
  blastFireballFrames();
  for (const p of ['spark', 'ember', 'smoke', 'shard', 'violet', 'tox', 'heal']) particleSprite(p);
  hpBarSprite();
  pathPulseSprite();
  lockOverlaySprite();
}

export { TOWER_TYPES, bloom, poly, ngon, glowStroke, glowFill };
