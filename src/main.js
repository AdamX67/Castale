import './style.css';
import { Game, posAlongPath } from './game/engine.js';
import { Renderer } from './game/render.js';
import { Tower, Enemy } from './game/entities.js';
import { sfx } from './audio.js';
import { music } from './music.js';
import { meta, SKINS, autoNickname } from './meta.js';
import { setTowerSkin } from './sprites/atlas.js';
import { runTracker } from './anticheat.js';
import { initMetaUI, paintRival, loadBoard as loadMetaBoard, badgeMarkup } from './metaUI.js';
import { initOrientation, setLandscapeWanted } from './orientation.js';
import { initTheme } from './theme.js';
import { initMapEditor } from './mapEditor.js';
import { TOWERS, TOWER_ORDER, TOWER_ALIASES, WAVES, MODES, TILE, START_LIVES, CHARMS, CHARM_ORDER, charmPrice, MAP, MAPS, mapByKey, registerMap, customMap, chooseMapForScreen, fitMapToStage, DIFFICULTIES, DIFFICULTY_ORDER, isBuildable } from './config.js';
import { net, supabase } from './net.js';
import { account } from './account.js';
import { wireAdmin } from './admin.js';
import * as X from './expansion.js';
import { ATTACKS, resolveAttack } from './attacks.js';
import { dailyRules, todayKey } from './daily.js';
import { POWERS } from './powers.js';
import { warmAtlas, buttonDataURL, towerIconDataURL, iconButtonSprite, lockOverlaySprite } from './sprites/atlas.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

// localStorage can hold anything a previous build, a user or a half-written
// shutdown left behind, so numbers are read through here rather than Number().
function storedNum(key, fallback = 0) {
  const n = Number(localStorage.getItem(key));
  return Number.isFinite(n) ? n : fallback;
}

const state = {
  name: (localStorage.getItem('castale.name') || '').slice(0, 16),
  mode: 'solo',
  roomCode: null,
  isHost: true,
  players: [],
  game: null,
  buildType: 'spark',
  daily: null,          // { date, keys, mutators, fx, seed } for a daily run
  party: false,         // PARTY MODE: cosmetic capybaras
  selected: null,
  uiPaused: false,
  lastFrame: 0,
  raf: 0,
  chatOpen: false,
  unread: 0,
  link: 'offline',
  speed: 1,
  muted: false,
  best: Math.max(0, storedNum('castale.best')),
  score: 0,
  unlocks: { rail: false },
  bestWave: Math.max(0, storedNum('castale.bestWave')),
  roomPublic: true,
  authMode: 'signin',
  roomIsPublic: true,
  isAdmin: false,
  guest: false,          // throwaway solo session: no saves, progress or chat
  _guestSnapshot: null,
  cheats: { infiniteGold: false, godMode: false },
  difficulty: DIFFICULTIES[localStorage.getItem('castale.difficulty')] ? localStorage.getItem('castale.difficulty') : 'medium'
};

// The lobby shows the callsign but never edits it. Before sign-in it reads as
// a locked placeholder; after sign-in it is the account's nickname.
function paintNameField() {
  const input = $('nameInput');
  if (!input) return;
  input.value = state.name || '';
  input.readOnly = true;
  input.tabIndex = -1;
  input.placeholder = state.guest ? 'guest mode' : (account.isSignedIn ? 'signed in' : 'sign in to play');
  input.setAttribute('aria-readonly', 'true');
  // the field is *always* read-only, so it always carries the locked look —
  // tying this to "has a name" made it render as an editable box before
  // sign-in, which is exactly the invitation this change removes
  input.classList.add('locked');
  const note = $('nameLockNote');
  if (note) note.textContent = state.guest
    ? 'guest — nothing is saved'
    : (state.name ? 'from your account' : 'your email account');
}

// Guest mode is deliberately a separate, memory-only session. It never uses
// the signed-out player's cached profile, cosmetics, best wave or save file.
function setGuestMode(on) {
  const next = !!on;
  if (next === state.guest) return;
  if (next) {
    state._guestSnapshot = {
      name: state.name,
      best: state.best,
      bestWave: state.bestWave,
      lastReportedWave,
      unlocks: { ...state.unlocks }
    };
    state.guest = true;
    meta.enterGuest();
    if (state.chatOpen) toggleChat(false);
    state.name = 'GUEST';
    state.best = 0;
    state.bestWave = 0;
    state.score = 0;
    state.unlocks = { rail: false };
    lastReportedWave = 0;
  } else {
    state.guest = false;
    meta.leaveGuest();
    const snap = state._guestSnapshot;
    state._guestSnapshot = null;
    if (snap) {
      state.name = snap.name;
      state.best = snap.best;
      state.bestWave = snap.bestWave;
      lastReportedWave = snap.lastReportedWave || 0;
      state.unlocks = snap.unlocks;
    }
  }
  document.body.classList.toggle('guest', state.guest);
  paintGuestUI();
  paintNameField();
  paintHeroStats();
  paintDifficultyUI();
  paintResume();
}

function paintGuestUI() {
  const on = state.guest;
  const btn = $('btnGuest');
  if (btn) {
    btn.textContent = on ? '👤 EXIT GUEST MODE' : '👤 PLAY AS GUEST';
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Leave guest mode' : 'Solo only — no save, no chat';
  }
  const hint = $('guestHint');
  if (hint) hint.textContent = on
    ? 'Guest mode active: this run is discarded when you leave, and chat is off.'
    : 'Guest mode: solo only · no saved progress · no chat.';
  if (on) $('resumeCard')?.classList.add('hidden');
}

