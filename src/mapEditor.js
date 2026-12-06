// ---------------------------------------------------------------------------
// Map editor: click tiles to draw a lane, test it immediately, or publish it
// to the community table.
//
// The editor keeps its own list of corner points (not a per-tile path), which
// mirrors how every preset is authored and keeps what gets published small.
// Clicking extends the current straight run; clicking elsewhere starts a new
// corner, and an L-shaped move is split into two axis-aligned runs so the
// engine's line walker is never asked to handle a diagonal.
// ---------------------------------------------------------------------------
import { validateMapDef, customMap, registerMap } from './config.js';
import { meta } from './meta.js';
import { net } from './net.js';

const TILE = 28;             // editor pixel size per cell
const $ = id => document.getElementById(id);

const state = {
  cols: 26, rows: 18,
  points: [],                // [[x, y], ...] corner to corner
  hover: null,
  error: '',
  open: false
};

let rerender = () => {};

export function initMapEditor({ toast, onTest } = {}) {
  const modal = $('editorModal');
  const canvas = $('editorCanvas');
  if (!modal || !canvas) return null;
  rerender = () => { paintInfo(); };

  $('openEditor').onclick = () => {
    modal.classList.remove('hidden');
    state.open = true;
    syncSizeFromSelect();
    sizeCanvas();
    draw();
    loadCommunity();
  };
  $('editorClose').onclick = () => { modal.classList.add('hidden'); state.open = false; };
  modal.onclick = e => { if (e.target === modal) { modal.classList.add('hidden'); state.open = false; } };

  $('editorSize').onchange = () => {
    syncSizeFromSelect();
    // a grid resize invalidates any drawn path
    state.points = [];
    state.error = '';
    sizeCanvas();
    draw();
  };
  $('editorUndo').onclick = () => {
    if (!state.points.length) return;
    // undo one corner; if the last click extended a straight run, step back
    state.points.pop();
    state.error = '';
    draw();
  };
  $('editorClear').onclick = () => { state.points = []; state.error = ''; draw(); };
  $('editorTest').onclick = () => {
    const def = definition();
    const bad = validateMapDef(def);
    if (bad) { state.error = bad; paintInfo(); return; }
    const map = customMap(def);
    registerMap(map);
    modal.classList.add('hidden');
    state.open = false;
    onTest?.(map, def);
  };
  $('editorPublish').onclick = async () => {
    const def = definition();
    const bad = validateMapDef(def);
    if (bad) { state.error = bad; paintInfo(); return; }
    if (!def.name || def.name.trim().length < 3) { state.error = 'Give the map a name first'; paintInfo(); return; }
    // publishing is an email-session action now; there is no nickname to give
    if (!meta.isSignedIn) { state.error = 'Sign in with your email to publish'; paintInfo(); return; }
    const btn = $('editorPublish');
    btn.disabled = true;
    btn.textContent = 'PUBLISHING…';
    try {
      const res = await net.publishMap({
        name: def.name.trim(), cols: def.cols, rows: def.rows,
        path: def.path, air: def.air, nickname: meta.state.nickname
      });
      state.error = '';
      if (res?.ok) {
        // publishing earns the Map Architect badge locally too
        if (!meta.state.badges.includes('maparchitect')) {
          meta._set({ badges: [...meta.state.badges, 'maparchitect'] });
        }
        toast?.('Map published — Map Architect badge unlocked');
        loadCommunity();
      } else {
        state.error = res?.error || 'Could not publish';
      }
    } catch {
      state.error = 'Offline — publishing needs a connection';
    } finally {
      btn.disabled = false;
      btn.textContent = 'PUBLISH';
      paintInfo();
    }
  };

  // ---- drawing
  canvas.addEventListener('mousemove', e => {
    state.hover = cellAt(e);
    draw();
  });
  canvas.addEventListener('mouseleave', () => { state.hover = null; draw(); });
  canvas.addEventListener('click', e => addPoint(cellAt(e)));

  sizeCanvas();
  draw();
  return { open: () => { modal.classList.remove('hidden'); state.open = true; } };
}

