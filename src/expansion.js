// ---------------------------------------------------------------------------
// Expansion-pack UI: commander powers, the draft cards, the 1v1 send-a-wave
// drawer, the daily challenge button and the two easter eggs.
//
// main.js keeps owning the game loop and the network; this module only paints
// and forwards input, so the DOM ids stay in one place and the engine stays
// free of `document`.
// ---------------------------------------------------------------------------
import { POWERS, POWER_ORDER, cooldownFraction, isReady } from './powers.js';
import { CARDS } from './draft.js';
import { ATTACKS, ATTACK_ORDER } from './attacks.js';
import { dailyRules, todayKey, dailyLabel } from './daily.js';
import { makeCheatWatcher, relicTileFor, RELIC_HITS, RELIC_KEY, PARTY_KEY } from './secrets.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Late-bound hooks so this module never imports main.js (a cycle). */
export const hooks = {
  getGame: () => null,
  toast: () => {},
  onAim: () => {},          // (powerKey | null) => void  — board takes over
  castAt: () => {},         // (powerKey, x, y) => void
  sendAttack: () => {},     // (kind) => { ok, msg }
  refreshHud: () => {},
  playChime: () => {},
  setParty: () => {}
};

// ---------------------------------------------------------------------------
// Commander powers
// ---------------------------------------------------------------------------
let aiming = null;          // power key waiting for a board click
let ringAcc = 0;

export function initPowers() {
  const bar = $('powerBtns');
  if (!bar) return;
  bar.innerHTML = '';
  for (const key of POWER_ORDER) {
    const def = POWERS[key];
    const b = el('button', 'powerBtn');
    b.dataset.power = key;
    b.title = `${def.name} — ${def.hotkey}`;
    b.innerHTML =
      `<span class="pwRing" aria-hidden="true"></span>` +
      `<span class="pwGlyph">${def.glyph}</span>` +
      `<span class="pwKey">${def.hotkey}</span>` +
      `<span class="pwCd"></span>`;
    b.addEventListener('click', () => arm(key));
    bar.appendChild(b);
  }
  paintPowers(true);
}

/** Arm a power: EMP waits for a board click, the others fire immediately. */
export function arm(key) {
  const g = hooks.getGame();
  if (!g) return;
  const def = POWERS[key];
  if (!def) return;
  if (aiming === key) return disarm();
  if (!g.canCast(key)) {
    const left = Math.ceil(Number(g.powers?.left?.[key]) || 0);
    hooks.toast(`${def.name} recharging — ${left}s`);
    return;
  }
  if (def.target) {
    aiming = key;
    document.body.classList.add('aiming-power');
    const hint = $('powerHint');
    if (hint) { hint.textContent = `${def.name} — click the track`; hint.classList.add('armed'); }
    paintPowers(true);
    return;
  }
  fire(key);
}

export function disarm() {
  if (!aiming) return;
  aiming = null;
  document.body.classList.remove('aiming-power');
  const hint = $('powerHint');
  if (hint) { hint.textContent = 'Q · W · E'; hint.classList.remove('armed'); }
  paintPowers(true);
}

export function pendingAim() { return aiming; }

/** Called by the board click handler: returns true when the click was a cast. */
export function castAimedAt(x, y) {
  if (!aiming) return false;
  const key = aiming;
  fire(key, { x, y });
  return true;
}

function fire(key, at) {
  const g = hooks.getGame();
  if (!g) return;
  const res = g.castPower(key, at);
  if (!res.ok) { hooks.toast(res.msg || 'Cannot use that'); return; }
  disarm();
  hooks.toast(POWERS[key].name + ' engaged');
  paintPowers(true);
}

/** Per-frame paint, throttled to ~12Hz: the text + conic sweep are enough. */
export function paintPowers(force = false, dt = 0) {
  ringAcc += dt;
  if (!force && ringAcc < 0.08) return;
  ringAcc = 0;
  const g = hooks.getGame();
  const bar = $('powerBtns');
  if (!bar) return;
  for (const b of bar.children) {
    const key = b.dataset.power;
    const def = POWERS[key];
    const left = Math.max(0, Number(g?.powers?.left?.[key]) || 0);
    const ready = !!g && isReady(key, g.powers);
    b.classList.toggle('cooling', !ready);
    b.classList.toggle('ready', ready);
    b.classList.toggle('aiming', aiming === key);
    b.disabled = !g;
    const frac = cooldownFraction(key, g?.powers);
    b.style.setProperty('--cd', (frac * 360).toFixed(1) + 'deg');
    const cd = b.querySelector('.pwCd');
    if (cd) cd.textContent = left > 0 ? (left >= 10 ? Math.ceil(left) : left.toFixed(1)) : '';
    b.title = `${def.name} — ${def.hotkey}${left > 0 ? ` (${Math.ceil(left)}s)` : ''}`;
  }
}

// ---------------------------------------------------------------------------
// Roguelike draft
// ---------------------------------------------------------------------------
let draftKeyHandler = null;