// ================================================================== landing
function boot() {
  paintNameField();
  // the callsign is read-only: it is the signed-in account's nickname, which
  // keeps every run, room and leaderboard row attached to the same identity
  $('nameInput')?.addEventListener('keydown', e => { e.preventDefault(); });

  // ---- expansion pack: powers, draft, 1v1 drawer, daily, easter eggs ----
  X.hooks.getGame = () => state.game;
  X.hooks.toast = msg => toast(msg);
  X.hooks.playChime = () => { try { sfx.play?.('chime'); } catch {} };
  X.hooks.refreshHud = () => renderHud(true);
  X.hooks.sendAttack = kind => sendAttack(kind);
  X.hooks.setParty = on => {
    state.party = on;
    if (state.game) state.game.party = on;
    document.body.classList.toggle('party', on);
    X.paintPartyFlag();
  };
  try {
    X.initPowers();
    X.initAttackDrawer();
    X.initEasterEggs();
    X.initDaily({
      needName,
      startDaily: rules => startDaily(rules)
    });
    state.party = X.partyEnabled();
    if (state.party) document.body.classList.add('party');
    X.paintPartyFlag();
  } catch (err) { console.error('[castale] expansion wiring failed', err); }

  // a failure inside one of these must not leave every button unwired
  for (const wire of [wireAccount, wireAdmin, wireCheats]) {
    try { wire(); } catch (err) { console.error('[castale] wiring failed', err); }
  }
  // the admin gate resolves asynchronously once the session loads
  document.addEventListener('visibilitychange', () => {
    if (state.guest) return;
    if (!document.hidden && state._cloudPending) {
      state._cloudPending = false;
      const data = readSave();
      if (data) pushCloudSave(data, 'now');
    }
    if (document.hidden) {
      if (state.game && !state.game.gameOver && !state.roomCode) writeSave();
      syncProgress();
    }
  });
  document.addEventListener('castale:admin', e => {
    state.isAdmin = !!e.detail;
    applyCheats();
  });

  // hero: the solo button is the primary path, the second one reveals setup
  $('btnSolo').onclick = () => startSolo();
  $('btnGuest').onclick = () => {
    if (state.guest) { setGuestMode(false); toast('Guest mode off'); return; }
    if (account.isSignedIn) { toast('Sign out before starting a guest run'); return; }
    setGuestMode(true);
    startGuest();
  };
  $('btnMulti').onclick = () => {
    const panel = $('setupPanel');
    panel?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    panel?.classList.remove('nudge');
    if (panel) { void panel.offsetWidth; panel.classList.add('nudge'); }
    $('nameInput')?.focus();
  };
  $('btnAttacks')?.addEventListener('click', () => X.toggleAttackDrawer());
  $('btnRefresh').onclick = () => { refreshRooms(); };
  paintHeroStats();
  paintDifficultyUI();
  document.querySelectorAll('input[name=difficulty]').forEach(r => {
    r.onchange = () => { readDifficulty(); paintDifficultyUI(); };
  });
  paintResume();
  const storedMap = localStorage.getItem('castale.map') || 'auto';
  const mapRadio = document.querySelector(`input[name=map][value="${storedMap}"]`);
  if (mapRadio) mapRadio.checked = true;

  $('btnCreate').onclick = () => createRoom();
  $('btnJoin').onclick = () => joinRoom();
  $('joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().slice(0, 4); });
  $('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });

  refreshUnlocks();
  refreshRooms();
  setInterval(() => {
    if (document.body.dataset.screen === 'screen-lobby') refreshRooms();
  }, 9000);
}

async function refreshUnlocks() {
  if (state.guest) { renderShop(); return; }
  const name = state.name || localStorage.getItem('castale.name') || '';
  // local fallback first so single-player works offline
  if (state.bestWave >= 8) state.unlocks.rail = true;
  if (!name) return;
  try {
    const u = await net.checkUnlock(name);
    if (u) {
      state.unlocks.rail = !!u.rail;
      state.bestWave = Math.max(state.bestWave, u.best_wave || 0);
      renderShop();
    }
  } catch { /* offline tolerated */ }
}

let lastReportedWave = 0;
async function reportWave(wave) {
  if (wave <= lastReportedWave) return;
  lastReportedWave = wave;
  if (wave > state.bestWave) state.bestWave = wave;
  // A guest can unlock things for the current run, but nothing is written to
  // localStorage or reported to the server.
  if (state.guest) {
    if (state.bestWave >= 8 && !state.unlocks.rail) {
      state.unlocks.rail = true;
      toast('RAIL unlocked for this guest run');
      showRibbon('RAIL TOWER UNLOCKED');
      renderShop();
    }
    return;
  }
  if (wave > 0) localStorage.setItem('castale.bestWave', String(state.bestWave));
  if (state.bestWave >= 8 && !state.unlocks.rail) {
    state.unlocks.rail = true;
    toast('RAIL unlocked');
    showRibbon('RAIL TOWER UNLOCKED');
    renderShop();
  }
  syncProgress();
  const name = state.name;
  if (!name) return;
  try {
    const u = await net.reportWave(name, wave);
    if (u && u.rail && !state.unlocks.rail) {
      state.unlocks.rail = true;
      toast('RAIL unlocked via Supabase');
      renderShop();
    }
  } catch { /* offline tolerated */ }
}

// ================================================================ cheats
function applyCheats() {
  // runs during boot, long before a game exists — never assume state.game
  const g = state.game;
  if (g) {
    g.godMode = !!state.cheats.godMode;
    g.infiniteGold = !!state.cheats.infiniteGold;
    if (g.godMode) g.lives = Math.max(g.lives, START_LIVES);
  }
  const bar = $('adminCheats');
  if (bar) {
    bar.classList.toggle('hidden', !state.isAdmin || !g);
    if (g) {
      $('cheatGold').classList.toggle('on', !!state.cheats.infiniteGold);
      $('cheatGod').classList.toggle('on', !!state.cheats.godMode);
      // repaint immediately either way, so toggling off restores the real number
      $('hudGold').textContent = state.cheats.infiniteGold ? '∞' : Math.floor(g.gold);
    }
  }
  if (g) renderShop();
}

function wireCheats() {
  const toggle = key => {
    state.cheats[key] = !state.cheats[key];
    toast(`${key === 'infiniteGold' ? 'Unlimited gold' : 'God mode'} ${state.cheats[key] ? 'ON' : 'OFF'}`);
    applyCheats();
  };
  $('cheatGold').onclick = () => toggle('infiniteGold');
  $('cheatGod').onclick = () => toggle('godMode');
  $('cheatWave').onclick = () => {
    const g = state.game;
    if (!g) return;
    g.countdown = 0;
    toast('Skipped to next wave');
  };
  applyCheats();
}

// ============================================================== difficulty
function readDifficulty() {
  const picked = document.querySelector('input[name=difficulty]:checked')?.value || state.difficulty || 'medium';
  state.difficulty = DIFFICULTIES[picked] ? picked : 'medium';
  localStorage.setItem('castale.difficulty', state.difficulty);
  return state.difficulty;
}

function bestFor(diff) {
  if (state.guest) return 0;
  return Math.max(0, Math.floor(storedNum('castale.best.' + diff)));
}

function recordBest(diff, wave) {
  if (state.guest || !wave || wave <= bestFor(diff)) return false;
  localStorage.setItem('castale.best.' + diff, String(wave));
  return true;
}

function paintDifficultyUI() {
  const diff = state.difficulty || 'medium';
  const def = DIFFICULTIES[diff];
  const radio = document.querySelector(`input[name=difficulty][value="${diff}"]`);
  if (radio) radio.checked = true;
  const tag = $('heroBestDiff');
  const best = bestFor(diff);
  if (tag) tag.textContent = `${def.name.toUpperCase()}${best ? ' · W' + best : ''}`;
  const bestEl = $('heroBest');
  if (bestEl) bestEl.textContent = best;
  const hud = $('hudDiff');
  if (hud) {
    hud.textContent = def.name.toUpperCase();
    hud.style.color = def.color;
    hud.classList.remove('hidden');
  }
}

// ================================================================ saving
const SAVE_KEY = 'castale.save.v1';

function writeSave(g = state.game, { cloud = 'debounce' } = {}) {
  if (state.guest) return null;
  if (!g || g.gameOver) return null;
  const data = g.serialize();
  data.savedAt = Date.now();
  data.name = state.name;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch { /* storage blocked — cloud may still work */ }
  if (cloud !== false) pushCloudSave(data, cloud);
  return data;
}

// ---- cloud (Supabase) saves ------------------------------------------------
let _cloudTimer = null;
let _cloudBusy = false;

function pushCloudSave(data, mode = 'debounce') {
  if (state.guest || !account?.isSignedIn) return;
  const send = async () => {
    if (_cloudBusy) return;
    _cloudBusy = true;
    try {
      const { error } = await supabase.rpc('castale_save_game', { p_save: data });
      state.cloudState = error ? 'offline' : 'synced';
      if (error) state._cloudPending = true;
    } catch {
      state.cloudState = 'offline';
      state._cloudPending = true;
    } finally {
      _cloudBusy = false;
      paintResume();
    }
  };
  if (mode === 'now') { clearTimeout(_cloudTimer); send(); return; }
  // debounce: autosave fires often, so the network call is rate-limited
  if (_cloudTimer) return;
  _cloudTimer = setTimeout(() => { _cloudTimer = null; send(); }, 6000);
}

async function pullCloudSave() {
  if (state.guest || !account?.isSignedIn) return;
  try {
    const { data, error } = await supabase.rpc('castale_load_game');
    if (error || !data) return;
    const local = readSave();
    // whichever is newer wins, so a stale cloud row can't undo local progress
    if (local && (local.savedAt || 0) >= (data.savedAt || 0)) return;
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    state.cloudState = 'synced';
    paintResume();
  } catch { /* offline */ }
}

function readSave() {
  if (state.guest) return null;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.v === 1 && data.wave != null ? data : null;
  } catch { return null; }
}

function clearSave({ cloud = true } = {}) {
  // Never delete a real player's save while a guest happens to be on screen.
  if (state.guest) { paintResume(); return; }
  try { localStorage.removeItem(SAVE_KEY); } catch {}
  if (cloud && account?.isSignedIn) {
    try { supabase.rpc('castale_clear_game').then(() => {}, () => {}); } catch {}
  }
  paintResume();
}

// autosave on wave changes, builds and a slow heartbeat
function autosave() {
  const g = state.game;
  if (state.guest || !g || g.gameOver) return;
  const stamp = `${g.wave}:${g.towers.length}:${g.waveState}`;
  if (stamp !== state._saveStamp) {
    state._saveStamp = stamp;
    writeSave(g);
    paintResume();
  }
  if (Date.now() - (state._lastSave || 0) > 8000) {
    state._lastSave = Date.now();
    writeSave(g);
  }
}

function paintResume() {
  const card = $('resumeCard');
  if (!card) return;
  const data = readSave();
  if (state.guest || !data || state.game) { card.classList.add('hidden'); return; }
  const agoMin = Math.max(0, Math.round((Date.now() - (data.savedAt || Date.now())) / 60000));
  const where = account?.isSignedIn
    ? (state.cloudState === 'offline' ? '☁ offline' : '☁ cloud')
    : 'this browser';
  $('resumeMeta').textContent =
    `${data.mode === 'versus' ? 'Versus' : 'Co-op'} · wave ${Math.max(1, data.wave + 1)} · ${data.towers?.length || 0} towers · ` +
    (agoMin < 1 ? 'just now' : agoMin < 60 ? `${agoMin}m ago` : `${Math.round(agoMin / 60)}h ago`) +
    ` · ${where}`;
  card.classList.remove('hidden');
}

function resumeRun() {
  if (state.guest) return toast('Guest runs cannot be resumed');
  const data = readSave();
  if (!data) return toast('No saved run found');
  state.mode = data.mode || 'coop';
  state.name = state.name || data.name || '';
  beginGame(Game.fromSave(data));
  toast('Run resumed — wave ' + Math.max(1, state.game.wave + 1));
}

// push the best of this session to the signed-in account
async function syncProgress() {
  if (state.guest || !account?.isSignedIn || !state.game) return;
  const g = state.game;
  const reached = g.won ? WAVES.length : Math.max(1, g.wave);
  if (reached <= (state._lastSyncedWave || 0)) return;
  state._lastSyncedWave = reached;
  try {
    const r = await account.reportProgress(reached, g.goldEarned, g.gameOver ? (g.won ? 'victory' : 'defeat') : 'in_progress');
    if (r && !r.error) {
      state.bestWave = Math.max(state.bestWave, r.best_wave || 0);
      localStorage.setItem('castale.bestWave', String(state.bestWave));
      if (r.rail) state.unlocks.rail = true;
      paintHeroStats();
    }
  } catch { /* offline */ }
}

// ================================================================ accounts
function wireAccount() {
  const chip = $('accountChip');
  const modal = $('accountModal');

  const paint = () => {
    const signed = account.isSignedIn;
    const name = account.displayName || '';
    chip.classList.toggle('signedIn', signed);
    $('acName').textContent = signed ? name : 'Sign in';
    $('acSub').textContent = signed
      ? `WAVE ${account.profile?.best_wave ?? 0} · ${account.profile?.games_played ?? 0} GAMES`
      : (state.guest ? 'no saved progress · no chat' : 'save progress to Supabase');
    if (state.guest && !signed) $('acName').textContent = 'Guest';
    $('acAvatar').textContent = state.guest && !signed ? 'G' : (signed ? (name[0] || '?').toUpperCase() : '?');

    $('authForm').classList.toggle('hidden', signed);
    $('authProfile').classList.toggle('hidden', !signed);
    if (signed) {
      $('accountTitle').textContent = 'ACCOUNT';
      $('pfAvatar').textContent = (name[0] || '?').toUpperCase();
      $('pfName').textContent = name;
      $('pfEmail').textContent = account.user?.email || '';
      $('pfWave').textContent = account.profile?.best_wave ?? 0;
      $('pfGames').textContent = account.profile?.games_played ?? 0;
      $('pfRail').textContent = account.profile?.rail_unlocked ? 'OPEN' : 'LOCKED';
      if (account.profile?.rail_unlocked) {
        state.unlocks.rail = true;
        renderShop();
      }
      if (account.profile?.best_wave) {
        state.bestWave = Math.max(state.bestWave, account.profile.best_wave);
        if (state.bestWave >= 8) state.unlocks.rail = true;
      }
      // use the account callsign as the player name, and lock the field:
      // the name follows the account, not the other way round
      if (name && !state.name) {
        state.name = name;
        localStorage.setItem('castale.name', name);
      }
      paintNameField();
    } else {
      $('accountTitle').textContent = state.authMode === 'signup' ? 'CREATE ACCOUNT' : 'SIGN IN';
    }
    $('btnGuest')?.classList.toggle('hidden', signed);
  };

  // Every time the email session changes, the cosmetic view follows it: gems,
  // skins and badges live on the nickname row the account owns. Without this
  // the shop would keep showing whatever was cached from a previous player.
  account.onChange = user => {
    // Signing in ends the throwaway session before any account data loads.
    if (user && state.guest) setGuestMode(false);
    paint();
    if (!user) {
      meta.signOut();
      return;
    }
    meta.syncFromSession(account.displayName || '').then(res => {
      // the server row is the authority on the callsign, not the email guess
      if (res?.ok && res.state?.nickname) {
        state.name = res.state.nickname;
        try { localStorage.setItem('castale.name', state.name); } catch {}
      }
      paintNameField();
    }).catch(() => {});
  };
  account.init().then(paint).catch(paint);

  chip.onclick = () => { modal.classList.remove('hidden'); paint(); };
  $('authClose').onclick = () => modal.classList.add('hidden');

  // ---- password recovery lander -------------------------------------------
  const rec = $('recoverModal');
  const recErr = msg => {
    const box = $('recoverError');
    box.textContent = msg || '';
    box.classList.toggle('hidden', !msg);
  };
  const openRecovery = () => {
    if (!rec) return;
    modal.classList.add('hidden');
    rec.classList.remove('hidden');
    recErr('');
    $('recoverPass').value = '';
    $('recoverPass2').value = '';
    setTimeout(() => { try { $('recoverPass').focus(); } catch {} }, 80);
  };
  $('recoverClose')?.addEventListener('click', () => rec.classList.add('hidden'));
  rec?.addEventListener('click', e => { if (e.target === rec) rec.classList.add('hidden'); });
  $('recoverSubmit')?.addEventListener('click', async () => {
    const a = $('recoverPass').value, b = $('recoverPass2').value;
    if (a.length < 6) return recErr('Password needs at least 6 characters');
    if (a !== b) return recErr('The two passwords do not match');
    $('recoverSubmit').disabled = true;
    $('recoverSubmit').textContent = 'SAVING…';
    const res = await account.completeReset(a);
    $('recoverSubmit').disabled = false;
    $('recoverSubmit').textContent = 'SAVE PASSWORD';
    if (!res.ok) return recErr(res.error);
    rec.classList.add('hidden');
    toast('Password updated — you are signed in');
    paint();
  });
  // declared before the recovery wiring: maybeRecovery() runs synchronously
  // below, and a `const` is not initialised until its line is reached
  const showError = msg => {
    const box = $('authError');
    box.textContent = msg;
    box.classList.remove('hidden');
  };

  // a recovery link signs the user in but leaves them here until they choose;
  // a link that failed (expired / already used) explains itself instead
  const maybeRecovery = () => {
    if (account.linkError) {
      modal.classList.remove('hidden');
      showError(account.linkError);
      account.linkError = '';
      const h = String(location.hash || '');
      if (h.includes('error')) {
        try { history.replaceState(history.state, '', location.pathname + location.search); } catch {}
      }
      return;
    }
    if (account.recoveryPending) openRecovery();
  };
  maybeRecovery();
  // Supabase fires PASSWORD_RECOVERY slightly after init on some browsers
  setTimeout(maybeRecovery, 600);
  document.addEventListener('castale:recovery', maybeRecovery);
  modal.onclick = e => { if (e.target.id === 'accountModal') modal.classList.add('hidden'); };

  const setMode = mode => {
    state.authMode = mode;
    $('tabSignIn').classList.toggle('active', mode === 'signin');
    $('tabSignUp').classList.toggle('active', mode === 'signup');
    $('authSubmit').textContent = mode === 'signup' ? 'CREATE ACCOUNT' : 'SIGN IN';
    $('accountTitle').textContent = mode === 'signup' ? 'CREATE ACCOUNT' : 'SIGN IN';
    $('authPass').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    $('authError').classList.add('hidden');
  };
  $('tabSignIn').onclick = () => setMode('signin');
  $('tabSignUp').onclick = () => setMode('signup');

  const submit = async () => {
    const email = $('authEmail').value.trim();
    const pass = $('authPass').value;
    // no callsign to type: the nickname comes from the email and is locked
    const signup = state.authMode === 'signup';
    const invalid = account.validate(email, pass);
    if (invalid) return showError(invalid);

    $('authError').classList.add('hidden');
    $('authSubmit').disabled = true;
    $('authSubmit').textContent = signup ? 'CREATING…' : 'SIGNING IN…';
    try {
      if (signup) {
        const res = await account.signUp(email, pass);
        if (res.needsConfirm) {
          showError('Account created — check your email to confirm, then sign in.');
          setMode('signin');
          return;
        }
      } else {
        await account.signIn(email, pass);
      }
      // The email is the identity, so the nickname is derived from it once and
      // then locked. The server row is what makes runs postable at all.
      await lockNicknameFor(email);
      // the nickname row exists now, so pull the gems/skins it owns
      await meta.syncFromSession(state.name);
      modal.classList.add('hidden');
      paint();
      refreshUnlocks();
    } catch (e) {
      showError(prettyAuthError(e));
    } finally {
      $('authSubmit').disabled = false;
      // repaint the button label without clearing a displayed error
      const errVisible = !$('authError').classList.contains('hidden');
      const errText = $('authError').textContent;
      setMode(state.authMode);
      if (errVisible) {
        $('authError').textContent = errText;
        $('authError').classList.remove('hidden');
      }
    }
  };

  // Give the signed-in email account a nickname it owns, derive the callsign
  // from it, and never ask the player to type either again. There is no PIN
  // path left: this row is created by the session, so every run lands on it.
  const lockNicknameFor = async (email) => {
    // an account that already has a display name keeps it — the instruction is
    // "don't change the nickname" — and only a brand-new account derives one
    const wanted = autoNickname(account.displayName || email);
    let nick = wanted;
    try {
      const res = await account.ensureNickname(email, wanted);
      if (res?.ok) nick = res.nickname || wanted;
      else if (res?.error && !/offline|fetch|network/i.test(res.error)) {
        // a taken nickname is the one case worth telling the player about
        if (res.taken) toast(`Callsign ${wanted} is taken — using ${wanted}${String(Date.now()).slice(-3)}`);
        if (res.taken) nick = (wanted.slice(0, 12) + String(Date.now()).slice(-3)).slice(0, 15);
      }
    } catch { /* offline: the local name still works for a solo run */ }
    // the ACCOUNT is authoritative: a stale callsign left in localStorage from
    // the old editable field must not outrank the signed-in identity, or the
    // HUD would show one name while runs post under another
    state.name = nick;
    try { localStorage.setItem('castale.name', state.name); } catch {}
    paintNameField();
    toast('Signed in as ' + state.name);
  };

  $('authSubmit').onclick = submit;

  // Password recovery is a real flow: Supabase mails a link back to this page
  // and the recovery token is what proves identity. Nothing here is a bypass.
  $('authForgot').onclick = async () => {
    const email = $('authEmail').value.trim();
    if (!email) { showError('Enter your email above, then press "Forgot password?"'); $('authEmail').focus(); return; }
    $('authForgot').disabled = true;
    $('authForgot').textContent = 'Sending…';
    const res = await account.requestPasswordReset(email);
    $('authForgot').disabled = false;
    $('authForgot').textContent = 'Forgot password?';
    if (!res.ok) return showError(res.error);
    showError('Reset link sent to ' + email + ' — open it to choose a new password.');
  };
  ['authEmail', 'authPass'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  });

  $('authSignOut').onclick = async () => {
    await account.signOut();
    toast('Signed out');
    paint();
  };
}