function syncSizeFromSelect() {
  const [c, r] = ($('editorSize').value || '26x18').split('x').map(Number);
  state.cols = c; state.rows = r;
}

function sizeCanvas() {
  const canvas = $('editorCanvas');
  if (!canvas) return;
  canvas.width = state.cols * TILE;
  canvas.height = state.rows * TILE;
  // CSS scales the backing store to whatever width the sheet has
  canvas.style.aspectRatio = `${state.cols} / ${state.rows}`;
}

function cellAt(e) {
  const canvas = $('editorCanvas');
  const r = canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) / r.width * state.cols);
  const y = Math.floor((e.clientY - r.top) / r.height * state.rows);
  if (x < 0 || y < 0 || x >= state.cols || y >= state.rows) return null;
  return { x, y };
}

// Every click is a corner. The very first click may sit on the edge column to
// represent an off-board entry; from then on, moves are forced axis-aligned.
function addPoint(cell) {
  if (!cell) return;
  state.error = '';
  const pts = state.points;

  if (!pts.length) {
    pts.push([cell.x, cell.y]);
    draw();
    return;
  }

  const [lx, ly] = pts[pts.length - 1];
  if (lx === cell.x && ly === cell.y) return;

  if (lx !== cell.x && ly !== cell.y) {
    // an L: walk the longer axis first, then the shorter one
    const dx = Math.abs(cell.x - lx), dy = Math.abs(cell.y - ly);
    if (dx >= dy) {
      if (cell.x !== lx) pts.push([cell.x, ly]);
      pts.push([cell.x, cell.y]);
    } else {
      if (cell.y !== ly) pts.push([lx, cell.y]);
      pts.push([cell.x, cell.y]);
    }
  } else {
    pts.push([cell.x, cell.y]);
  }
  draw();
}

// The editor's corner list -> a publishable definition. The entry is pushed one
// tile off the board so enemies walk in from outside, and the air lane reuses
// the ground lane (flying units simply follow the same shape).
function definition() {
  const pts = state.points.map(p => [...p]);
  let path = pts;
  if (pts.length >= 2) {
    const [x0, y0] = pts[0];
    const [x1, y1] = pts[1];
    // if the first click was on the edge, extend it outward
    if (x0 === 0 && y0 === y1) path = [[-1, y0], ...pts];
    else if (y0 === 0 && x0 === x1) path = [[x0, -1], ...pts];
  }
  return {
    name: $('editorName')?.value || '',
    cols: state.cols, rows: state.rows,
    path,
    air: path
  };
}

// ------------------------------------------------------------------- painting
function draw() {
  if (typeof document === 'undefined') return;   // logic is testable without a DOM
  const canvas = $('editorCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const S = TILE;
  const W = state.cols * S, H = state.rows * S;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#080c16';
  ctx.fillRect(0, 0, W, H);

  // grid
  ctx.strokeStyle = 'rgba(126,160,220,0.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= state.cols; x++) {
    ctx.beginPath(); ctx.moveTo(x * S + 0.5, 0); ctx.lineTo(x * S + 0.5, H); ctx.stroke();
  }
  for (let y = 0; y <= state.rows; y++) {
    ctx.beginPath(); ctx.moveTo(0, y * S + 0.5); ctx.lineTo(W, y * S + 0.5); ctx.stroke();
  }

  // the lane, filled per tile so it reads like the game board
  const tiles = laneTiles(state.points);
  for (const key of tiles) {
    const [x, y] = key.split(',').map(Number);
    if (x < 0 || y < 0 || x >= state.cols || y >= state.rows) continue;
    ctx.fillStyle = 'rgba(126,231,255,0.16)';
    ctx.fillRect(x * S + 1, y * S + 1, S - 2, S - 2);
  }
  // centre line
  if (state.points.length >= 2) {
    ctx.save();
    ctx.strokeStyle = 'rgba(159,228,255,0.85)';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(126,231,255,0.8)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    state.points.forEach(([x, y], i) => {
      const px = x * S + S / 2, py = y * S + S / 2;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke();
    ctx.restore();
  }

  // corner markers
  state.points.forEach(([x, y], i) => {
    const last = i === state.points.length - 1;
    ctx.beginPath();
    ctx.arc(x * S + S / 2, y * S + S / 2, last ? 6 : 3.4, 0, Math.PI * 2);
    ctx.fillStyle = last ? '#ffcf7a' : '#9fe4ff';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
  });

  // entry + core markers
  if (state.points.length) {
    const [x0, y0] = state.points[0];
    const [xl, yl] = state.points[state.points.length - 1];
    marker(ctx, x0, y0, '#7ee7a0', 'IN');
    marker(ctx, xl, yl, '#ffcf7a', 'CORE');
  }

  // hover cell
  if (state.hover) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(state.hover.x * S + 1.5, state.hover.y * S + 1.5, S - 3, S - 3);
  }

  paintInfo();
  rerender?.();
}

function marker(ctx, x, y, color, label) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.fillRect(x * TILE + TILE / 2 - 7, y * TILE + TILE / 2 - 7, 14, 14);
  ctx.restore();
  ctx.fillStyle = 'rgba(8,12,22,0.9)';
  ctx.font = '700 7px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, x * TILE + TILE / 2, y * TILE + TILE / 2 + 2.5);
}