export function showDraft(draft) {
  const modal = $('draftModal');
  const box = $('draftCards');
  if (!modal || !box || !draft) return;
  box.innerHTML = '';
  for (const key of draft.offer) {
    const card = CARDS[key];
    if (!card) continue;
    const b = el('button', 'draftCard');
    b.dataset.card = key;
    b.innerHTML =
      `<span class="draftGlyph" style="color:${card.color}">${card.glyph}</span>` +
      `<span class="draftName">${esc(card.name)}</span>` +
      `<span class="draftDesc">${esc(card.desc)}</span>` +
      `<span class="draftRibbon">PERMANENT · THIS RUN</span>`;
    b.addEventListener('click', () => pick(key));
    box.appendChild(b);
  }
  const g = hooks.getGame();
  const foot = $('draftFoot');
  if (foot) foot.textContent = `Wave ${draft.wave} · card ${(g?.cards?.length || 0) + 1} of 5 this run`;
  modal.classList.remove('hidden');
  // 1/2/3 pick a card, so the draft is playable without a mouse
  draftKeyHandler = e => {
    const i = ['1', '2', '3'].indexOf(e.key);
    if (i >= 0 && draft.offer[i]) { e.preventDefault(); pick(draft.offer[i]); }
    if (e.key === 'Escape') e.preventDefault();   // a card is not a decision you can dodge
  };
  document.addEventListener('keydown', draftKeyHandler);
}

function pick(key) {
  const g = hooks.getGame();
  if (!g) return;
  const res = g.takeCard(key);
  if (!res.ok) { hooks.toast(res.msg || 'Card refused'); return; }
  $('draftModal')?.classList.add('hidden');
  if (draftKeyHandler) { document.removeEventListener('keydown', draftKeyHandler); draftKeyHandler = null; }
  hooks.playChime();
  hooks.toast(`${CARDS[key].name} acquired`);
  hooks.refreshHud();
}

export function hideDraft() {
  $('draftModal')?.classList.add('hidden');
  if (draftKeyHandler) { document.removeEventListener('keydown', draftKeyHandler); draftKeyHandler = null; }
}

// ---------------------------------------------------------------------------
// 1v1: opponent bar + send-a-wave drawer
// ---------------------------------------------------------------------------
export function paintOpponent(rival) {
  const bar = $('oppBar');
  if (!bar) return;
  const g = hooks.getGame();
  const live = g && g.mode === 'versus';
  bar.classList.toggle('hidden', !live);
  if (!live) return;
  const lives = Number(rival?.lives);
  const wave = Number(rival?.wave);
  const score = Number(rival?.score);
  const set = (id, v) => { const n = $(id); if (n) n.textContent = v; };
  set('oppLives', Number.isFinite(lives) ? String(lives) : '—');
  set('oppWave', Number.isFinite(wave) ? String(Math.max(1, wave)) : '—');
  set('oppScore', Number.isFinite(score) ? String(Math.round(score)) : '—');
  const name = $('oppName');
  if (name) name.textContent = (rival?.name || 'RIVAL').toString().slice(0, 16).toUpperCase();
  bar.classList.toggle('dying', Number.isFinite(lives) && lives <= 5);
  const hint = $('oppHint');
  if (hint) hint.textContent = rival ? 'LIVE' : 'waiting…';
}

export function initAttackDrawer() {
  const list = $('attackList');
  if (!list) return;
  list.innerHTML = '';
  for (const key of ATTACK_ORDER) {
    const a = ATTACKS[key];
    const b = el('button', 'attackCard');
    b.dataset.attack = key;
    b.innerHTML =
      `<span class="atkGlyph" style="color:${a.color}">${a.glyph}</span>` +
      `<span><span class="atkName">${esc(a.name)}</span><span class="atkDesc">${esc(a.desc)}</span></span>` +
      `<span class="atkCost">◉ ${a.cost}${a.income ? `<small>+${a.income}/w</small>` : '<small>sabotage</small>'}</span>`;
    b.addEventListener('click', () => {
      const res = hooks.sendAttack(key);
      const msg = $('attackMsg');
      if (msg) {
        msg.textContent = res?.ok ? 'Sent!' : (res?.msg || '');
        msg.style.color = res?.ok ? 'var(--green)' : '';
        setTimeout(() => { if (msg.textContent === 'Sent!') msg.textContent = ''; }, 1400);
      }
      paintAttackDrawer();
    });
    list.appendChild(b);
  }
  $('attackClose')?.addEventListener('click', () => toggleAttackDrawer(false));
}

export function toggleAttackDrawer(open) {
  const d = $('attackDrawer');
  if (!d) return;
  const want = open === undefined ? !d.classList.contains('open') : !!open;
  d.classList.toggle('open', want);
  if (want) paintAttackDrawer();
}