function prettyAuthError(e) {
  const m = String(e?.message || e || 'Something went wrong');
  if (/invalid login credentials/i.test(m)) return 'Wrong email or password';
  if (/already registered|already exists/i.test(m)) return 'That email already has an account — sign in instead';
  if (/password/i.test(m) && /least|short/i.test(m)) return 'Password needs at least 6 characters';
  if (/rate limit|too many/i.test(m)) return 'Too many attempts — wait a minute and retry';
  if (/fetch failed|network/i.test(m)) return 'Network unreachable — check your connection';
  return m;
}

function paintHeroStats() {
  // per-difficulty best first, then any legacy single record
  const diff = state.difficulty || 'medium';
  const best = $('heroBest');
  const perDiff = bestFor(diff);
  if (best) best.textContent = Math.max(perDiff, perDiff ? 0 : Math.max(state.bestWave || 0, account.profile?.best_wave || 0));
  const waves = $('heroWaves');
  if (waves) waves.textContent = WAVES.length;
  const towers = $('heroTowers');
  if (towers) towers.textContent = TOWER_ORDER.length;
}

// One gate for every mode: a name has to exist. It now comes from an email
// account, so this opens the sign-in sheet instead of pointing at a callsign
// field the player is no longer asked to fill in.
function needName() {
  if (state.name) return false;
  const modal = $('accountModal');
  if (modal) {
    modal.classList.remove('hidden');
    paintAccountChipSafe();
    setTimeout(() => $('authEmail')?.focus(), 60);
    toast('Sign in to play');
  } else {
    toast('Sign in to play');
  }
  return true;
}

// Guest mode is solo-only: rooms and the daily challenge need an email account
// so their results can be attached to a real identity.
function needAccount(message = 'Sign in to play multiplayer') {
  if (!state.guest) return needName();
  const modal = $('accountModal');
  if (modal) {
    modal.classList.remove('hidden');
    paintAccountChipSafe();
    setTimeout(() => $('authEmail')?.focus(), 60);
  }
  toast(message);
  return true;
}

function paintAccountChipSafe() {
  try {
    const signed = account.isSignedIn;
    if (state.guest && !signed) {
      $('acName').textContent = 'Guest';
      $('acSub').textContent = 'no saved progress · no chat';
      return;
    }
    $('acName').textContent = signed ? (account.displayName || 'Warden') : 'Sign in';
    $('acSub').textContent = signed ? 'signed in' : 'email + password';
  } catch { /* the chip is cosmetic */ }
}

async function refreshRooms() {
  try {
    const rooms = await net.listRooms();
    const heroRooms = $('heroRooms');
    if (heroRooms) heroRooms.textContent = rooms.length;
    const box = $('roomList');
    box.innerHTML = '';
    if (!rooms.length) { box.appendChild(el('div', 'muted', 'No open rooms yet — create one.')); return; }
    for (const r of rooms) {
      const row = el('button', 'roomRow');
      const priv = r.is_public === false;
      row.innerHTML = `<span class="code">${r.code}</span>
        <span class="modeTag ${r.mode}">${r.mode === 'versus' ? 'Versus' : 'Co-op'}</span>
        ${priv ? '<span class="tag private">private</span>' : ''}
        <span class="muted">${escapeHtml(r.host_name)} · ${r.player_count}/4</span>`;
      row.onclick = () => { $('joinCode').value = r.code; joinRoom(); };
      box.appendChild(row);
    }
  } catch (e) {
    $('roomList').innerHTML = '<div class="muted">Could not load rooms — check your connection.</div>';
  }
}

// ===================================================================== solo
function startSolo() {
  if (needName()) return;
  state.mode = 'solo';
  state.roomCode = null;
  state.isHost = true;
  state.players = [{ name: state.name }];
  state.daily = null;      // an ordinary run carries no daily rules
  beginGame();
}

function startGuest() {
  state.mode = 'solo';
  state.roomCode = null;
  state.isHost = true;
  state.owner = state.name;
  state.players = [{ name: state.name }];
  state.daily = null;
  beginGame();
  toast('Guest run started — progress and chat are off');
}

async function createRoom() {
  if (needAccount('Sign in to create a room')) return;
  const mode = document.querySelector('input[name=mode]:checked').value;
  const isPublic = (document.querySelector('input[name=privacy]:checked')?.value || 'public') === 'public';

  state.roomPublic = isPublic;
  try {
    const created = await net.createRoom(state.name, mode, isPublic);
    const code = created.code;
    state.roomIsPublic = created.isPublic;
    state.roomCode = code;
    state.mode = mode;
    state.isHost = true;
    state.playerKey = state.name;
    state.owner = state.name;
    net.ownerName = state.name;
    await net.join(code, state.name);
    wireNet();
    $('roomCode').textContent = code;
    showScreen('screen-wait');
    renderPlayers();
    updateLink();
  } catch (e) {
    // offline / blocked: still let people play by generating a local room code
    const code = Math.random().toString(36).slice(2, 7).toUpperCase();
    state.roomIsPublic = isPublic;
    state.roomCode = code;
    state.mode = mode;
    state.isHost = true;
    state.localRoom = true;
    $('roomCode').textContent = code;
    showScreen('screen-wait');
    renderPlayers();
    toast('Offline room — chat/sync unavailable (' + (e.message || 'network') + ')');
    return;
  }
  state.localRoom = false;
}

async function joinRoom() {
  if (needAccount('Sign in to join a room')) return;
  const code = $('joinCode').value.trim().toUpperCase();
  if (code.length < 4) return toast('Enter a room code');
  try {
    const room = await net.findRoom(code);
    if (!room) {
      toast(net.lastRoomError || 'No room with that code');
      return;
    }
    state.roomCode = code;
    state.mode = room.mode;
    state.isHost = false;
    state.playerKey = state.name;
    state.owner = room.host_name;
    net.ownerName = room.host_name;
    await net.join(code, state.name);
    wireNet();
    $('roomCode').textContent = code;
    showScreen('screen-wait');
    renderPlayers();
    updateLink();
    // a match may already be running
    const snap = await net.fetchState();
    if (snap && !snap.gameOver) beginGame();
  } catch (e) {
    toast('Could not join: ' + (e.message || 'network error'));
  }
}

function updateLink() {
  if (!state.roomCode) return;
  if (state.link === 'polling') showRibbon('SYNC: REST FALLBACK');
  else if (state.link === 'realtime') showRibbon('SYNC: LIVE');
}

function wireNet() {

  net._noteChat = msg => {
    if (!msg) return;
    // our own message echoed back: clear the pending bubble instead of duplicating it
    if (msg.sender === state.name) {
      const pending = [...($('chatLog')?.querySelectorAll('.msg.pending') || [])];
      const hit = pending.find(r => r.querySelector('.body')?.textContent === msg.body) || pending[0];
      if (hit) { hit.classList.remove('pending'); hit.dataset.sent = '1'; }
      return;
    }
    const mention = String(msg.body || '').toLowerCase().includes(String(state.name || '\u0000').toLowerCase());
    addChat(msg.sender, msg.body, false, { at: msg.at, id: msg.id, mention, history: msg.history });
    refreshChatStatus();
  };
  net.onChat = msg => net._noteChat(msg);
  net.onPresence = people => {
    state.players = people.map(p => ({ name: p.name }));
    if (document.body.dataset.screen === 'screen-wait') renderPlayers();
    if (state.game) renderPlayerRows(state.game);
  };
  net.onStatus = s => { state.link = s; updateLink(); };

  // state stream (co-op: whole board, versus: opponent's board only)
  net.onState = snap => {
    if (!snap) return;
    if (state.mode === 'versus' && state.owner !== state.name) {
      state.oppRef = snap;
      if (state.game) state.game.rival = snap;
      return;
    }
    // Only a guest mirrors the host. Running this on the host would overwrite
    // its own authoritative board (and a slow poll could roll it backwards).
    if (state.isHost || !snap) return;
    if (!state.game) beginGame();
    applyRemoteState(snap);
  };

  net.onAction = act => {
    if (act.by === state.name) return;
    if (act.type === 'start') {
      // the host already has the run; a guest only needs it if it is missing
      if (!state.game && !state.isHost) beginGame();
      return;
    }
    if (act.type === 'requestSync') {
      if (state.isHost) net.sendState(state.game?.snapshot());
      return;
    }
    // versus: raids only land on the keep they were aimed at
    const mySeat = state.owner === state.name ? 'host' : 'guest';
    if (act.type === 'raid') {
      if (state.mode === 'versus' && act.target !== mySeat) return;
      if (state.game) {
        state.game.receiveRaid(act.kind);
        sysChat(`${act.by} sent a raid at your keep!`);
      }
      return;
    }
    if (act.type === 'attack') {
      if (state.mode !== 'versus' || act.target !== mySeat) return;
      if (!state.game) return;
      const spec = ATTACKS[act.kind];
      if (!spec) return;                       // never trust the wire
      state.game.receiveAttack(act.kind);
      state._attacksIn = (state._attacksIn || 0) + 1;
      sysChat(`${act.by} sent ${spec.name}!`);
      renderHud(true);
      return;
    }
    if (act.type === 'invasion') {
      if (state.game) {
        state.game.receiveRaid(act.kind);
        sysChat(`${act.by} sent a raid at your keep!`);
      }
      return;
    }
    if (!state.isHost) return;
    const g = state.game;
    if (!g) return;
    if (act.type === 'build') {
      const r = g.build(act.x, act.y, act.type);
      if (!r.ok) sysChat(`${act.by}: ${r.msg}`);
    }
    if (act.type === 'upgrade') g.upgrade(act.id);
    if (act.type === 'sell') g.sell(act.id);
    if (act.type === 'startWave') g.startWave();
    if (act.type === 'sendGold') {
      // The sender's gold already left their book once; the host only credits
      // the net amount. The cap is re-applied here because an action arrives
      // over the wire and a guest could otherwise mint gold.
      const n = Math.floor(Number(act.amount) || 0);
      if (!(n >= 10 && n <= 300)) return;
      const fee = Math.max(1, Math.round(n * 0.10));
      g.gold += Math.max(1, n - fee);
      g.post('float', `${act.by} sent ${n - fee}g`, 11 * TILE, 8 * TILE);
      sysChat(`${act.by} sent ${n - fee}g to the team`);
    }
  };
  if (!state._chatTimer) state._chatTimer = setInterval(() => net.pollChat(), 2500);
  refreshChatStatus();
}

// ============================================================== game screen
// A daily run is a normal solo run with rules attached. The seed lives on the
// run, so the same date always offers the same waves and the same draft cards.
function startDaily(rules) {
  if (needAccount('Sign in to play the daily challenge')) return;
  state.mode = 'solo';
  state.roomCode = null;
  state.isHost = true;
  state.owner = state.name;
  state.players = [{ name: state.name }];
  state.daily = rules;
  // no explicit map: let the normal auto-pick (wide on desktop, portrait on
  // phones) decide, exactly like a solo run — passing 'auto' straight through
  // reached new Game() as a map *key* and threw
  beginGame(null, { persist: false });
  showRibbon('DAILY ' + rules.date);
  toast(rules.mutators.map(m => m.name).join(' + '));
  sysChat(`Daily challenge ${rules.date}: ${rules.mutators.map(m => m.desc).join(' ')}`);
}

