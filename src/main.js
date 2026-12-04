import './style.css';
import { Game, posAlongPath } from './game/engine.js';
import { Renderer } from './game/render.js';
import { TOWERS, TOWER_ORDER, RAID_SENDERS, WAVES, MODES, TILE, isBuildable } from './config.js';
import { net } from './net.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

const state = {
  name: localStorage.getItem('castale.name') || '',
  mode: 'solo',
  roomCode: null,
  isHost: true,
  players: [],
  game: null,
  buildType: 'arrow',
  selected: null,
  uiPaused: false,
  lastFrame: 0,
  raf: 0,
  chatOpen: false,
  unread: 0,
  link: 'offline'
};

// ================================================================== landing
function boot() {
  if (state.name) $('nameInput').value = state.name;
  $('nameInput').addEventListener('input', e => {
    state.name = e.target.value.trim().slice(0, 16);
    localStorage.setItem('castale.name', state.name);
  });
  $('nameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.querySelector('input[name=mode]:checked')
      ? createRoom() : null;
  });

  $('btnSolo').onclick = () => startSolo();
  $('btnCreate').onclick = () => createRoom();
  $('btnJoin').onclick = () => joinRoom();
  $('joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().slice(0, 5); });
  $('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });

  refreshRooms();
  setInterval(() => {
    if (document.body.dataset.screen === 'screen-lobby') refreshRooms();
  }, 9000);
}

function needName() {
  if (!state.name) { $('nameInput').focus(); toast('Pick a name first'); return true; }
  return false;
}

async function refreshRooms() {
  try {
    const rooms = await net.listRooms();
    const box = $('roomList');
    box.innerHTML = '';
    if (!rooms.length) { box.appendChild(el('div', 'muted', 'No open rooms yet — create one.')); return; }
    for (const r of rooms) {
      const row = el('button', 'roomRow');
      row.innerHTML = `<span class="code">${r.code}</span>
        <span class="modeTag ${r.mode}">${r.mode === 'versus' ? 'Versus' : 'Co-op'}</span>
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
  beginGame();
}

async function createRoom() {
  if (needName()) return;
  const mode = document.querySelector('input[name=mode]:checked').value;
  try {
    const code = await net.createRoom(state.name, mode);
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
    toast('Could not create room: ' + (e.message || 'network error'));
  }
}

async function joinRoom() {
  if (needName()) return;
  const code = $('joinCode').value.trim().toUpperCase();
  if (code.length < 4) return toast('Enter a room code');
  try {
    const room = await net.findRoom(code);
    if (!room) return toast('No room with that code');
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
  const tag = $('roomTag');
  if (tag) tag.textContent = state.roomCode
    ? (state.link === 'realtime' ? 'live' : 'synced')
    : 'offline';
}

function wireNet() {

  net.onChat = msg => {
    if (msg.sender === state.name && !msg.history) return;
    addChat(msg.sender, msg.body, false);
  };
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
    if (state.isHost || !snap) return;
    if (!state.game) beginGame();
    applyRemoteState(snap);
  };

  net.onAction = act => {
    if (act.by === state.name) return;
    if (act.type === 'start') {
      if (!state.game) beginGame();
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
  };
  setInterval(() => net.pollChat(), 2500);
}

// ============================================================== game screen
function beginGame() {
  state.game = new Game({ mode: state.mode });
  if (state.mode === 'versus') state.game.role = state.owner === state.name ? 'host' : 'guest';
  if (state.oppRef) state.game.rival = state.oppRef;
  state.selected = null;
  state.uiPaused = false;
  state._overShown = false;
  state.buildType = 'arrow';
  showScreen('screen-game');
  if (!state.renderer) {
    state.renderer = new Renderer($('board'));
    wireBoard();
  }
  renderShop();
  renderInspector();
  renderHud(true);
  renderRaids();
  $('modeLabel').textContent = state.mode === 'solo' ? 'Solo run'
    : state.mode === 'coop' ? 'Co-op' : 'Versus';
  updateLink();
  clearChat();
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
function loop() {
  state.raf = requestAnimationFrame(loop);
  const now = performance.now();
  let dt = (now - state.lastFrame) / 1000;
  state.lastFrame = now;
  dt = Math.min(dt, 0.05);
  const g = state.game;
  if (!g) return;

  if (!state.uiPaused && !g.gameOver) g.tick(dt);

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
    if (state.buildType) {
      const has = g.towers.some(t => t.x === tx && t.y === ty);
      let reason = '';
      if (!isBuildable(tx, ty)) reason = 'Blocked — path or edge';
      else if (has) reason = 'Tile occupied';
      else if (!g.canAfford(TOWERS[state.buildType].cost)) reason = 'Not enough gold';
      state.hoverGhost = { tx, ty, type: state.buildType, valid: !reason };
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
    const { tx, ty } = state.renderer.toTile(e.clientX, e.clientY);
    const existing = g.towers.find(t => t.x === tx && t.y === ty);
    if (existing) { state.selected = existing.id; renderInspector(); return; }
    if (state.buildType) { placeTower(tx, ty, state.buildType); return; }
    state.selected = null;
    renderInspector();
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
    const { tx, ty } = state.renderer.toTile(e.touches[0].clientX, e.touches[0].clientY);
    const existing = g.towers.find(t => t.x === tx && t.y === ty);
    if (existing) { state.selected = existing.id; renderInspector(); }
    else if (state.buildType) placeTower(tx, ty, state.buildType);
  }, { passive: true });
}

function placeTower(x, y, type) {
  const g = state.game;
  const r = g.build(x, y, type);
  if (!r.ok) return toast(r.msg);
  if (state.roomCode) net.sendAction({ type: 'build', x, y, type, by: state.name });
  renderHud(true);
  renderShop();
}

function applyRemoteState(snap) {
  const g = state.game;
  if (!g || !snap) return;
  g.gold = snap.gold; 
  g.lives = snap.lives; 
  g.wave = snap.wave;
  g.waveState = snap.waveState; 
  g.countdown = snap.countdown;
  g.kills = snap.kills; 
  g.leaks = snap.leaks;
  g.time = snap.time || g.time;

  const existing = new Map(g.towers.map(t => [t.id, t]));
  g.towers = snap.towers.map(([id, x, y, type, level]) => {
    const prev = existing.get(id);
    return {
      id, x, y, type, level,
      px: x * TILE + TILE / 2, py: y * TILE + TILE / 2,
      cd: prev?.cd || 0, angle: prev?.angle ?? -Math.PI / 2, spent: 0
    };
  });

  const ids = new Set(snap.enemies.map(s => s[0]));
  g.enemies = g.enemies.filter(e => ids.has(e.id));
  for (const [id, x, y, hp, maxHp, size, color, flying, slowed, poisoned, dist] of snap.enemies) {
    let e = g.enemies.find(o => o.id === id);
    if (!e) {
      e = {
        id, x, y, hp, maxHp, size, color, flying: !!flying,
        slowAmt: 0, slowT: 0, poisonT: 0, poisonDps: 0,
        dist: 0, armor: 0, hitFlash: 0, healPulse: 0, name: ''
      };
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
  $('hudGold').textContent = Math.floor(g.gold);
  $('hudLives').textContent = g.lives;
  $('hudWave').textContent = g.wave + '/' + WAVES.length;
  $('hudKills').textContent = g.kills;

  const nextBtn = $('btnWave');
  if (g.waveState === 'prep' && !g.gameOver) {
    nextBtn.disabled = false;
    nextBtn.innerHTML = `▶ Start wave ${g.wave + 1} <span class="cd">${Math.ceil(g.countdown)}s</span>`;
  } else if (g.waveState === 'running') {
    nextBtn.disabled = true;
    nextBtn.innerHTML = `Wave ${g.wave} in progress…`;
  } else {
    nextBtn.disabled = true;
    nextBtn.textContent = '—';
  }
  const preview = WAVES[Math.min(g.wave, WAVES.length - 1)];
  $('wavePreview').textContent = g.waveState === 'prep'
    ? describeWave(preview, g.wave + 1)
    : 'Incoming: ' + describeWave(WAVES[Math.min(g.wave - 1, WAVES.length - 1)], g.wave);
  if (state.selected != null) renderInspector();
}

function describeWave(w, n) {
  if (!w) return '';
  const counts = {};
  for (const [type, count] of w.groups) counts[type] = (counts[type] || 0) + count;
  const parts = Object.entries(counts).map(([k, v]) => `${v}× ${k}`);
  return `W${n}: ${parts.join(', ')}${w.note ? ' · ' + w.note : ''}`;
}

function renderShop() {
  const box = $('shop');
  box.innerHTML = '';
  TOWER_ORDER.forEach(key => {
    const def = TOWERS[key];
    const card = el('button', 'shopCard' + (state.buildType === key ? ' active' : ''));
    card.dataset.key = key;
    card.innerHTML = `<span class="glyph">${def.glyph}</span>
      <span class="sName">${def.name}</span>
      <span class="sCost">${def.cost}g</span>`;
    card.title = def.desc;
    card.onclick = () => {
      state.buildType = state.buildType === key ? null : key;
      state.selected = null;
      renderShop();
      renderInspector();
    };
    box.appendChild(card);
  });
  const g = state.game;
  if (!g) return;
  for (const card of box.children) {
    const def = TOWERS[card.dataset.key];
    card.classList.toggle('poor', g.gold < def.cost);
  }
}

function renderInspector() {
  const g = state.game;
  const box = $('inspector');
  if (!box) return;
  const t = g?.towers.find(o => o.id === state.selected);
  if (!t) {
    box.innerHTML = `<div class="muted">Click a built tower to upgrade or sell it.<br/><br/>
      <b>Strategy tips</b><br/>
      · Armour shrugs off arrows — use <b>Mortar</b>, <b>Venom</b> or <b>Ballista</b>.<br/>
      · Frost slows, Tesla chains. Mix them at corners.<br/>
      · A <b>War Beacon</b> buffs every tower around it.<br/>
      · Call waves early for bonus gold; wait between waves for interest.</div>`;
    return;
  }
  const def = TOWERS[t.type];
  const st = g.towerStats(t);
  const cost = g.upgradeCost(t.id);
  const sup = g.supportBonus(t);
  box.innerHTML = `
    <div class="inspHead"><span class="glyph">${def.glyph}</span>
      <div><b>${def.name}</b><div class="muted">Level ${t.level + 1}/3</div></div>
    </div>
    <div class="stats">
      <div><span>Damage</span><b>${Math.round(st.dmg)}</b></div>
      <div><span>Rate</span><b>${st.rate.toFixed(2)}/s</b></div>
      <div><span>Range</span><b>${(st.range / TILE).toFixed(1)}</b></div>
      <div><span>DPS</span><b>${Math.round(st.dmg * st.rate)}</b></div>
    </div>
    ${sup.dmg ? `<div class="buff">+${Math.round(sup.dmg * 100)}% damage from nearby beacons</div>` : ''}
    <div class="inspActions">
      <button id="btnUpgrade" class="btn primary" ${cost == null || g.gold < cost ? 'disabled' : ''}>
        ${cost == null ? 'Max level' : `Upgrade · ${cost}g`}</button>
      <button id="btnSell" class="btn danger">Sell · ${g.sellValue(t.id)}g</button>
    </div>`;
  $('btnUpgrade').onclick = () => {
    const r = g.upgrade(t.id);
    if (!r.ok) return toast(r.msg);
    if (state.roomCode) net.sendAction({ type: 'upgrade', id: t.id, by: state.name });
    renderShop();
  };
  $('btnSell').onclick = () => {
    g.sell(t.id);
    if (state.roomCode) net.sendAction({ type: 'sell', id: t.id, by: state.name });
    state.selected = null;
    renderInspector();
    renderShop();
  };
}

function renderRaids() {
  const box = $('raids');
  if (!box) return;
  box.innerHTML = '';
  box.classList.toggle('hidden', state.mode !== 'versus');
  if (state.mode !== 'versus') return;
  for (const [key, spec] of Object.entries(RAID_SENDERS)) {
    const b = el('button', 'raidBtn');
    b.innerHTML = `${spec.label}<span>${spec.cost}g</span>`;
    b.onclick = () => {
      const g = state.game;
      const r = g.sendRaid(key);
      if (!r.ok) return toast(r.msg);
      if (state.roomCode) {
        const target = state.owner === state.name ? 'guest' : 'host';
        net.sendAction({ type: 'raid', kind: key, by: state.name, target });
      }
      sysChat(`${state.name} launched ${spec.label.replace('Raid: ', '')} raid at the enemy keep!`);
      renderHud(true);
    };
    box.appendChild(b);
  }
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
    const rivalName = state.owner === state.name ? (state.players.find(p => p.name !== state.name)?.name || 'Opponent') : state.owner;
    them.innerHTML = `<span class="dot"></span><span class="pName">${escapeHtml(rivalName)}</span>
      <span class="pLives">${rival ? rival.lives : '?'} ❤</span>`;
    box.appendChild(them);
    const waveRow = el('div', 'miniNote');
    waveRow.textContent = rival ? `Rival: wave ${rival.wave} · ${rival.kills} kills` : 'Waiting for rival…';
    box.appendChild(waveRow);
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

// ===================================================================== chat
function addChat(sender, body, self) {
  const log = $('chatLog');
  if (!log) return;
  const row = el('div', 'msg' + (self ? ' self' : ''));
  row.innerHTML = `<span class="sender">${escapeHtml(sender)}</span><span class="body">${escapeHtml(body)}</span>`;
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
  while (log.children.length > 140) log.removeChild(log.firstChild);
  if (!state.chatOpen && !self && document.body.dataset.screen === 'screen-game') {
    state.unread++;
    $('chatBadge').textContent = state.unread;
    $('chatBadge').classList.remove('hidden');
    $('chatFab').classList.add('ping');
  }
}

function sysChat(text) {
  const log = $('chatLog');
  if (!log) return;
  const row = el('div', 'msg system');
  row.innerHTML = `<span class="body">${escapeHtml(text)}</span>`;
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
}

function clearChat() { const l = $('chatLog'); if (l) l.innerHTML = ''; }

function wireChat() {
  const input = $('chatInput');
  const send = async () => {
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    if (state.roomCode) {
      addChat(state.name || 'you', v, true);
      const r = await net.sendChat(v);
      if (!r.ok) toast('Message not delivered');
    } else {
      addChat(state.name || 'you', v, true);
    }
  };
  $('chatSend').onclick = send;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.stopPropagation(); send(); }
  });
  $('chatFab').onclick = () => toggleChat(!state.chatOpen);
  $('chatClose').onclick = () => toggleChat(false);
  $('chatBackdrop').onclick = () => toggleChat(false);
  document.querySelectorAll('[data-quick]').forEach(b => {
    b.onclick = () => { input.value = b.dataset.quick; input.focus(); };
  });
  window.addEventListener('keydown', e => {
    const inGame = document.body.dataset.screen === 'screen-game';
    if (e.key === 'Enter' && !state.chatOpen && inGame && document.activeElement.tagName !== 'INPUT') {
      toggleChat(true);
      e.preventDefault();
    }
    if (e.key === 'Escape') toggleChat(false);
    if (e.key === ' ' && inGame && !state.chatOpen && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      const g = state.game;
      if (g && g.waveState === 'prep' && !g.gameOver) {
        g.startWave();
        if (state.roomCode) net.sendAction({ type: 'startWave', by: state.name });
      }
    }
  });
}

function toggleChat(open) {
  state.chatOpen = open;
  $('chatPanel').classList.toggle('open', open);
  $('chatBackdrop').classList.toggle('open', open);
  if (open) {
    state.unread = 0;
    $('chatBadge').classList.add('hidden');
    $('chatFab').classList.remove('ping');
    setTimeout(() => $('chatInput').focus(), 120);
  }
}

// ================================================================ game over
function showGameOver(g) {
  const won = g.won;
  $('goTitle').textContent = won ? 'Victory' : 'Defeat';
  $('goTitle').className = won ? 'win' : 'lose';
  $('goSub').textContent = g.gameOverReason || (won ? 'You held the keep.' : 'The keep has fallen.');
  $('goStats').innerHTML = `
    <div><span>Waves</span><b>${won ? WAVES.length : Math.max(0, g.wave - 1)}</b></div>
    <div><span>Kills</span><b>${g.kills}</b></div>
    <div><span>Gold</span><b>${g.goldEarned}</b></div>
    <div><span>Lives</span><b>${g.lives}</b></div>`;
  net.reportScore(state.mode, won ? WAVES.length : g.wave, g.goldEarned, won ? 'victory' : 'defeat');
  $('screen-over').classList.remove('hidden');
  $('screen-over').classList.add('active');
  loadBoard();
}

async function loadBoard() {
  const box = $('boardList');
  box.innerHTML = '<div class="muted">Loading…</div>';
  const rows = await net.leaderboard(state.mode);
  box.innerHTML = '';
  if (!rows.length) { box.innerHTML = '<div class="muted">No runs recorded yet — be the first.</div>'; return; }
  rows.forEach((r, i) => {
    const row = el('div', 'boardRow');
    row.innerHTML = `<span class="rank">${i + 1}</span>
      <span class="bName">${escapeHtml(r.player_name)}</span>
      <span class="bWave">W${r.wave_reached}</span>
      <span class="bGold">${r.gold_earned}g</span>`;
    box.appendChild(row);
  });
}

// ==================================================================== misc
function showScreen(id) {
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

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function bindGameChrome() {
  $('btnWave').onclick = () => {
    const g = state.game;
    if (!g) return;
    if (state.roomCode && !state.isHost) {
      net.sendAction({ type: 'startWave', by: state.name });
      return toast('Asked the host to start');
    }
    g.startWave();
    if (state.roomCode) net.sendAction({ type: 'startWave', by: state.name });
  };
  $('btnPause').onclick = () => {
    state.uiPaused = !state.uiPaused;
    $('btnPause').textContent = state.uiPaused ? 'Resume' : 'Pause';
  };
  $('btnQuit').onclick = () => teardownToLobby();
  $('btnLeave').onclick = () => teardownToLobby();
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
    if (!state.isHost) return toast('Only the host can start');
    beginGame();
    if (state.roomCode) net.sendAction({ type: 'start', by: state.name });
  };
  $('btnCopy').onclick = async () => {
    const link = location.origin + location.pathname + '?room=' + state.roomCode;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied'); }
    catch { toast(state.roomCode); }
  };
}

async function teardownToLobby() {
  cancelAnimationFrame(state.raf);
  state.game = null;
  state._overShown = false;
  state.selected = null;
  if (state.roomCode) {
    if (state.isHost) net.setStatus('lobby');
    await net.leave();
  }
  state.roomCode = null;
  state.players = [];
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
  $('lobbyMode').textContent = MODES[state.mode] || '';
  $('hostOnly')?.classList.toggle('hidden', !state.isHost);
  $('guestNote').classList.toggle('hidden', state.isHost);
}

// =================================================================== start
function init() {
  boot();
  bindGameChrome();
  wireChat();
  showScreen('screen-lobby');
  const params = new URLSearchParams(location.search);
  if (params.get('room')) $('joinCode').value = params.get('room').toUpperCase();
}
init();
