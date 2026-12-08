// ---------------------------------------------------------------------------
// Castale admin panel.
// Every read and write goes through a security-definer RPC that re-checks the
// caller's email against castale_admins — the UI only decides whether to show
// the door, the database decides who gets in.
// ---------------------------------------------------------------------------
import { supabase } from './net.js';
import { account } from './account.js';
import { makeDraggable, sheetOf } from './dragPanel.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { tab: 'rooms', isAdmin: null, data: {}, busy: false };

const ago = iso => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

// ---------------------------------------------------------------- data access
async function rpc(fn, args = {}) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(prettyError(error.message));
  return data;
}

function prettyError(msg) {
  const m = String(msg || '');
  if (/not_authorised/i.test(m)) return 'Not authorised';
  if (/cannot_delete_self/i.test(m)) return "You can't remove your own account";
  if (/fetch failed|network/i.test(m)) return 'Network unreachable';
  return m;
}

export async function isAdmin() {
  try {
    const { data, error } = await supabase.rpc('castale_is_admin');
    if (error) return false;
    state.isAdmin = !!data;
    return state.isAdmin;
  } catch { return false; }
}

// ------------------------------------------------------------------- rendering
function rows(container, items, render, emptyText) {
  container.innerHTML = '';
  if (!items || !items.length) {
    container.innerHTML = `<div class="adminEmpty">${emptyText}</div>`;
    return;
  }
  for (const item of items) container.appendChild(render(item));
}

function row(html, actions = []) {
  const el = document.createElement('div');
  el.className = 'adminRow';
  el.innerHTML = html;
  if (actions.length) {
    const box = document.createElement('div');
    box.className = 'arActions';
    actions.forEach(a => {
      const b = document.createElement('button');
      b.textContent = a.label;
      if (a.warn) b.className = 'warn';
      if (a.on) b.className = 'on';
      b.onclick = async () => {
        if (state.busy) return;
        if (a.confirm && !window.confirm(a.confirm)) return;
        state.busy = true;
        b.disabled = true;
        try { await a.run(); } catch (e) { toast(e.message); }
        finally { state.busy = false; b.disabled = false; }
      };
      box.appendChild(b);
    });
    el.appendChild(box);
  }
  return el;
}

function toast(msg) {
  if (typeof window.castaleToast === 'function') window.castaleToast(msg);
  else console.warn(msg);
}

// ---------------------------------------------------------------------- panels
async function loadOverview() {
  const box = $('adminStats');
  if (!box) return;
  box.innerHTML = '<div><span>LOADING</span><b>…</b></div>';
  const o = await rpc('castale_admin_overview');
  const cells = [
    ['ACCOUNTS', o.accounts], ['ROOMS', o.rooms_total],
    ['IN LOBBY', `${o.rooms_lobby} (${o.rooms_public} pub)`],
    ['MESSAGES', o.messages],
    ['SCORES', o.scores], ['BEST WAVE', o.best_wave],
    ['RAIL HOLDERS', o.rail_holders], ['LIVE ROOMS', o.rooms_total - o.rooms_lobby]
  ];
  box.innerHTML = cells.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('');
}

async function loadRooms() {
  const list = $('adminRooms');
  const data = await rpc('castale_admin_rooms');
  state.data.rooms = data || [];
  $('roomsMeta').textContent = `${state.data.rooms.length} room${state.data.rooms.length === 1 ? '' : 's'}`;
  rows(list, state.data.rooms, r => row(`
      <div class="arMain">
        <b>${esc(r.code)}</b> ${r.is_public ? '' : '<span class="tag private">private</span>'}
        <small>${esc(r.mode)} · ${esc(r.status)} · ${r.player_count}/4 · host ${esc(r.host_name)} · ${ago(r.created_at)}</small>
      </div>`, [
    { label: 'PURGE CHAT', run: async () => { await rpc('castale_admin_purge_chat', { p_code: r.code }); await refresh(); toast(`Chat cleared for ${r.code}`); } },
    { label: 'DELETE', warn: true, confirm: `Delete room ${r.code}?`, run: async () => { await rpc('castale_admin_remove_room', { p_code: r.code }); await refresh(); toast(`Room ${r.code} removed`); } }
  ]), 'No rooms.');
}

async function loadAccounts() {
  const list = $('adminAccounts');
  const data = await rpc('castale_admin_accounts');
  state.data.accounts = data || [];
  rows(list, state.data.accounts, a => row(`
      <div class="arMain">
        <b>${esc(a.display_name)}</b>${a.is_admin ? ' <span class="tag private">admin</span>' : ''}
        <small>${esc(a.email || 'no email')} · best W${a.best_wave} · ${a.games_played} games · joined ${ago(a.created_at)}</small>
      </div>`, [
    { label: a.rail_unlocked ? 'RAIL ✓' : 'GRANT RAIL', on: a.rail_unlocked,
      run: async () => {
        await rpc('castale_admin_set_profile', { p_id: a.id, p_rail: !a.rail_unlocked, p_best_wave: !a.rail_unlocked ? Math.max(a.best_wave, 8) : a.best_wave });
        await refresh(); toast(`${a.display_name}: rail ${a.rail_unlocked ? 'revoked' : 'granted'}`);
      } },
    { label: 'RESET GAMES', run: async () => { await rpc('castale_admin_set_profile', { p_id: a.id, p_reset_games: true }); await refresh(); toast('Games counter reset'); } },
    { label: 'DELETE', warn: true, confirm: `Remove profile for ${a.display_name}?`, run: async () => { await rpc('castale_admin_delete_account', { p_id: a.id }); await refresh(); toast('Profile removed'); } }
  ]), 'No accounts yet.');
}