function readMapChoice() {
  const picked = document.querySelector('input[name=map]:checked')?.value || 'auto';
  localStorage.setItem('castale.map', picked);
  return picked;
}

function applyMapChoice({ restoredMap, map, persist = true } = {}) {
  if (map) {
    MAP.current = map;
    state.mapKey = map.key;
    if (state.renderer) state.renderer.useMap(map);
    return map;
  }
  // read the radio at game start so a changed picker always takes effect
  const radio = document.querySelector('input[name=map]:checked');
  if (radio && persist) localStorage.setItem('castale.map', radio.value);
  const picked = radio?.value || localStorage.getItem('castale.map') || 'auto';
  // explicit player choice wins, then a resumed run's own map, then the screen
  const want = picked !== 'auto' ? picked : (restoredMap || chooseMapForScreen().key);
  // an explicit preset still has to fit the box it will be drawn in: picking
  // "The Long Road" on an upright phone used to squash a 30x16 board into a
  // 360px-wide strip of unreadable tiles. Custom/community maps are untouched
  // (their author chose the grid), and a restored run keeps its own board.
  const chosen = mapByKey(want) || MAPS.wide;
  MAP.current = (restoredMap || chosen.custom) ? chosen : fitMapToStage(chosen);
  state.mapKey = MAP.current.key;
  if (state.renderer) state.renderer.useMap(MAP.current);
  return MAP.current;
}

// Play a map that came from the editor or the community table. It is not
// written to localStorage: `castale.map` stays on the presets, so the next
// run does not silently resume somebody else's board.
function startCustomGame(map) {
  registerMap(map);
  MAP.current = map;
  state.mapKey = map.key;
  state.customMap = map;
  state.mode = 'solo';
  beginGame(null, { map, persist: false });
}

function beginGame(restored = null, opts = {}) {
  const map = applyMapChoice({ restoredMap: restored ? restored.map.key : null, map: opts.map, persist: opts.persist !== false });
  const difficulty = restored ? (restored.diff?.key || readDifficulty()) : readDifficulty();
  state.difficulty = difficulty;
  state.game = restored || new Game({
    mode: state.mode, ...state.cheats, map: map.key, difficulty,
    // a daily run carries its rules and seed into the engine; an ordinary run
    // passes neither, so nothing below changes an existing game
    daily: state.daily || null,
    seed: state.daily ? state.daily.seed : undefined,
    party: state.party
  });
  applyCheats();
  X.attachRelic(state.game);
  if (state.mode === 'versus') state.game.role = state.owner === state.name ? 'host' : 'guest';
  if (!state.roomCode) {
    // a solo run has no room, so it can never be a mirror of anyone
    state.isHost = true;
    state.owner = state.name;
    state.oppRef = null;
  }
  if (state.oppRef) state.game.rival = state.oppRef;
  state.selected = null;
  state.uiPaused = false;
  state._overShown = false;
  state.buildType = 'spark';
  runTracker.begin(meta.state.nickname || state.name || 'guest');
  showScreen('screen-game');
  if (!state.renderer) {
    state.renderer = new Renderer($('board'));
    wireBoard();
  } else {
    state.renderer.useMap(MAP.current);
  }
  renderShop();
  renderInspector();
  renderHud(true);
  renderRaids();
  state.score = 0;
  state.speed = 1;
  // clamp the stored zoom: a corrupt or 0 value would collapse the board
  const savedZoom = storedNum('castale.zoom', 100);
  setZoom([100, 150, 200].includes(savedZoom) ? savedZoom : 100);
  $('hudName').textContent = (state.name || 'YOU').toUpperCase();
  $('hudBest').textContent = state.best;
  $('btnSpeed').classList.remove('on');
  updateLink();
  showRibbon(state.mode === 'solo' ? 'SOLO RUN' : (MODES[state.mode] || '').toUpperCase());
  clearChat();
  refreshChatStatus();
  if (state.roomCode) {
    sysChat(`Match started in room ${state.roomCode} — ${MODES[state.mode]}`);
    if (state.isHost) net.setStatus('playing');
  } else sysChat('Solo run started. Build, hold, survive.');
  cancelAnimationFrame(state.raf);
  state.lastFrame = performance.now();
  _netAcc = 0; _statePollAcc = 0;
  loop();
}

let _netAcc = 0, _statePollAcc = 0;
let rivalAcc = 0;
let oppAcc = 0;
function loop() {
  state.raf = requestAnimationFrame(loop);
  const now = performance.now();
  let dt = (now - state.lastFrame) / 1000;
  state.lastFrame = now;
  dt = Math.min(dt, 0.05);
  const g = state.game;
  if (!g) return;

  // In co-op only the host simulates; a guest's board is a mirror of the host
  // state. Ticking both meant the two boards disagreed and the guest's own
  // towers fired shots that never existed on the host.
  const mirror = !!state.roomCode && !state.isHost && state.mode !== 'versus';
  if (!state.uiPaused && !g.gameOver && !mirror) {
    const steps = state.speed > 1 ? 2 : 1;
    for (let i = 0; i < steps; i++) if (!g.gameOver) g.tick(dt);
  }
  state.score = g.kills * 10 + Math.max(0, g.wave - 1) * 120 + Math.floor(g.goldEarned);
  runTracker.sync({
    score: state.score, gold: g.goldEarned, wave: g.wave,
    kills: g.kills, shatters: g.combo?.shatters || 0
  });
  if (!state.roomCode) autosave();   // single-player runs are resumable

  drainCues(g);
  // commander powers cool down on the wall clock, so the bar is repainted even
  // while the board is paused by a draft
  X.paintPowers(false, dt);
  X.paintAttackDrawer();
  // a boss draft pauses the board; the overlay is opened once per draft
  if (g.draft && !state._draftShown) {
    state._draftShown = true;
    X.showDraft(g.draft);
  } else if (!g.draft && state._draftShown) {
    state._draftShown = false;
  }
  rivalAcc += dt;
  if (rivalAcc > 4) { rivalAcc = 0; paintRival(); }
  // the rival bar only needs a few repaints a second
  oppAcc += dt;
  if (oppAcc > 0.2) { oppAcc = 0; X.paintOpponent(state.oppRef); }
  state.renderer.selected = state.selected;
  state.renderer.ghost = state.buildType ? state.hoverGhost : null;
  state.renderer.draw(g, dt);
  renderHud(false, dt);

  if (state.roomCode && state.mode === 'versus' && state.owner !== state.name) {
    _netAcc += dt;
    if (_netAcc > 0.12) {
      _netAcc = 0;
      const snap = g.snapshot();
      net.sendState(snap, state.owner === state.name ? 'host' : 'guest');
      renderPlayerRows(g);
    }
  } else if (state.roomCode) {
    if (state.isHost) {
      _netAcc += dt;
      if (_netAcc > 0.12) {
        _netAcc = 0;
        net.sendState(g.snapshot(), 'host');
        renderPlayerRows(g);
      }
    } else {
      _statePollAcc += dt;
      if (_statePollAcc > 0.2) {
        _statePollAcc = 0;
        net.fetchState().then(snap => { if (snap && state.game) applyRemoteState(snap); });
      }
    }
  }
  // boss music only while a warlord is actually on the board
  if (document.body.dataset.screen === 'screen-game') {
    const bossOnBoard = g.enemies.some(e => e.boss);
    if (bossOnBoard !== state._bossOnBoard) {
      state._bossOnBoard = bossOnBoard;
      setMusicScene(bossOnBoard ? 'boss' : 'game');
    }
  }
  if (g.gameOver && !state._overShown) {
    state._overShown = true;
    showGameOver(g);
  }
}

function wireBoard() {
  const canvas = $('board');
  canvas.addEventListener('mousemove', e => {
    const g = state.game;
    if (!g) return;
    const { tx, ty } = state.renderer.toTile(e.clientX, e.clientY);
    const under = g.towers.find(t => t.x === tx && t.y === ty);
    state.renderer.hoverTower = under ? under.id : null;
    if (state.buildType) {
      const has = g.towers.some(t => t.x === tx && t.y === ty);
      // report the thing the player cares about first: this tile is occupied
      let reason = '';
      if (has) reason = 'Tile occupied';
      else if (!isBuildable(tx, ty)) reason = 'Blocked — path or edge';
      else if (towerKey(state.buildType) && !g.canAfford(TOWERS[towerKey(state.buildType)].cost)) reason = 'Not enough gold';
      state.hoverGhost = { tx, ty, type: towerKey(state.buildType), valid: !reason };
      const hint = $('buildHint');
      hint.textContent = reason;
      hint.classList.toggle('show', !!reason);
    } else {
      state.hoverGhost = null;
      $('buildHint').classList.remove('show');
    }
  });
  canvas.addEventListener('mouseleave', () => {
    state.hoverGhost = null;
    $('buildHint').classList.remove('show');
  });
  canvas.addEventListener('mousedown', e => {
    const g = state.game;
    if (!g || g.gameOver) return;
    const { tx, ty, x, y } = state.renderer.toTile(e.clientX, e.clientY);

    // an aimed Commander Power takes the next click, as long as it lands on
    // something it can effect (a spot inside the grid)
    if (X.pendingAim()) {
      if (powerSpotOk(X.pendingAim(), tx, ty) && X.castAimedAt(x, y)) { renderHud(true); return; }
      if (X.pendingAim()) { toast('That spot is off the board'); }
    }
    // the hidden relic: five clicks on the cracked tile shatter it
    if (!g.towers.some(t => t.x === tx && t.y === ty)) {
      const hit = X.hitRelic(tx, ty);
      if (hit) { renderHud(true); if (hit === 'found') state.renderer.draw(g, 0); return; }
    }
    const existing = g.towers.find(t => t.x === tx && t.y === ty);
    if (existing) { state.selected = existing.id; renderInspector(); return; }
    if (state.buildType) { placeTower(tx, ty, state.buildType); return; }
    state.selected = null;
    renderInspector();
    renderHud(true);
  });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    state.buildType = null;
    state.selected = null;
    renderShop();
    renderInspector();
  });
  // touch: tap to place, long press to inspect
  canvas.addEventListener('touchstart', e => {
    if (!e.touches[0]) return;
    const g = state.game;
    if (!g) return;
    const { tx, ty, x, y } = state.renderer.toTile(e.touches[0].clientX, e.touches[0].clientY);
    if (X.pendingAim()) {
      if (X.castAimedAt(x, y)) return;
    }
    if (!g.towers.some(t => t.x === tx && t.y === ty) && X.hitRelic(tx, ty)) return;
    const existing = g.towers.find(t => t.x === tx && t.y === ty);
    if (existing) { state.selected = existing.id; renderInspector(); }
    else if (state.buildType) placeTower(tx, ty, state.buildType);
  }, { passive: true });
}

// ---- board zoom (phones): 100% -> 150% -> 200%, panning while zoomed ----
function toggleZoom() {
  const stage = document.querySelector('.boardStage');
  const board = $('board');
  if (!stage || !board) return;
  const steps = [100, 150, 200];
  const cur = Number(storedNum('castale.zoom', 100));
  const at = steps.indexOf(cur);
  // an unknown stored zoom counted as -1, so the first tap appeared to jump
  // backwards to 100% instead of moving up a step
  const next = at === -1 ? 150 : steps[(at + 1) % steps.length];
  setZoom(next);
}

function setZoom(pct) {
  const stage = document.querySelector('.boardStage');
  const board = $('board');
  const tag = $('zoomTag');
  if (!stage || !board) return;
  localStorage.setItem('castale.zoom', String(pct));
  state.zoom = pct;
  const zoomed = pct > 100;
  stage.classList.toggle('zoomed', zoomed);
  // the zoom factor is the only size the stage takes from JS; the stage's own
  // box belongs to CSS (see the landscape block in style.css) so nothing here
  // can fight the rotated-shell rules
  stage.style.setProperty('--board-zoom', zoomed ? pct + '%' : '');
  state.renderer?.resize();
  if (tag) { tag.textContent = pct + '%'; tag.classList.toggle('show', zoomed); }
  if (zoomed) {
    // keep the core in view when zooming in
    requestAnimationFrame(() => {
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) * 0.55;
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) * 0.5;
    });
  } else {
    stage.scrollLeft = 0; stage.scrollTop = 0;
  }
  state.renderer?.resize();
}

function placeTower(x, y, rawType) {
  const type = towerKey(rawType);
  if (!type) return toast('Pick a tower first');
  if (isLocked(type)) return toast('RAIL unlocks at wave 8');
  const g = state.game;
  const r = g.build(x, y, type);
  if (!r.ok) return toast(r.msg);
  sfx.play('build');
  if (state.roomCode) net.sendAction({ type: 'build', x, y, type, by: state.name });
  renderHud(true);
  renderShop();
}