export function paintAttackDrawer() {
  const d = $('attackDrawer');
  if (!d || !d.classList.contains('open')) return;
  const g = hooks.getGame();
  const list = $('attackList');
  if (!g || !list) return;
  const gold = g.infiniteGold ? Infinity : g.gold;
  for (const b of list.children) {
    const spec = ATTACKS[b.dataset.attack];
    b.disabled = !!spec && gold < spec.cost;
  }
  const inc = $('attackIncome');
  if (inc) inc.innerHTML = `INCOME <b>+${Math.floor(g.income || 0)}</b>/wave`;
}

// ---------------------------------------------------------------------------
// Daily challenge
// ---------------------------------------------------------------------------
export function initDaily(ctx) {
  const btn = $('btnDaily');
  if (!btn) return;
  // the button is rebuilt on every paint so the label follows the date
  const paint = () => {
    const rules = dailyRules(todayKey());
    const sub = $('dailySub');
    if (sub) sub.textContent = `${rules.date} · seeded rules, one shot per day`;
    const box = $('dailyRules');
    if (box) {
      box.innerHTML = rules.mutators.map(m =>
        `<b style="color:${m.color}">${esc(m.name)}</b> — ${esc(m.desc)}`).join('<br>');
    }
    btn.title = dailyLabel(rules);
    return rules;
  };
  paint();
  btn.addEventListener('click', () => {
    if (ctx.needName?.()) return;
    const rules = paint();
    ctx.startDaily(rules);
  });
  return paint;
}

// ---------------------------------------------------------------------------
// Easter eggs
// ---------------------------------------------------------------------------
export function initEasterEggs(ctx) {
  // ---- the cheat sequence, listened for on the lobby only
  const watcher = makeCheatWatcher();
  document.addEventListener('keydown', e => {
    // never swallow keys while a field has focus (chat, callsign, code entry)
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (document.body.dataset.screen !== 'screen-lobby') { watcher.reset(); return; }
    if (!e.key.startsWith('Arrow')) { watcher.reset(); return; }
    if (watcher.push(e.key)) {
      const on = !(localStorage.getItem(PARTY_KEY) === '1');
      setParty(on);
      hooks.toast(on ? '🐹 PARTY MODE — capybaras incoming' : 'Party mode off');
      hooks.playChime();
    }
  });
}

export function partyEnabled() { return localStorage.getItem(PARTY_KEY) === '1'; }

export function setParty(on) {
  try {
    if (on) localStorage.setItem(PARTY_KEY, '1'); else localStorage.removeItem(PARTY_KEY);
  } catch { /* private mode */ }
  hooks.setParty(!!on);
  paintPartyFlag();
}

export function paintPartyFlag() {
  const f = $('hudParty');
  if (f) f.classList.toggle('hidden', !partyEnabled());
}

// ---- the relic tile
/** Reads the persisted per-map relic state; returns {x,y,hits,found}. */
export function relicStateFor(map) {
  let store = {};
  try { store = JSON.parse(localStorage.getItem(RELIC_KEY) || '{}') || {}; } catch { store = {}; }
  if (typeof store !== 'object' || !store) store = {};
  const saved = store[map?.key || 'wide'];
  const tile = relicTileFor(map);
  if (!tile) return null;
  return {
    x: tile.x, y: tile.y,
    hits: Math.max(0, Math.min(RELIC_HITS - 1, Number(saved?.hits) || 0)),
    found: !!saved?.found
  };
}

/** A click on the board landed here; returns 'hit' | 'found' | null. */
export function hitRelic(tx, ty) {
  const g = hooks.getGame();
  if (!g || !g.relic || g.relic.found) return null;
  if (g.relic.x !== tx || g.relic.y !== ty) return null;
  g.relic.hits = Math.min(RELIC_HITS, (g.relic.hits || 0) + 1);
  persistRelic(g.relic);
  if (g.relic.hits < RELIC_HITS) return 'hit';
  g.relic.found = true;
  persistRelic(g.relic);
  g.claimPad(g.relic.x, g.relic.y);
  hooks.toast('RELIC SHATTERED — overcharge pad online (+25% range & damage)');
  hooks.playChime();
  return 'found';
}

function persistRelic(relic) {
  const key = hooks.getGame()?.map?.key || 'wide';
  let store = {};
  try { store = JSON.parse(localStorage.getItem(RELIC_KEY) || '{}') || {}; } catch { store = {}; }
  if (typeof store !== 'object' || !store) store = {};
  store[key] = { hits: Math.max(0, Math.min(RELIC_HITS, Number(relic.hits) || 0)), found: !!relic.found };
  try { localStorage.setItem(RELIC_KEY, JSON.stringify(store)); } catch { /* full */ }
}

/** Attach the relic to a fresh run, honouring what was found before. */
export function attachRelic(game) {
  if (!game) return;
  const r = relicStateFor(game.map);
  if (r && !r.found) game.relic = r;
  else if (r && r.found) game.relic = { x: r.x, y: r.y, hits: RELIC_HITS, found: true };
}
