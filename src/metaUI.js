// ---------------------------------------------------------------------------
// Meta UI: the account chip, the cosmetics shop, the badge
// rack and the leaderboard with its podium and rival tracker.
//
// Everything renders from `meta.state`, so one paint call keeps the lobby, the
// HUD and every panel in step.
// ---------------------------------------------------------------------------
import { meta, SKINS, SKIN_ORDER, BADGES, BADGE_ORDER } from './meta.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const DIFF_TABS = [
  { key: 'all', label: 'ALL RUNS' },
  { key: 'easy', label: 'EASY' },
  { key: 'medium', label: 'MEDIUM' },
  { key: 'hard', label: 'HARD' },
  { key: 'nightmare', label: 'NIGHTMARE' }
];

let boardTab = 'all';
let boardRows = [];
let toastFn = () => {};

export function initMetaUI({ toast } = {}) {
  toastFn = toast || toastFn;
  // a missing element must never take the whole boot down
  const step = (n, f) => { try { f(); } catch (e) { console.warn('[castale] meta UI:', n, e.message); } };
  step('shop', wireShop);
  step('board', wireLeaderboard);
  meta.onChange(() => {
    paintAccountChip();
    paintGemChip();
    paintShop();
    paintBadges();
  });
  paintAccountChip();
  paintGemChip();
  paintShop();
  paintBadges();
  loadBoard(boardTab);
}

// ------------------------------------------------------------------ logging in
// There is no login UI here. Signing in is the email + password sheet in
// account.js; the chip only mirrors the session it produces. The old
// nickname + PIN modal is gone and nothing below depends on it.

export function paintAccountChip() {
  const s = meta.state;
  const chip = $('accountChip');
  if (chip) {
    chip.classList.toggle('signedIn', s.signedIn);
    const name = $('acName'), sub = $('acSub'), av = $('acAvatar');
    if (meta.guest) {
      if (name) name.textContent = 'Guest';
      if (sub) sub.textContent = 'no saved progress · no chat';
      if (av) av.textContent = 'G';
      return;
    }
    if (name) name.textContent = s.signedIn ? chipLabel() : 'Sign in';
    if (sub) sub.textContent = s.signedIn
      ? `${s.gems} GEMS · WAVE ${s.bestWave} · ${s.online ? 'ONLINE' : 'OFFLINE'}`
      : 'email + password';
    if (av) av.textContent = s.signedIn ? (s.nickname[0] || '?').toUpperCase() : '?';
  }
}

function chipLabel() {
  const b = meta.badgeDef;
  return (b ? `${b.glyph} ` : '') + meta.state.nickname;
}

export function paintGemChip() {
  for (const id of ['hudGems', 'lobbyGems']) {
    const el = $(id);
    if (el) el.textContent = meta.state.gems.toLocaleString();
  }
  const pill = $('gemPill');
  if (pill) pill.classList.toggle('hidden', !meta.state.signedIn);
}

// ------------------------------------------------------------------- cosmetics
function wireShop() {
  const modal = $('cosmeticModal');
  if (!modal) return;
  $('cosmeticClose').onclick = () => modal.classList.add('hidden');
  modal.onclick = e => { if (e.target === modal) modal.classList.add('hidden'); };
  $('ctab-skins').onclick = () => setCosTab('skins');
  $('ctab-badges').onclick = () => setCosTab('badges');
  $('openCosmetics').onclick = () => { modal.classList.remove('hidden'); setCosTab('skins'); paintShop(); paintBadges(); };
}

function setCosTab(which) {
  for (const id of ['skins', 'badges']) {
    $(`ctab-${id}`)?.classList.toggle('active', which === id);
    $(`cpane-${id}`)?.classList.toggle('hidden', which !== id);
  }
}

// A tiny live turret preview: the same palette the canvas uses, drawn in DOM.
function skinPreview(skin) {
  const def = SKINS[skin];
  return `<span class="skinPrev" style="--a:${def.color};--b:${def.tint}">
      <span class="spBase"></span><span class="spTurret"></span><span class="spCore"></span>
    </span>`;
}