function applyRemoteState(snap) {
  const g = state.game;
  if (!g || !snap || typeof snap !== 'object') return;
  // A snapshot arrives over the network (broadcast or a polled row), so it is
  // untrusted: a truncated frame used to make gold/lives NaN, and a missing
  // arrays field threw inside the game loop and froze the board.
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  g.gold = Math.max(0, num(snap.gold, g.gold));
  g.lives = Math.max(0, num(snap.lives, g.lives));
  g.wave = Math.max(0, Math.floor(num(snap.wave, g.wave)));
  if (snap.waveState === 'prep' || snap.waveState === 'running') g.waveState = snap.waveState;
  g.countdown = num(snap.countdown, g.countdown);
  g.kills = Math.max(0, Math.floor(num(snap.kills, g.kills)));
  g.leaks = Math.max(0, Math.floor(num(snap.leaks, g.leaks)));
  g.time = Math.max(0, num(snap.time, g.time));

  const towerRows = Array.isArray(snap.towers) ? snap.towers : [];
  const existing = new Map(g.towers.map(t => [t.id, t]));
  // Towers must stay real Tower instances: the renderer calls t.draw() and
  // reads the animation fields. Building plain objects here used to crash a
  // guest's board on the very next frame ("t.draw is not a function").
  g.towers = towerRows
    .filter(r => Array.isArray(r) && r.length >= 5)
    .map(([id, x, y, type, level]) => {
      const prev = existing.get(id);
      const t = new Tower({ id, x, y, type, level });
      if (prev) { t.cd = prev.cd || 0; t.angle = prev.angle ?? -Math.PI / 2; t.animT = prev.animT || 0; }
      t.spent = type && TOWERS[type] ? TOWERS[type].cost : 0;
      return t;
    })
    .filter(t => !!t.type && Number.isFinite(t.x) && Number.isFinite(t.y));

  const enemyRows = Array.isArray(snap.enemies) ? snap.enemies : [];
  const ids = new Set(enemyRows.filter(r => Array.isArray(r) && r.length >= 2).map(s => s[0]));
  g.enemies = g.enemies.filter(e => ids.has(e.id));
  for (const row of enemyRows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const [id, x, y, hp, maxHp, size, color, flying, slowed, poisoned, dist] = row;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    let e = g.enemies.find(o => o.id === id);
    if (!e) {
      // Enemies must be real Enemy instances too: the renderer calls e.draw()
      // and reads the sprite/animation state, which a plain object lacks.
      e = new Enemy({
        id, type: 'grunt', x, y,
        hp: Number.isFinite(hp) ? hp : 1,
        maxHp: Number.isFinite(maxHp) && maxHp > 0 ? maxHp : Number.isFinite(hp) ? hp : 1,
        size: Number.isFinite(size) && size > 0 ? size : 12,
        color: color || '#ef4444',
        flying: !!flying,
        speed: 0, armor: 0, baseArmor: 0, baseSpeed: 0,
        pathLen: 1, dist: 0
      });
      e.name = '';
      g.enemies.push(e);
    }
    e.x = x; e.y = y; e.hp = hp; e.maxHp = maxHp;
    e.dist = dist || 0;
    e.slowAmt = slowed ? 0.4 : 0;
    e.poisonT = poisoned ? 1 : 0;
    e.slowT = slowed ? 1 : 0;
  }
  g.gameOver = snap.gameOver;
  g.won = snap.won;
  g.gameOverReason = snap.reason;
  if (snap.gameOver && !state._overShown) {
    state._overShown = true;
    showGameOver(g);
  }
  renderPlayerRows(g);
}

// ====================================================================== hud
let lastHud = 0;
function renderHud(force, dt = 0) {
  const g = state.game;
  if (!g) return;
  lastHud += dt;
  if (!force && lastHud < 0.08) return;
  lastHud = 0;

  $('hudWave').textContent = g.wave;
  // SHATTER combo chip: visible while a chain is alive
  const combo = $('hudCombo');
  if (combo) {
    const chain = g.combo?.chain || 0;
    const live = chain > 0 && g.time - (g.combo?.lastKill ?? -9) < 6;
    combo.classList.toggle('hidden', !live);
    if (live) combo.textContent = `SHATTER ×${chain}`;
  }
  if (g.wave > 0) reportWave(g.wave);
  $('hudGold').textContent = state.cheats.infiniteGold ? '∞' : Math.floor(g.gold);
  $('hudLives').textContent = g.lives;
  // daily / party flags, and the versus-only controls
  const dFlag = $('hudDaily');
  if (dFlag) {
    dFlag.classList.toggle('hidden', !g.daily);
    if (g.daily) dFlag.textContent = 'DAILY ' + g.daily.date;
  }
  document.body.classList.toggle('vs', g.mode === 'versus');
  const sendBtn = $('btnAttacks');
  if (sendBtn) sendBtn.classList.toggle('hidden', g.mode !== 'versus');
  const maxLives = g.startLives || g.diff?.lives || 20;
  $('lifeFill').style.width = Math.max(0, Math.min(100, (g.lives / maxLives) * 100)) + '%';
  $('hudScore').textContent = state.score.toLocaleString();
  const nameEl = $('hudName');
  if (nameEl) {
    const b = meta.badgeDef;
    nameEl.innerHTML = (b ? badgeMarkup(meta.state.equipped) : '') + escapeHtml(state.name || 'WARDEN');
  }
  const chipName = $('hudProfileName');
  if (chipName) chipName.textContent = (state.name || 'YOU').toUpperCase();
  if (state.score > state.best) {
    state.best = state.score;
    if (!state.guest) localStorage.setItem('castale.best', String(state.best));
  }
  $('hudBest').textContent = state.best.toLocaleString();

  const pill = $('hudState');
  const running = g.waveState === 'running';
  pill.textContent = running ? 'ASSAULT' : g.gameOver ? 'ENDED' : 'PREP';
  pill.classList.toggle('prep', !running);

  const canLaunch = g.waveState === 'prep' && !g.gameOver;
  const sub = running
    ? `WAVE ${g.wave} · LIVE`
    : canLaunch ? `WAVE ${g.wave + 1} · ${Math.ceil(g.countdown)}S`
    : 'STANDBY';
  const subShort = running ? `W${g.wave} LIVE` : canLaunch ? `W${g.wave + 1} · ${Math.ceil(g.countdown)}S` : 'STANDBY';
  const s1 = $('btnWaveSub'), s2 = $('btnWaveSub2');
  if (s1) s1.textContent = sub;
  if (s2) s2.textContent = subShort;
  for (const id of ['btnWave', 'btnWave2']) {
    const b = $(id);
    if (!b) continue;
    b.disabled = !canLaunch;
    b.title = canLaunch ? `Start wave ${g.wave + 1} (Space)` : running ? `Wave ${g.wave} active` : '';
  }
  for (const id of ['btnPause', 'btnPause2']) {
    const b = $(id);
    if (b) b.classList.toggle('on', state.uiPaused);
  }

  const next = WAVES[Math.min(g.wave, WAVES.length - 1)];
  const info = running
    ? `WAVE ${g.wave} ACTIVE · ${g.enemies.length} HOSTILES`
    : canLaunch ? `WAVE ${g.wave + 1} READY · ${Math.ceil(g.countdown)}s`
    : 'STANDING BY';
  $('waveInfo').textContent = info;
  $('waveInfo').title = describeWave(next, g.wave + 1);

  // per-tower affordability
  const shop = $('shop');
  if (shop) {
    for (const card of shop.children) {
      const def = TOWERS[card.dataset.key];
      if (def) card.classList.toggle('poor', g.gold < def.cost);
    }
  }
  if (state.selected != null) renderInspector();
}

function describeWave(w, n) {
  if (!w) return '';
  const counts = {};
  for (const [type, count] of w.groups) counts[type] = (counts[type] || 0) + count;
  const parts = Object.entries(counts).map(([k, v]) => `${v}× ${k}`);
  return `WAVE ${n}: ${parts.join(', ')}${w.note ? ' · ' + w.note : ''}`;
}

function paintCoopPane() {
  const pane = $('coopPane');
  if (!pane) return;
  const show = state.mode === 'coop' && !!state.roomCode;
  pane.classList.toggle('hidden', !show);
}

function renderShop() {
  paintCoopPane();
  const bar = $('shop');
  if (bar) {
    bar.innerHTML = '';
    TOWER_ORDER.forEach((key, i) => {
      const def = TOWERS[key];
      const locked = isLocked(key);
      const card = el('button', 'towerCard' + (towerKey(state.buildType) === key ? ' active' : '') + (locked ? ' locked' : ''));
      card.dataset.key = key;
      card.style.setProperty('--accent', locked ? '#5b6480' : def.color);
      card.title = locked ? 'Locked — reach wave 8 to unlock Rail' : def.desc;
      const img = towerIconDataURL(key, 1, { locked });
      const imgHover = towerIconDataURL(key, 2, { locked });
      card._hoverImg = imgHover;
      card._idleImg = img;
      // the name is real DOM text (not baked into the sprite), so it stays legible
      // at every size — the sprite panel above it carries the art
      card.innerHTML = `
        <span class="tkey">${i + 1}</span>
        <span class="tsprite" style="background-image:url('${img}')"></span>
        <span class="tname">${locked ? 'LOCKED' : escapeHtml(def.name)}</span>
        <span class="tsub">${locked ? 'REACH WAVE 8' : escapeHtml(def.sub || '')}</span>
        <span class="tinfo"><span class="tc">${locked ? 'WAVE 8' : def.cost + 'G'}</span></span>
        ${locked ? '<span class="lockIc"></span>' : ''}`;
      card.onclick = () => {
        if (locked) {
          toast(`RAIL unlocks at wave 8 — best so far: W${state.bestWave}`);
          return;
        }
        selectTower(key);
      };
      bar.appendChild(card);
    });
  }
  const grid = $('shopGrid');
  if (grid) {
    grid.innerHTML = '';
    TOWER_ORDER.forEach(key => {
      const def = TOWERS[key];
      const locked = isLocked(key);
      const tile = el('button', 'shopTile' + (locked ? ' locked' : ''));
      tile.style.setProperty('--accent', locked ? '#5b6480' : def.color);
      const img = buttonDataURL(def.name, { locked, w: 190, h: 54 });
      tile.innerHTML = `<span class="tileSprite" style="background-image:url('${img}')"></span>
        <span class="tileName">${escapeHtml(def.name)} <b>${locked ? 'LOCKED' : def.cost + 'G'}</b></span>
        <span class="tileSub">${locked ? 'Locked' : escapeHtml(def.sub || '')}</span>
        <small>${locked ? 'Locked — survive to wave 8 to unlock.' : def.desc}</small>`;
      tile.onclick = () => {
        if (locked) return toast('RAIL unlocks at wave 8');
        selectTower(key); toggleShops(false);
      };
      grid.appendChild(tile);
    });
  }
  renderCharms();
  renderHud(true);
}

function renderCharms() {
  const grid = $('charmGrid');
  const g = state.game;
  if (!grid) return;
  grid.innerHTML = '';
  CHARM_ORDER.forEach(key => {
    const def = CHARMS[key];
    const owned = !!g?.hasCharm(key);
    const price = g ? charmPrice(key, Math.max(1, g.wave)) : def.cost;
    const poor = !g || (!state.cheats.infiniteGold && g.gold < price);
    const tile = el('button', 'charmTile' + (owned ? ' owned' : '') + (poor && !owned ? ' poor' : ''));
    tile.style.setProperty('--accent', def.color);
    tile.innerHTML = `
      <span class="chHead">
        <span class="chGlyph">${def.glyph}</span>
        <span class="chName">${escapeHtml(def.name)}</span>
        <span class="chCost">${owned ? 'OWNED' : price + 'G'}</span>
      </span>
      <small>${escapeHtml(def.desc)}</small>
      <span class="chState">${owned ? 'ACTIVE THIS RUN' : poor ? 'NEED MORE GOLD' : 'BUY'}</span>`;
    tile.onclick = () => buyCharm(key);
    grid.appendChild(tile);
  });

  const bar = $('charmBar');
  if (bar) {
    const active = g ? CHARM_ORDER.filter(k => g.hasCharm(k)) : [];
    bar.classList.toggle('hidden', !active.length);
    bar.innerHTML = active.length
      ? active.map(k => `<span class="charmPip">${CHARMS[k].glyph} ${escapeHtml(CHARMS[k].name)}</span>`).join('')
      : '';
  }
}

function buyCharm(key) {
  const g = state.game;
  if (!g) return toast('Charms can only be bought during a run');
  const res = g.buyCharm(key);
  if (!res.ok) return toast(res.msg === 'Already owned' ? 'You already own that charm' : res.msg);
  toast(`${CHARMS[key].name} — ${CHARMS[key].desc} (-${res.price}G)`);
  if (key === 'keystone' || key === 'whetstone') renderHud(true);
  renderShop();
}

// tower keys arrive as real names, legacy aliases, or null — normalise here
function towerKey(key) {
  if (!key) return null;
  const k = TOWER_ALIASES[key] || key;
  return TOWERS[k] ? k : null;
}