function laneTiles(points) {
  const out = new Set();
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    let x = ax, y = ay;
    out.add(x + ',' + y);
    let guard = 0;
    while (x !== bx || y !== by) {
      x += dx; y += dy;
      out.add(x + ',' + y);
      if (++guard > 4096) break;
    }
  }
  return out;
}

function paintInfo() {
  const info = $('editorInfo');
  const err = $('editorError');
  if (!info) return;
  const def = definition();
  const tiles = laneTiles(def.path).size;
  const bad = state.points.length < 2 ? 'click the left edge to begin' : validateMapDef(def);
  info.textContent = `${tiles} tiles · ${state.cols} x ${state.rows}` + (bad ? '' : ' · ready');
  if (err) err.textContent = state.error || (state.points.length >= 2 && bad ? bad : '');
}

// --------------------------------------------------------------- community
async function loadCommunity() {
  const box = $('communityList');
  if (!box) return;
  box.innerHTML = '<div class="muted tiny">Loading…</div>';
  try {
    const maps = (await net.communityMaps(20)) || [];
    if (!maps.length) { box.innerHTML = '<div class="muted tiny">No community maps yet — publish the first.</div>'; return; }
    box.innerHTML = '';
    maps.forEach(m => {
      const row = document.createElement('div');
      row.className = 'communityRow';
      row.innerHTML = `<span class="cmName">${esc(m.name)}</span>
        <span class="cmMeta">${esc(m.author)} · ${m.cols}×${m.rows}${m.plays ? ` · ${m.plays} plays` : ''}</span>
        <button class="btn" data-play="${m.id}">PLAY</button>`;
      box.appendChild(row);
    });
    box.querySelectorAll('[data-play]').forEach(b => {
      b.onclick = () => {
        const m = maps.find(x => String(x.id) === b.dataset.play);
        if (!m) return;
        try {
          // customMap() runs the full validator on server data; only the shape
          // it needs is checked here so a corrupt row gives a readable reason
          if (!Array.isArray(m.path) || m.path.length < 2) throw new Error('the lane is missing');
          const map = customMap({ id: m.id, name: m.name || 'Community map', cols: m.cols, rows: m.rows, path: m.path, air: m.air || m.path });
          registerMap(map);
          $('editorModal').classList.add('hidden');
          state.open = false;
          window.__castalePlayCustomMap?.(map);
        } catch (e) {
          const err = $('editorError');
          if (err) err.textContent = 'That map is not valid: ' + e.message;
        }
      };
    });
  } catch {
    box.innerHTML = '<div class="muted tiny">Could not load community maps — offline.</div>';
  }
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Exposed for tests: the pure path-building logic without touching the DOM.
export const editorLogic = { laneTiles, addPointTo: (pts, cell) => { const saved = state.points; state.points = pts; addPoint(cell); const out = state.points; state.points = saved; return out; } };
export const editorState = state;