// Community maps: the only moderation lever is removal, which also takes the
// author's map out of the "play" list for everyone.
async function loadMaps() {
  const list = $('adminMaps');
  const data = await rpc('castale_admin_maps');
  state.data.maps = data || [];
  $('mapsMeta').textContent = `${state.data.maps.length} published map${state.data.maps.length === 1 ? '' : 's'}`;
  rows(list, state.data.maps, m => row(`
      <div class="arMain">
        <b>${esc(m.name)}</b>
        <small>${esc(m.author)} · ${m.cols}×${m.rows} · ${(m.path || []).length} points · ${m.plays || 0} plays · ${ago(m.created_at)}</small>
      </div>`, [
    { label: 'DELETE', warn: true, confirm: `Remove "${m.name}" for everyone?`, run: async () => { await rpc('castale_admin_remove_map', { p_id: m.id }); await refresh(); toast(`Map ${m.name} removed`); } }
  ]), 'No community maps published yet.');
}

async function loadChat() {
  const list = $('adminChat');
  const data = await rpc('castale_admin_messages', { p_limit: 100 });
  state.data.chat = data || [];
  rows(list, state.data.chat, m => row(`
      <div class="arMain"><b>${esc(m.sender)}</b>
        <small>#${esc(m.room_code)} · ${ago(m.created_at)}</small></div>
      <div class="arBody">${esc(m.body)}</div>`), 'No messages.');
}

async function loadScores() {
  const list = $('adminScores');
  const data = await rpc('castale_admin_scores', { p_limit: 50 });
  state.data.scores = data || [];
  rows(list, state.data.scores, s => row(`
      <div class="arMain"><b>${esc(s.player_name)}</b>
        <small>${esc(s.mode)} · ${esc(s.result)} · ${ago(s.created_at)}</small></div>
      <div class="arBody">W${s.wave_reached} · ${s.gold_earned}G</div>`), 'No scores.');
}

async function refresh() {
  try {
    await loadOverview();
    if (state.tab === 'rooms') await loadRooms();
    if (state.tab === 'accounts') await loadAccounts();
    if (state.tab === 'chat') await loadChat();
    if (state.tab === 'scores') await loadScores();
    if (state.tab === 'maps') await loadMaps();
  } catch (e) {
    if (/Not authorised/i.test(e.message)) showDenied();
    else toast(e.message);
  }
}

function showDenied() {
  $('adminBody').classList.add('hidden');
  $('adminDenied').classList.remove('hidden');
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('[data-atab]').forEach(b =>
    b.classList.toggle('active', b.dataset.atab === tab));
  document.querySelectorAll('.adminPane').forEach(p =>
    p.classList.toggle('hidden', p.id !== `atab-${tab}`));
  refresh();
}

// ------------------------------------------------------------------------ init
export function wireAdmin() {
  const btn = $('btnAdmin');
  const side = $('adminSide');
  const modal = $('adminModal');
  if (!btn || !modal) return;

  const gate = async () => {
    const who = account?.user?.email || '';
    $('adminWho').textContent = who;
    const ok = account?.isSignedIn ? await isAdmin() : false;
    // lets the game show the admin cheat bar; the RPCs stay server-gated
    window.castaleIsAdmin = ok;
    document.dispatchEvent(new CustomEvent('castale:admin', { detail: ok }));
    // the buttons are only hints — every RPC re-checks server-side
    btn.classList.toggle('hidden', !ok);
    side?.classList.toggle('hidden', !ok);
    return ok;
  };

  // re-check whenever the signed-in account changes
  const prevChange = account.onChange;
  account.onChange = user => { prevChange(user); gate(); };

  const open = async () => {
    modal.classList.remove('hidden');
    $('adminDenied').classList.add('hidden');
    $('adminBody').classList.add('hidden');
    const ok = await gate();
    if (!ok) { showDenied(); return; }
    $('adminBody').classList.remove('hidden');
    setTab(state.tab || 'rooms');
  };
  btn.onclick = open;
  if (side) side.onclick = open;
  $('adminClose').onclick = () => modal.classList.add('hidden');
  // the panel is big and the board is behind it: let the admin move it out of
  // the way. The header is the handle; the position is remembered.
  const sheet = makeDraggable(sheetOf(modal), { key: 'admin', container: modal });
  if (sheet && $('adminSnap')) {
    $('adminSnap').onclick = () => sheet._draggable?.reset();
  }
  modal.onclick = e => { if (e.target.id === 'adminModal') modal.classList.add('hidden'); };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  });

  document.querySelectorAll('[data-atab]').forEach(b => { b.onclick = () => setTab(b.dataset.atab); });

  $('btnTidy').onclick = async () => {
    try { const r = await rpc('castale_tidy'); toast('Tidied ' + JSON.stringify(r)); await refresh(); }
    catch (e) { toast(e.message); }
  };
  $('btnPurgeChat').onclick = async () => {
    if (!window.confirm('Delete every chat message?')) return;
    try { const r = await rpc('castale_admin_purge_chat', {}); toast(`Deleted ${r.deleted} messages`); await refresh(); }
    catch (e) { toast(e.message); }
  };

  gate();
}