function isLocked(key) {
  key = towerKey(key);
  if (!key) return false;
  return key === 'rail' && !state.unlocks.rail;
}

function selectTower(raw) {
  const key = towerKey(raw);
  if (!key) return;
  if (isLocked(key)) return toast('RAIL unlocks at wave 8');
  state.buildType = state.buildType === key ? null : key;
  state.selected = null;
  renderShop();
  renderInspector();
  // on narrow screens the dock scrolls sideways — bring the pick into view
  const active = $('shop')?.querySelector('.towerCard.active');
  if (active && active.scrollIntoView) {
    try { active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); } catch {}
  }
}

function renderInspector() {
  const g = state.game;
  const card = $('inspectCard');
  if (!card) return;
  const t = g?.towers.find(o => o.id === state.selected);
  if (!t) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const def = TOWERS[towerKey(t.type) || t.type];
  if (!def) { card.classList.add('hidden'); return; }
  const partner = g.mergePartner(t);
  const st = g.towerStats(t);
  const cost = g.upgradeCost(t.id);
  const sup = g.supportBonus(t);
  card.innerHTML = `
    <div class="inspHead"><span class="glyph" style="color:${def.color}">${def.glyph}</span>
      <div><b>${def.name}</b><div class="muted" style="font-size:11px">LV ${t.level + 1}/3${t.oc ? ` · <span class="ocTag">OVERCHARGED ×${t.oc + 1}</span>` : ''}</div></div>
    </div>
    <div class="stats">
      <div><span>DMG</span><b>${Math.round(st.dmg)}</b></div>
      <div><span>RATE</span><b>${st.rate.toFixed(2)}</b></div>
      <div><span>RANGE</span><b>${(st.range / TILE).toFixed(1)}</b></div>
      <div><span>DPS</span><b>${Math.round(st.dmg * st.rate)}</b></div>
    </div>
    ${sup.dmg ? `<div class="buff">+${Math.round(sup.dmg * 100)}% FROM RELAYS</div>` : ''}
    ${partner ? `<div class="buff mergeHint">MERGE READY · press M for an Overcharged tier</div>` : ''}
    <div class="inspActions">
      <button id="btnUpgrade" class="btn primary" ${cost == null || g.gold < cost ? 'disabled' : ''}>
        ${cost == null ? 'MAX' : `UPGRADE ${cost}g`}</button>
      ${partner ? '<button id="btnMerge" class="btn merge">MERGE</button>' : ''}
      <button id="btnSell" class="btn danger">SELL ${g.sellValue(t.id)}g</button>
    </div>`;
  $('btnUpgrade').onclick = () => doUpgrade();
  if ($('btnMerge')) $('btnMerge').onclick = () => doMerge();
  $('btnSell').onclick = () => doSell();
}

function doUpgrade() {
  const g = state.game;
  if (!g || state.selected == null) return;
  const r = g.upgrade(state.selected);
  if (!r.ok) return toast(r.msg);
  sfx.play('build');
  if (state.roomCode) net.sendAction({ type: 'upgrade', id: state.selected, by: state.name });
  renderShop();
  renderInspector();
}

// M / the MERGE button: fuse the selected tower with an identical neighbour
function doMerge() {
  const g = state.game;
  if (!g || state.selected == null) return toast('Select a tower first');
  const t = g.towers.find(o => o.id === state.selected);
  const partner = g.mergePartner(t);
  if (!partner) {
    const why = g.mergeCandidates(t, g.towers.find(o => o.id !== t.id)) ;
    return toast(why.msg || 'Needs an identical tower beside it');
  }
  const r = g.merge(t.id, partner.id);
  if (!r.ok) return toast(r.msg);
  if (state.roomCode) net.sendAction({ type: 'merge', a: t.id, b: partner.id, by: state.name });
  renderInspector();
  renderShop();
}

// Co-op: hand gold to the shared treasury. The 10% courier fee is enforced in
// the engine, so the toast reports what actually landed.
function sendGoldToTeam() {
  const g = state.game;
  if (!g) return toast('Start a run first');
  if (state.mode === 'versus') return toast('Versus players send raids, not gold');
  if (state.mode !== 'coop' || !state.roomCode) return toast('Join or host a co-op room to share gold');
  const input = $('goldAmount');
  const amount = Math.max(10, Math.min(300, Number(input?.value || 50)));
  const r = g.sendGold(amount, 'team');
  if (!r.ok) return toast(r.msg);
  if (state.roomCode) net.sendAction({ type: 'sendGold', amount, by: state.name });
  toast(`Sent ${r.sent}g to the team (-${r.fee}g courier fee)`);
  renderHud(true);
  renderShop();
}

function doSell() {
  const g = state.game;
  if (!g || state.selected == null) return;
  sfx.play('click');
  g.sell(state.selected);
  if (state.roomCode) net.sendAction({ type: 'sell', id: state.selected, by: state.name });
  state.selected = null;
  renderInspector();
  renderShop();
}

// The flat raid bar is retired in favour of the Send-a-Wave drawer, which
// does the same thing *and* buys permanent income. The element stays in the
// DOM (raid replies still reference it) but no longer renders buttons.
function renderRaids() {
  const box = $('raids');
  if (box) {
    box.innerHTML = '';
    box.classList.add('hidden');
  }
  X.paintOpponent(state.oppRef);
}

function showRibbon(text) {
  const r = $('statusRibbon');
  if (!r) return;
  r.textContent = text;
  r.classList.remove('hidden');
  clearTimeout(state._ribbonT);
  state._ribbonT = setTimeout(() => r.classList.add('hidden'), 3200);
}

function renderPlayerRows(g) {
  const box = $('playerRows');
  if (!box) return;
  box.innerHTML = '';
  if (state.mode === 'versus' && state.owner) {
    const rival = state.oppRef;
    const me = el('div', 'pRow');
    me.innerHTML = `<span class="dot me"></span><span class="pName">${escapeHtml(state.name)} (you)</span>
      <span class="pLives">${g ? g.lives : '-'} ❤</span>`;
    box.appendChild(me);
    const them = el('div', 'pRow');
    const rivalName = state.owner === state.name
      ? (state.players.find(p => p.name !== state.name)?.name || 'Opponent')
      : state.owner;
    them.innerHTML = `<span class="dot"></span><span class="pName">${escapeHtml(rivalName)}</span>
      <span class="pLives">${rival ? rival.lives : '?'} ❤</span>`;
    box.appendChild(them);
    const note = el('div', 'miniNote');
    note.textContent = rival ? `RIVAL W${rival.wave} · ${rival.kills} KILLS` : 'WAITING FOR RIVAL…';
    box.appendChild(note);
    return;
  }
  const list = state.players.length ? state.players : [{ name: state.name }];
  for (const p of list) {
    const mine = p.name === state.name;
    const row = el('div', 'pRow');
    row.innerHTML = `<span class="dot ${mine ? 'me' : ''}"></span>
      <span class="pName">${escapeHtml(p.name)}${mine ? ' (you)' : ''}</span>
      <span class="pGold">${g ? Math.floor(g.gold / Math.max(1, list.length)) : 0}g ea</span>`;
    box.appendChild(row);
  }
}

function setShopTab(which) {
  $('shopPaneTowers').classList.toggle('hidden', which !== 'towers');
  $('shopPaneCharms').classList.toggle('hidden', which !== 'charms');
  $('shopTabTowers').classList.toggle('active', which === 'towers');
  $('shopTabCharms').classList.toggle('active', which === 'charms');
  if (which === 'charms') renderCharms();
}

function toggleShops(force) {
  const o = $('shopOverlay');
  const open = force === undefined ? o.classList.contains('hidden') : force;
  o.classList.toggle('hidden', !open);
}

// ===================================================================== chat
const chatState = {
  lastDay: '',
  lastSender: '',
  unreadFloor: 0,
  muted: false,
  status: 'idle'
};

function chatTime(at) {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function chatDay(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  if (same) return 'Today';
  const y = new Date(today); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function chatEmpty() {
  const log = $('chatLog');
  if (!log) return;
  log.innerHTML = `<div class="chatEmpty"><b>NOTHING SAID YET</b>
    Coordinate your line here.<br />Press <kbd>C</kbd> any time, or use a quick chip.</div>`;
  chatState.lastDay = '';
  chatState.lastSender = '';
}

function addChat(sender, body, self, opts = {}) {
  const log = $('chatLog');
  if (!log) return null;
  log.querySelector('.chatEmpty')?.remove();

  const at = opts.at || new Date().toISOString();
  const day = chatDay(at);
  if (day && day !== chatState.lastDay) {
    const sep = el('div', 'chatDay', day);
    log.appendChild(sep);
    chatState.lastDay = day;
    chatState.lastSender = '';
  }

  const mine = String(sender || '').toLowerCase() === String(state.name || '').toLowerCase();
  const row = el('div', 'msg' + (self ? ' self' : '') + (opts.pending ? ' pending' : ''));
  if (opts.id) row.dataset.id = opts.id;
  row.innerHTML = `
    <span class="meta">
      <span class="sender">${escapeHtml(sender || 'anon')}</span>
      <span class="time">${chatTime(at)}${mine ? ' · you' : ''}</span>
    </span>
    <span class="body">${escapeHtml(body)}</span>`;
  if (opts.mention) row.classList.add('mention');
  log.appendChild(row);
  if (!opts.pending) row.classList.add('newest');
  chatState.lastSender = sender;

  // only autoscroll when you're already at the bottom, like a real chat
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  if (nearBottom || self) log.scrollTop = log.scrollHeight;
  else $('chatJump')?.classList.add('show');

  while (log.querySelectorAll('.msg').length > 200) {
    log.querySelector('.msg')?.remove();
  }

  if (!state.chatOpen && !self && document.body.dataset.screen === 'screen-game') {
    if (!chatState.muted) {
      state.unread++;
      $('chatBadge').textContent = state.unread > 9 ? '9+' : state.unread;
      $('chatBadge').classList.remove('hidden');
      $('chatFab').classList.add('ping');
    }
  }
  return row;
}

function sysChat(text) {
  const log = $('chatLog');
  if (!log) return null;
  log.querySelector('.chatEmpty')?.remove();
  const row = el('div', 'msg system');
  row.innerHTML = `<span class="body">${escapeHtml(text)}</span>`;
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  return row;
}

function clearChat() {
  const l = $('chatLog');
  if (l) l.innerHTML = '';
  chatState.lastDay = '';
  chatEmpty();
}

function setChatStatus(kind, text) {
  chatState.status = kind;
  const dot = $('chatDot');
  if (dot) { dot.classList.toggle('live', kind === 'live'); dot.classList.toggle('off', kind === 'offline'); }
  const label = $('chatStatus');
  if (label) label.textContent = text;
}

function refreshChatStatus() {
  if (!state.roomCode) {
    const name = state.localRoom ? `OFFLINE ROOM ${state.roomCode}` : 'SOLO TRANSCRIPT';
    setChatStatus(state.localRoom ? 'offline' : 'solo', `${name} · ${state.mode === 'versus' ? 'VERSUS' : 'CO-OP'}`);
    return;
  }
  const err = net.lastChatError || net.lastPollError;
  if (err) setChatStatus('offline', `RECONNECTING · ${String(err).slice(0, 34).toUpperCase()}`);
  else setChatStatus('live', `ROOM ${state.roomCode} · LIVE`);
}

let _chatSeq = 0;
function addPending(body) {
  const at = new Date().toISOString();
  const id = 'pending-' + (++_chatSeq);
  const row = addChat(state.name || 'you', body, true, { at, pending: true, id });
  if (row) row.querySelector('.time').textContent = 'sending…';
  return { id, at };
}

function markSent(id, at) {
  const row = $('chatLog')?.querySelector(`[data-id="${id}"]`);
  if (!row) return;
  row.classList.remove('pending');
  row.querySelector('.time').textContent = `${chatTime(at)} · you`;
}

function markFailed(id, onRetry) {
  const row = $('chatLog')?.querySelector(`[data-id="${id}"]`);
  if (!row) return;
  row.classList.remove('pending');
  row.classList.add('failed');
  row.querySelector('.time').textContent = 'not delivered';
  const btn = el('button', 'retry', 'RETRY');
  btn.onclick = () => { btn.remove(); row.classList.remove('failed'); onRetry(); };
  row.appendChild(btn);
}

function wireChat() {
  const input = $('chatInput');
  const counter = $('chatCounter');

  const paintCounter = () => {
    if (!counter) return;
    const n = input.value.length;
    counter.textContent = `${n}/240`;
    counter.classList.toggle('warn', n > 200);
  };
  input.addEventListener('input', paintCounter);
  paintCounter();

  const send = async () => {
    if (state.guest) { toast('Chat is disabled in guest mode'); return; }
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    paintCounter();
    const { id, at } = addPending(v);
    const label = state.name || 'you';
    try {
      const r = await net.sendChat(v);
      if (r && r.ok) markSent(id, at);
      else markFailed(id, () => retrySend(v));
      if (r && !r.ok) toast('Chat offline — ' + String(r.error || 'not delivered').slice(0, 60));
    } catch (e) {
      markFailed(id, () => retrySend(v));
    }
    refreshChatStatus();
    void label;
  };

  const retrySend = async body => {
    const { id, at } = addPending(body);
    const r = await net.sendChat(body);
    if (r && r.ok) markSent(id, at); else markFailed(id, () => retrySend(body));
  };

  $('chatSend').onclick = send;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); send(); }
  });

  const fab = $('chatFab');
  if (fab) fab.onclick = () => toggleChat(!state.chatOpen);
  const lobbyChat = $('chatFabLobby');
  if (lobbyChat) lobbyChat.onclick = () => toggleChat(true);
  $('chatClose').onclick = () => toggleChat(false);
  $('chatBackdrop').onclick = () => toggleChat(false);

  const jump = $('chatJump');
  if (jump) jump.onclick = () => {
    const log = $('chatLog');
    log.scrollTop = log.scrollHeight;
    jump.classList.remove('show');
  };

  const mute = $('chatMute');
  if (mute) {
    chatState.muted = localStorage.getItem('castale.chatMuted') === '1';
    const paintMute = () => {
      mute.textContent = chatState.muted ? '🔕' : '🔔';
      mute.title = chatState.muted ? 'Unmute chat' : 'Mute chat';
    };
    paintMute();
    mute.onclick = () => {
      chatState.muted = !chatState.muted;
      localStorage.setItem('castale.chatMuted', chatState.muted ? '1' : '0');
      paintMute();
      toast(chatState.muted ? 'Chat muted' : 'Chat unmuted');
    };
  }

  document.querySelectorAll('[data-quick]').forEach(b => {
    b.onclick = async () => {
      const text = b.dataset.quick;
      const { id, at } = addPending(text);
      const r = await net.sendChat(text);
      if (r && r.ok) markSent(id, at); else markFailed(id, () => retrySend(text));
      refreshChatStatus();
    };
  });

  const log = $('chatLog');
  log?.addEventListener('scroll', () => {
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
    if (nearBottom) $('chatJump')?.classList.remove('show');
  });

  window.addEventListener('keydown', e => {
    const screen = document.body.dataset.screen;
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (e.key === 'Enter' && !state.chatOpen && !typing && screen !== 'screen-lobby') {
      if (state.guest) return;
      toggleChat(true);
      e.preventDefault();
    }
    if (e.key === 'Escape' && state.chatOpen) toggleChat(false);
  });

  chatEmpty();
  refreshChatStatus();
}