export function paintShop() {
  const grid = $('skinGrid');
  if (!grid) return;
  const s = meta.state;
  grid.innerHTML = '';
  for (const key of SKIN_ORDER) {
    const def = SKINS[key];
    const owned = meta.owns(key);
    const equipped = s.skin === key;
    const card = document.createElement('div');
    card.className = 'skinCard' + (equipped ? ' equipped' : '') + (owned ? ' owned' : ' locked');
    card.innerHTML = `
      ${skinPreview(key)}
      <div class="skinMeta">
        <b>${esc(def.name)}</b>
        <small>${esc(def.desc)}</small>
      </div>
      <div class="skinFoot">
        ${equipped ? '<span class="pillTag on">EQUIPPED</span>'
          : owned ? '<span class="pillTag">OWNED</span>'
          : `<span class="pillTag price">◈ ${def.cost}</span>`}
        ${equipped ? '' : owned
          ? `<button class="btn primary" data-equip="${key}">EQUIP</button>`
          : `<button class="btn primary" data-buy="${key}" ${s.gems < def.cost ? 'disabled' : ''}>BUY</button>`}
      </div>`;
    grid.appendChild(card);
  }
  grid.querySelectorAll('[data-buy]').forEach(b => {
    b.onclick = async () => {
      const res = await meta.buySkin(b.dataset.buy);
      toastFn(res.ok ? `${SKINS[b.dataset.buy].name} unlocked` : res.error);
      if (res.ok) { paintShop(); paintBadges(); }
    };
  });
  grid.querySelectorAll('[data-equip]').forEach(b => {
    b.onclick = async () => {
      const res = await meta.equip({ skin: b.dataset.equip });
      toastFn(res.ok ? `${SKINS[b.dataset.equip].name} equipped` : res.error);
      paintShop();
    };
  });
  const bal = $('cosmeticGems');
  if (bal) bal.textContent = s.gems.toLocaleString();
}

export function paintBadges() {
  const grid = $('badgeGrid');
  if (!grid) return;
  const s = meta.state;
  grid.innerHTML = '';
  for (const key of BADGE_ORDER) {
    const def = BADGES[key];
    const earned = s.badges.includes(key);
    const on = s.equipped === key;
    const card = document.createElement('div');
    card.className = 'badgeCard' + (earned ? '' : ' locked') + (on ? ' equipped' : '');
    card.innerHTML = `
      <span class="badgeGlyph" style="color:${def.color}">${def.glyph}</span>
      <div class="skinMeta"><b>${esc(def.name)}</b><small>${esc(def.desc)}</small></div>
      <div class="skinFoot">
        ${earned ? (on ? '<span class="pillTag on">EQUIPPED</span>'
                      : `<button class="btn" data-badge="${key}">EQUIP</button>`)
                 : '<span class="pillTag locked">LOCKED</span>'}
      </div>`;
    grid.appendChild(card);
  }
  grid.querySelectorAll('[data-badge]').forEach(b => {
    b.onclick = async () => {
      const res = await meta.equip({ badge: b.dataset.badge });
      toastFn(res.ok ? `${BADGES[b.dataset.badge].name} equipped` : res.error);
      paintBadges();
      paintAccountChip();
    };
  });
  const none = $('badgeClear');
  if (none) none.onclick = async () => { await meta.equip({ badge: null }); paintBadges(); paintAccountChip(); };
}

// the little badge that rides beside a name in the HUD, lobby and chat
export function badgeMarkup(badge) {
  const def = BADGES[badge];
  if (!def) return '';
  return `<span class="badgeMark" style="color:${def.color}" title="${esc(def.name)}">${def.glyph}</span>`;
}

// ------------------------------------------------------------------ leaderboard
function wireLeaderboard() {
  const modal = $('boardModal');
  if (!modal) return;
  $('boardClose').onclick = () => modal.classList.add('hidden');
  modal.onclick = e => { if (e.target === modal) modal.classList.add('hidden'); };
  const tabs = $('boardTabs');
  if (tabs) {
    tabs.innerHTML = DIFF_TABS.map(t =>
      `<button class="authTab${t.key === boardTab ? ' active' : ''}" data-tab="${t.key}">${t.label}</button>`).join('');
    tabs.querySelectorAll('[data-tab]').forEach(b => {
      b.onclick = () => {
        boardTab = b.dataset.tab;
        tabs.querySelectorAll('[data-tab]').forEach(o => o.classList.toggle('active', o === b));
        loadBoard(boardTab);
      };
    });
  }
  const open = $('openLeaderboard');
  if (open) open.onclick = () => { modal.classList.remove('hidden'); loadBoard(boardTab); };
  const refresh = $('boardRefresh');
  if (refresh) refresh.onclick = () => loadBoard(boardTab);
}