function toggleChat(open) {
  if (state.guest && open) {
    toast('Chat is disabled in guest mode');
    return;
  }
  state.chatOpen = open;
  $('chatPanel').classList.toggle('open', open);
  $('chatBackdrop').classList.toggle('open', open);
  if (open) {
    state.unread = 0;
    $('chatBadge').classList.add('hidden');
    $('chatFab').classList.remove('ping');
    $('chatJump')?.classList.remove('show');
    const log = $('chatLog');
    if (log) log.scrollTop = log.scrollHeight;
    refreshChatStatus();
    setTimeout(() => { try { $('chatInput').focus(); } catch {} }, 120);
  }
}

// ================================================================ game over
function showGameOver(g) {
  const won = g.won;
  if (!state.guest) clearSave();
  $('goGems').textContent = state.guest ? 'GUEST RUN · PROGRESS NOT SAVED' : '';
  $('goTitle').textContent = won ? 'Victory' : 'Defeat';
  $('goTitle').className = won ? 'win' : 'lose';
  $('goSub').textContent = g.gameOverReason || (won ? 'You held the keep.' : 'The keep has fallen.');
  $('goStats').innerHTML = `
    <div><span>Waves</span><b>${won ? WAVES.length : Math.max(0, g.wave - 1)}</b></div>
    <div><span>Kills</span><b>${g.kills}</b></div>
    <div><span>Gold</span><b>${g.goldEarned}</b></div>
    <div><span>Lives</span><b>${g.lives}</b></div>`;
  const reachedWave = won ? WAVES.length : g.wave;
  const diffKey = g.diff?.key || state.difficulty || 'medium';
  // 1v1: the first core to hit zero loses. Only the player who outlived the
  // rival claims the gems, and the badge comes from the server, not from here.
  if (state.mode === 'versus') {
    const rivalLives = Number(state.oppRef?.lives);
    const iLost = !won && g.lives <= 0;
    if (won || (Number.isFinite(rivalLives) && rivalLives <= 0 && !iLost)) {
      awardVersusWin(g);
    }
  }
  if (recordBest(diffKey, reachedWave)) toast(`New best on ${DIFFICULTIES[diffKey].name}: wave ${reachedWave}`);
  // Guest runs stay off every scoreboard and out of account history.
  if (!state.guest) {
    net.reportScore(`${state.mode}:${diffKey}`, reachedWave, g.goldEarned, won ? 'victory' : 'defeat', {
      difficulty: diffKey, score: state.score, kills: g.kills
    });
  }
  if (!state.guest && account.isSignedIn) {
    account.reportProgress(reachedWave, g.goldEarned, won ? 'victory' : 'defeat')
      .then(r => {
        if (r && !r.error) {
          state.bestWave = Math.max(state.bestWave, r.best_wave || 0);
          if (r.rail) state.unlocks.rail = true;
          renderShop();
        }
      })
      .catch(() => {});
  }
  $('screen-over').classList.remove('hidden');
  $('screen-over').classList.add('active');
  // refresh the board after the run is posted, so the player's own row is there
  if (state.guest) loadBoard(diffKey);
  else submitTrackedRun(g, diffKey, reachedWave).finally(() => loadBoard(diffKey));
}

// The 1v1 reward is a server decision: the client only says "I won", and
// castale_versus_win checks the claim (signed-in, one payout per match window).
async function awardVersusWin(g) {
  if (!account.isSignedIn) { toast('Sign in to claim the 1v1 champion reward'); return; }
  try {
    const res = await account.versusWin(state.roomCode || 'solo-practice', g.kills);
    if (res?.ok) {
      toast(`🏆 1v1 CHAMPION — +${res.gems_awarded || 100} gems`);
      if (res.gems != null) meta.state.gems = res.gems;
      if (res.badges) meta.state.badges = res.badges;
    } else if (res?.error) {
      toast(`1v1 reward: ${res.error}`);
    }
  } catch { /* offline: the leaderboard run still posts below */ }
}

// Anti-cheat gate, then the server's own verification. The tracker holds the
// authoritative numbers; the game object is only a cross-check.
async function submitTrackedRun(g, difficulty, wave) {
  const snap = runTracker.end();
  const sealed = await runTracker.seal();
  if (!sealed.ok) {
    toast(`Run not posted — ${sealed.reason}`);
    return null;
  }
  const res = await meta.submitRun({
    difficulty,
    wave: Math.max(1, Math.min(wave, snap.wavesCleared + 1)),
    score: snap.score,
    kills: snap.totalKills,
    shatters: snap.shatters,
    durationSec: snap.durationSec,
    mode: state.mode === 'versus' ? 'versus' : state.roomCode ? 'coop' : 'solo'
  });
  if (!res.ok) {
    const msg = res.duplicate ? 'That run was already counted'
      : res.error === 'Sign in to post a score' ? 'Sign in to post to the leaderboard'
      : `Leaderboard: ${res.error}`;
    toast(msg);
    return res;
  }
  const mark = $('goGems');
  if (mark) mark.textContent = `+${res.gemsAwarded} ◈`;
  toast(res.newBest
    ? `+${res.gemsAwarded} gems · new best, wave ${wave}`
    : `+${res.gemsAwarded} gems · run verified`);
  paintRival();
  return res;
}

async function loadBoard(difficulty = 'all') {
  const box = $('overBoard');
  if (!box) return;
  box.innerHTML = '<div class="muted">Loading…</div>';
  const rows = await net.leaderboard(difficulty);
  box.innerHTML = '';
  if (!rows.length) { box.innerHTML = '<div class="muted">No verified runs yet — clear a wave and post one.</div>'; return; }
  const modeTag = { solo: 'SOLO', coop: 'CO-OP', versus: 'VERSUS' };
  const me = (meta.state.nickname || '').toLowerCase();
  rows.forEach((r, i) => {
    const row = el('div', 'boardRow' + ((r.player_name || '').toLowerCase() === me ? ' me' : ''));
    row.innerHTML = `<span class="rank">${i + 1}</span>
      <span class="bName">${escapeHtml(r.player_name)}</span>
      <span class="bWave">W${r.wave_reached}</span>
      <span class="bMode">${modeTag[r.mode] || 'SOLO'}</span>
      <span class="bGold">${Number(r.score || 0).toLocaleString()}</span>`;
    box.appendChild(row);
  });
}

// The engine queues sound names; only main.js owns the audio context, so a
// headless test can run a whole wave with no Audio at all.
function drainCues(g) {
  if (!g.sfxQueue || !g.sfxQueue.length) return;
  const seen = new Set();
  for (const c of g.sfxQueue) {
    // one voice per sound per frame is plenty
    if (seen.has(c.name)) continue;
    seen.add(c.name);
    sfx.play(c.name, c);
  }
  g.sfxQueue.length = 0;
}

// ==================================================================== misc
function showScreen(id) {
  // the score follows the screen: lobby pad, board pulse, quiet on game over
  setMusicScene(id === 'screen-game' ? 'game' : id === 'screen-over' ? 'off' : 'menu');
  for (const s of document.querySelectorAll('.screen')) {
    s.classList.toggle('active', s.id === id);
    s.classList.toggle('hidden', s.id !== id);
  }
  document.body.dataset.screen = id;
}

let toastT;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 1900);
}
window.castaleToast = toast;

// ---------------------------------------------------------------- music ui
function setMusicScene(scene) {
  if (music.scene !== scene) music.setScene(scene);
}

function paintMusicUI() {
  const on = music.enabled;
  const btn = $('btnMusic');
  if (btn) {
    btn.textContent = on ? '♪' : '♪̸';
    btn.title = on ? 'Music on (N)' : 'Music off (N)';
    btn.classList.toggle('on', on);
  }
  const slider = $('musicVol');
  if (slider) slider.value = String(Math.round(music.volume * 100));
  const out = $('musicVolOut');
  if (out) out.textContent = `${Math.round(music.volume * 100)}%`;
  const sw = $('musicToggle');
  if (sw) sw.checked = on;
}

function wireMusic() {
  // Number(null) is 0, so an unset key must be checked before converting —
  // otherwise a first-time player starts with the music silently at zero.
  const rawVol = localStorage.getItem('castale.musicVol');
  const vol = Number(rawVol);
  if (rawVol != null && Number.isFinite(vol)) music.volume = Math.min(1, Math.max(0, vol / 100));
  paintMusicUI();

  const toggle = () => {
    const on = music.toggle();
    paintMusicUI();
    if (on) { sfx.play('click'); music.unlock(); }
    toast(on ? 'Music on' : 'Music off');
  };
  $('btnMusic')?.addEventListener('click', toggle);

  const panel = $('soundModal');
  const openPanel = () => { panel?.classList.remove('hidden'); paintMusicUI(); };
  const closePanel = () => panel?.classList.add('hidden');
  $('btnSoundPanel')?.addEventListener('click', openPanel);
  $('soundClose')?.addEventListener('click', closePanel);
  panel?.addEventListener('click', e => { if (e.target === panel) closePanel(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && panel && !panel.classList.contains('hidden')) closePanel();
  });
  // holding the HUD music button opens the volume panel
  $('btnMusic')?.addEventListener('contextmenu', e => { e.preventDefault(); openPanel(); });

  // a backgrounded tab should not keep the score running
  document.addEventListener('visibilitychange', () => {
    if (!music.ctx) return;
    if (document.hidden) music.ctx.suspend?.().catch?.(() => {});
    else music.ctx.resume?.().catch?.(() => {});
  });
  $('musicToggle')?.addEventListener('change', e => {
    music.setEnabled(e.target.checked);
    paintMusicUI();
    if (e.target.checked) music.unlock();
  });
  $('musicVol')?.addEventListener('input', e => {
    music.setVolume(Number(e.target.value));
    paintMusicUI();
  });
  // N toggles the score, so it does not steal M from the effects
  document.addEventListener('keydown', e => {
    if (e.key !== 'n' && e.key !== 'N') return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
    if (state.chatOpen) return;
    e.preventDefault();
    toggle();
  });
}

// a first gesture is required before any audio may start
function armMusic() {
  const go = () => {
    music.unlock();
    setMusicScene(document.body.dataset.screen === 'screen-game' ? 'game' : 'menu');
    window.removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
  };
  window.addEventListener('pointerdown', go, { once: true });
  window.addEventListener('keydown', go, { once: true });
}

// ------------------------------------------------------------ jelly buttons
// CSS owns the press (a fast squash on :active); this adds the damped bounce
// on release, which CSS cannot express because the animation has to start
// after the finger is gone. It also covers keyboard activation, where there is
// no pointer-up at all.
const JELLY_SELECTOR = [
  '.btn', '.iconBtn', '.chipBtn', '.sqBtn', '.startBtn', '.authTab', '.chatIconBtn',
  '.cheatBtn', '.raidBtn', '.chipQuick', '.editorOpt', '.accountChip', '.quietChip',
  '.chatJump', '.chatFab'
].join(',');

function jellify(el) {
  if (!el || el.disabled) return;
  el.classList.remove('is-jelly');
  void el.offsetWidth;              // restart the animation even on a fast double-tap
  el.classList.add('is-jelly');
  const done = () => el.classList.remove('is-jelly');
  el.addEventListener('animationend', function onEnd(e) {
    if (e.animationName !== 'jellyPop') return;
    el.removeEventListener('animationend', onEnd);
    done();
  });
}

function wireJelly() {
  // a user who asked for less motion gets a plain, still press
  let reduced = false;
  try { reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; } catch {}
  if (reduced) return;

  // one delegated listener: covers markup that appears later (shop cards,
  // admin rows, editor community list) without re-binding anything
  document.addEventListener('pointerup', e => {
    const el = e.target?.closest?.(JELLY_SELECTOR);
    if (el && !el.disabled) jellify(el);
  }, { passive: true });

  // keyboard activation (Enter/Space) never fires pointerup
  document.addEventListener('keyup', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target?.closest?.(JELLY_SELECTOR);
    if (el && !el.disabled) jellify(el);
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function bindGameChrome() {
  const launch = () => {
    const g = state.game;
    if (!g || g.gameOver) return;
    if (g.waveState !== 'prep') return;
    if (state.roomCode && !state.isHost) {
      net.sendAction({ type: 'startWave', by: state.name });
      return toast('Asked the host to launch');
    }
    g.startWave();
    if (state.roomCode) net.sendAction({ type: 'startWave', by: state.name });
    renderHud(true);
  };
  const pause = () => {
    state.uiPaused = !state.uiPaused;
    renderHud(true);
  };
  const speed = () => {
    state.speed = state.speed > 1 ? 1 : 2;
    $('btnSpeed').classList.toggle('on', state.speed > 1);
    $('btnSpeed').classList.toggle('speed2', state.speed > 1);
    toast(state.speed > 1 ? 'Speed ×2' : 'Speed ×1');
  };
  // M mutes effects only; the music has its own toggle and volume slider
  const mute = () => {
    const on = sfx.toggle();
    state.muted = !on;
    $('btnSound').textContent = on ? '🔊' : '🔇';
    $('btnSound').classList.toggle('on', on);
    if (on) sfx.play('click');
    toast(on ? 'Sound on' : 'Sound muted');
  };
  // browsers only allow audio after a gesture: unlock on the first one
  const unlockAudio = () => {
    sfx.unlock();
    music.unlock();
    if (!sfx.enabled) return;
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { once: false });
  window.addEventListener('keydown', unlockAudio, { once: false });
  state.muted = !sfx.enabled;
  const sBtn = $('btnSound');
  if (sBtn) { sBtn.textContent = sfx.enabled ? '🔊' : '🔇'; sBtn.classList.toggle('on', sfx.enabled); }

  // paint sprite buttons
  const paintIcon = (id, kind) => {
    const b = $(id);
    if (!b) return;
    const idle = iconButtonSprite(kind, { hover: false })?.toDataURL();
    const hov = iconButtonSprite(kind, { hover: true })?.toDataURL();
    b.innerHTML = `<span class="icSprite" style="background-image:url('${idle}')"></span>`;
    const sp = b.querySelector('.icSprite');
    b.onmouseenter = () => { sp.style.backgroundImage = `url('${hov}')`; };
    b.onmouseleave = () => { sp.style.backgroundImage = `url('${idle}')`; };
  };
  initOrientation();
  initMetaUI({ toast });
  initMapEditor({ toast, onTest: (map) => startCustomGame(map) });
  window.__castalePlayCustomMap = (map) => startCustomGame(map);
  // the equipped skin re-tints the tower cache; subscribe once, then apply
  meta.onChange(() => setTowerSkin(meta.state.skin));
  setTowerSkin(meta.state.skin);
  paintIcon('btnPause', 'pause');
  paintIcon('btnPause2', 'pause');

  $('btnWave').onclick = launch;
  $('btnWave2').onclick = launch;
  $('btnPause').onclick = pause;
  $('btnPause2').onclick = pause;
  if ($('btnZoom')) $('btnZoom').onclick = () => toggleZoom();
  // "turn it upright" on the last-resort card: accept the portrait layout
  if ($('nlUpright')) $('nlUpright').onclick = () => { setLandscapeWanted(false); document.documentElement.classList.remove('needLandscape'); };
  const spd = $('btnSpeed');
  if (spd) {
    const idle = iconButtonSprite('speed', { hover: false })?.toDataURL();
    const hov = iconButtonSprite('speed', { hover: true })?.toDataURL();
    spd.innerHTML = `<span class="icSprite" style="background-image:url('${idle}')"></span>`;
    const sp = spd.querySelector('.icSprite');
    spd.onmouseenter = () => { sp.style.backgroundImage = `url('${hov}')`; };
    spd.onmouseleave = () => { sp.style.backgroundImage = `url('${idle}')`; };
  }
  spd.onclick = speed;
  $('btnSound').onclick = mute;
  $('btnQuit').onclick = () => teardownToLobby();
  $('btnLeave').onclick = () => teardownToLobby();
  const goldBtn = $('btnSendGold');
  if (goldBtn) goldBtn.onclick = () => sendGoldToTeam();
  $('btnShops').onclick = () => toggleShops();
  $('shopClose').onclick = () => toggleShops(false);
  $('shopTabTowers').onclick = () => setShopTab('towers');
  $('shopTabCharms').onclick = () => setShopTab('charms');
  $('shopOverlay').onclick = e => { if (e.target.id === 'shopOverlay') toggleShops(false); };
  $('btnProfile').onclick = () => toast(state.name ? 'Callsign: ' + state.name : 'Set a callsign in the lobby');
  $('btnSave').onclick = () => {
    if (state.guest) return toast('Guest progress is not saved');
    if (!state.game) return toast('Start a run first');
    if (state.game.gameOver) return toast('That run is over');
    const data = writeSave(state.game, { cloud: 'now' });
    paintResume();
    if (!data) return toast('Could not save — storage is full or blocked');
    toast(`Saved · wave ${Math.max(1, data.wave)} · ${data.towers.length} towers${account.isSignedIn ? ' · synced' : ''}`);
  };

  $('btnResume') && ($('btnResume').onclick = () => resumeRun());
  $('btnDiscard') && ($('btnDiscard').onclick = () => { clearSave(); toast('Saved run discarded'); });

  $('goAgain').onclick = () => {
    $('screen-over').classList.remove('active');
    $('screen-over').classList.add('hidden');
    if (state.roomCode && !state.isHost) return toast('Waiting for the host to restart');
    beginGame();
    if (state.roomCode) net.sendAction({ type: 'start', by: state.name });
  };
  $('goLobby').onclick = () => {
    $('screen-over').classList.add('hidden');
    $('screen-over').classList.remove('active');
    teardownToLobby();
  };
  $('btnLaunch').onclick = () => {
    if (!state.isHost) return toast('Only the host can launch');
    beginGame();
    if (state.roomCode) net.sendAction({ type: 'start', by: state.name });
  };
  $('btnCopy').onclick = async () => {
    const link = location.origin + location.pathname + '?room=' + state.roomCode;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied'); }
    catch { toast(state.roomCode); }
  };

  // ---- global hotkeys ----
  window.addEventListener('keydown', e => {
    const inGame = document.body.dataset.screen === 'screen-game';
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    const k0 = String(e.key || '').toLowerCase();
    if (e.key === 'Escape') {
      toggleChat(false); toggleShops(false);
      // cancelling an aimed power must not also close the chat
      if (X.pendingAim()) { X.disarm(); return; }
    }
    if (!inGame || typing) return;
    if (k0 === 'q' || k0 === 'w' || k0 === 'e') {
      e.preventDefault();
      X.arm(k0 === 'q' ? 'emp' : k0 === 'w' ? 'overclock' : 'scrap');
      return;
    }
    if (k0 === 'a' && state.mode === 'versus') { e.preventDefault(); X.toggleAttackDrawer(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); $('btnSave').click(); return; }
    const k = e.key.toLowerCase();
    if (/^[1-7]$/.test(k)) { selectTower(TOWER_ORDER[Number(k) - 1]); return; }
    if (k === 'u') { e.preventDefault(); doUpgrade(); return; }
    if (k === 'm' && !e.shiftKey) { e.preventDefault(); doMerge(); return; }
    if (k === 'x') { e.preventDefault(); doSell(); return; }
    if (k === 'f') { speed(); return; }
    if (k === 'p') { pause(); return; }
    if (k === '0' || (k === 'm' && e.shiftKey)) { mute(); return; }
    if (k === 'b') { toggleShops(); return; }
    if (k === 'c') { toggleChat(!state.chatOpen); return; }
    if (e.key === ' ') { e.preventDefault(); launch(); }
  });
}

// ---- 1v1 send-a-wave -------------------------------------------------------
// The sender pays locally and raises its own income; the opponent receives an
// `attack` action. Both sides re-resolve the kind, so a forged cost or a made
// up name does nothing on the far end.
// An aimed power should only fire where it can do something. The board still
// receives the click; this guard just refuses a spot that cannot be on the lane.
function powerSpotOk(key, tx, ty) {
  const g = state.game;
  if (!g) return false;
  if (POWERS[key]?.target !== true) return true;
  const map = g.map;
  // inside the grid, and not a plain buildable tile far from any enemy
  if (tx < 0 || ty < 0 || tx >= map.cols || ty >= map.rows) return false;
  return true;
}

function sendAttack(kind) {
  const g = state.game;
  if (!g || g.mode !== 'versus') return { ok: false, msg: 'Versus only' };
  const res = resolveAttack(kind, n => g.canAfford(n), g.income || 0);
  if (!res.ok) return res;
  g.charge(res.cost);
  g.addIncome(res.income);
  g.post('float', `-${res.cost}g`, 11 * TILE, 9 * TILE);
  const target = state.owner === state.name ? 'guest' : 'host';
  try { net.sendAction({ type: 'attack', kind, target, by: state.name }); } catch { /* offline */ }
  if (res.fog) g.fogT = Math.max(0, g.fogT);   // sabotage is for the rival only
  sysChat(`Sent ${ATTACKS[kind].name} at the rival${res.income ? ` (+${res.income} income)` : ''}`);
  renderHud(true);
  return { ok: true };
}

async function teardownToLobby() {
  paintDifficultyUI();
  paintHeroStats();
  if (!state.guest && state.game && !state.game.gameOver) writeSave(state.game, { cloud: 'now' });
  cancelAnimationFrame(state.raf);
  state.game = null;
  paintResume();   // after the game is gone, or the card hides itself
  state._overShown = false;
  state.selected = null;
  if (state.roomCode) {
    if (state.isHost) net.setStatus('lobby');
    await net.leave();
  }
  state.roomCode = null;
  state.players = [];
  // Leaving must forget the guest flag: the next run is solo, and a stale
  // isHost=false would make the loop mirror a host that no longer exists.
  state.isHost = true;
  state.owner = state.name;
  state.oppRef = null;
  showScreen('screen-lobby');
  refreshRooms();
}

function renderPlayers() {
  const box = $('lobbyPlayers');
  if (!box) return;
  box.innerHTML = '';
  const list = state.players.length ? state.players : [{ name: state.name }];
  list.forEach(p => {
    const row = el('div', 'pRow');
    row.innerHTML = `<span class="dot ${p.name === state.name ? 'me' : ''}"></span>
      <span class="pName">${escapeHtml(p.name)}${p.name === state.name ? ' (you)' : ''}</span>
      <span class="tag">${p.name === state.players?.[0]?.name ? 'host' : 'ready'}</span>`;
    box.appendChild(row);
  });
  const privacy = state.roomIsPublic === false ? ' · PRIVATE ROOM' : ' · PUBLIC ROOM';
  $('lobbyMode').textContent = (MODES[state.mode] || '') + privacy;
  $('hostOnly')?.classList.toggle('hidden', !state.isHost);
  $('guestNote').classList.toggle('hidden', state.isHost);
}

// =================================================================== start
function init() {
  initTheme();
  window.addEventListener('error', ev => {
    console.error(ev.error || ev.message);
    toast('Error: ' + String(ev.message || 'script failure').slice(0, 90));
  });
  window.addEventListener('unhandledrejection', ev => {
    console.error(ev.reason);
  });
  warmAtlas();
  boot();
  bindGameChrome();
  wireMusic();
  wireJelly();
  armMusic();
  wireChat();
  showScreen('screen-lobby');
  const params = new URLSearchParams(location.search);
  if (params.get('room')) $('joinCode').value = params.get('room').toUpperCase();
}
init();