export async function loadBoard(tab = boardTab) {
  const table = $('boardList');
  if (table) table.innerHTML = '<div class="muted">Loading runs…</div>';
  const res = await meta.leaderboard(tab, 20);
  boardRows = res.rows || [];
  paintBoard(res);
  paintRival();
  paintGemChip();
  return boardRows;
}

export function paintBoard(res) {
  const rows = boardRows;
  const podium = $('podium');
  const table = $('boardList');
  if (!table) return;
  const me = (meta.state.nickname || '').toLowerCase();

  if (podium) {
    const top = rows.slice(0, 3);
    // visual order: 2nd, 1st, 3rd
    const order = [top[1], top[0], top[2]];
    const places = ['silver', 'gold', 'bronze'];
    podium.innerHTML = order.map((r, i) => {
      if (!r) return `<div class="pod pod-${places[i]} empty"><span class="podName">—</span></div>`;
      return `<div class="pod pod-${places[i]}${(r.player_name || '').toLowerCase() === me ? ' me' : ''}">
        <span class="podRank">${places[i] === 'gold' ? '1' : places[i] === 'silver' ? '2' : '3'}</span>
        <span class="podName">${badgeMarkup(r.badge)}${esc(r.player_name)}</span>
        <span class="podScore">${Number(r.score || 0).toLocaleString()}</span>
        <span class="podWave">W${r.wave_reached}</span>
      </div>`;
    }).join('');
  }

  table.innerHTML = '';
  const note = $('boardNote');
  if (note) note.textContent = res && res.online === false
    ? 'Offline — showing your local best.' : 'Runs are verified server-side with a SHA-256 signature.';
  if (!rows.length) {
    table.innerHTML = '<div class="muted">No verified runs yet — clear a wave and post one.</div>';
    return;
  }
  rows.forEach((r, i) => {
    const mine = (r.player_name || '').toLowerCase() === me;
    const row = document.createElement('div');
    row.className = 'boardRow' + (mine ? ' me' : '');
    row.innerHTML = `<span class="rank">${i + 1}</span>
      <span class="bName">${badgeMarkup(r.badge)}${esc(r.player_name)}${r.verified ? '<span class="vTick" title="server-verified">✓</span>' : ''}</span>
      <span class="bDiff">${esc((r.difficulty || 'medium').toUpperCase())}</span>
      <span class="bWave">W${r.wave_reached}</span>
      <span class="bScore">${Number(r.score || 0).toLocaleString()}</span>`;
    table.appendChild(row);
  });
}

// HUD pill: who is directly above you, and a banner when you pass them
let lastPassed = '';
let lastRivalScore = 0;

export function paintRival() {
  const pill = $('rivalPill');
  if (!pill) return;
  const rival = meta.rivalFor(boardRows);
  const mine = boardRows.find(r => (r.player_name || '').toLowerCase() === (meta.state.nickname || '').toLowerCase());
  const myScore = mine?.score || 0;

  if (!rival) {
    pill.classList.add('hidden');
    return;
  }
  pill.classList.remove('hidden');
  pill.innerHTML = `<span class="rvLabel">NEXT RIVAL</span>
    <span class="rvName">${badgeMarkup(rival.badge)}${esc(rival.player_name)}</span>
    <span class="rvWave">W${rival.wave_reached}</span>`;

  // celebrate when the live score climbs past the rival's posted score
  const rivalScore = Number(rival.score || 0);
  if (lastRivalScore && myScore > lastRivalScore && rivalScore > 0) {
    announcePass(rival);
  }
  lastRivalScore = rivalScore;
}

function announcePass(rival) {
  const key = `${rival.player_name}:${rival.score}`;
  if (lastPassed === key) return;
  lastPassed = key;
  const banner = $('rivalBanner');
  if (!banner) return;
  banner.innerHTML = `▲ PASSED <b>${esc(rival.player_name)}</b> — W${rival.wave_reached}`;
  banner.classList.remove('hidden');
  banner.classList.add('show');
  clearTimeout(announcePass._t);
  announcePass._t = setTimeout(() => {
    banner.classList.remove('show');
    setTimeout(() => banner.classList.add('hidden'), 400);
  }, 3200);
}
