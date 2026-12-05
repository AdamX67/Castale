import { createClient } from '@supabase/supabase-js';

const URL = import.meta.env.VITE_SUPABASE_URL || 'https://lubgxdkteahfdyexxmph.supabase.co';
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_q_U-KPtI7BLrSVHw3XkkkQ_OFOPUppT';

export const supabase = createClient(URL, KEY, {
  realtime: { params: { eventsPerSecond: 20 } },
  global: { headers: { 'x-application-name': 'castale' } }
});

// ---------------------------------------------------------------------------
// Castale net layer
//   Traffic flows: chat (table), presence (table + heartbeat), shared state
//   (host -> state row, guests <- poll), guest actions (action rows, host tail).
//   Realtime websockets are used when they work; otherwise every path falls
//   back to REST polling so the game still runs on restrictive networks.
// ---------------------------------------------------------------------------
export const net = {
  roomCode: null,
  playerName: '',
  channel: null,
  realtime: false,
  peers: [],
  lastActionId: 0,
  onChat: () => {},
  onState: () => {},
  onAction: () => {},
  onPresence: () => {},
  onStatus: () => {},
  _timers: [],
  _seenChat: new Set(),
  invasion: null,

  // ---------------- rooms ----------------
  async createRoom(name, mode, isPublic = true) {
    // 1) atomic server-side allocation (works even if table INSERTs are locked down)
    try {
      const { data, error } = await supabase.rpc('castale_create_room', {
        p_name: name, p_mode: mode, p_public: isPublic
      });
      if (!error && data && data.code) {
        this.lastRoomError = null;
        return { code: data.code, isPublic: data.is_public !== false };
      }
      if (error) this.lastRoomError = error.message;
    } catch (e) { this.lastRoomError = e.message; }

    // 2) fallback: client-side insert with retries
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = randomCode();
      const { error } = await supabase.from('castale_rooms').insert({
        code, host_name: name, mode, status: 'lobby', player_count: 1, is_public: isPublic
      });
      if (!error) { this.lastRoomError = null; return { code, isPublic }; }
      this.lastRoomError = error.message;
      if (!/duplicate|unique/i.test(error.message)) break;
    }
    throw new Error(this.lastRoomError || 'Room service unavailable');
  },

  async findRoom(code) {
    const { data, error } = await supabase
      .from('castale_rooms').select('*').eq('code', code.toUpperCase()).maybeSingle();
    if (error) throw error;
    return data;
  },

  async listRooms() {
    await supabase.rpc('castale_tidy');
    // only public lobby rooms are listed
    const rpc = await supabase.rpc('castale_list_rooms');
    if (!rpc.error && Array.isArray(rpc.data)) return rpc.data;
    const { data, error } = await supabase
      .from('castale_rooms').select('*').eq('status', 'lobby').eq('is_public', true)
      .order('created_at', { ascending: false }).limit(24);
    if (error) throw error;
    return data || [];
  },

  async join(code, name) {
    this.roomCode = code.toUpperCase();
    this.playerName = name;
    this._seenChat = new Set();
    try {
      const { data, error } = await supabase.rpc('castale_join_room', { p_code: this.roomCode, p_name: name });
      if (error) this.lastJoinError = error.message;
      else if (data?.error === 'not_found') this.lastJoinError = 'Room not found';
      else if (data?.error === 'full') this.lastJoinError = 'Room is full';
    } catch (e) { this.lastJoinError = e.message; }
    await this._connectChannel();
    await this.loadHistory();
    await this._beat();
    this._timers.push(setInterval(() => this._beat(), 6000));
    this._timers.push(setInterval(() => this.pollActions(), 900));
    // state is applied by the host in main.js; polling only a side effect guard
    return this.realtime;
  },

  async _connectChannel() {
    const ch = supabase.channel('castale-' + this.roomCode, {
      config: { presence: { key: this.playerName }, broadcast: { self: false } }
    });
    this.channel = ch;
    ch.on('broadcast', { event: 'state' }, ({ payload }) => this.onState(payload));
    ch.on('broadcast', { event: 'action' }, ({ payload }) => this.onAction(payload));
    ch.on('broadcast', { event: 'chat' }, ({ payload }) => {
      if (!payload) return;
      this.onChat({ id: 'b-' + (payload.at || Date.now()) + (payload.body || '').slice(0, 8), sender: payload.sender, body: payload.body, at: payload.at, viaBroadcast: true });
    });
    ch.on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'castale_messages', filter: `room_code=eq.${this.roomCode}` },
      ({ new: row }) => this._emitChat(row));

    await new Promise(resolve => {
      const done = () => resolve();
      ch.subscribe(status => {
        if (status === 'SUBSCRIBED') {
          this.realtime = true;
          this.onStatus('realtime');
          done();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.realtime = false;
          this.onStatus('polling');
          done();
        }
      });
      setTimeout(() => { if (!this.realtime) { this.onStatus('polling'); done(); } }, 4000);
    });
  },

  // ---------------- presence ----------------
  async _beat() {
    try {
      await supabase.rpc('castale_heartbeat', { p_code: this.roomCode, p_name: this.playerName });
      const { data } = await supabase.rpc('castale_room_players', { p_code: this.roomCode });
      if (Array.isArray(data)) {
        this.peers = data.map(r => ({ name: r.player_name, lastSeen: r.last_seen }));
        this.onPresence(this.peers);
      }
    } catch (e) { /* offline-tolerant */ }
  },

  // ---------------- chat ----------------
  async loadHistory() {
    const { data } = await supabase.from('castale_messages')
      .select('id,sender,body,created_at').eq('room_code', this.roomCode)
      .order('created_at', { ascending: false }).limit(60);
    const rows = (data || []).reverse();
    this.chatHistory = rows;
    for (const r of rows) this._emitChat(r, true);
    this.lastChatAt = rows.length ? rows[rows.length - 1].created_at : new Date(0).toISOString();
    return rows;
  },

  _emitChat(row, history = false) {
    if (!row || this._seenChat.has(row.id)) return;
    this._seenChat.add(row.id);
    this.lastChatAt = row.created_at;
    this.onChat({ id: row.id, sender: row.sender, body: row.body, at: row.created_at, history });
  },

  async sendChat(body) {
    const clean = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!clean) return { ok: false, error: 'empty' };
    this.lastChatError = null;

    // solo play: keep a local transcript so chat still works
    if (!this.roomCode) {
      this.localMessages = this.localMessages || [];
      const msg = { id: 'local-' + Date.now(), sender: this.playerName || 'you', body: clean, at: new Date().toISOString() };
      this.localMessages.push(msg);
      if (this.localMessages.length > 100) this.localMessages.shift();
      this.onChat(msg);
      return { ok: true, local: true };
    }

    let error = null;
    try {
      const res = await supabase.from('castale_messages').insert({
        room_code: this.roomCode, sender: this.playerName || 'anon', body: clean
      }).select().maybeSingle();
      error = res.error;
      if (!error && res.data) this._emitChat(res.data);
      if (!error) { this.lastSentAt = new Date().toISOString(); return { ok: true }; }
    } catch (e) { error = e; }

    // fall back to the broadcast channel (works even if the table write is refused)
    this.broadcast('chat', { sender: this.playerName || 'anon', body: clean });

    // and try once more on a short delay in case it was a blip
    try {
      const retry = await supabase.from('castale_messages').insert({
        room_code: this.roomCode, sender: this.playerName || 'anon', body: clean
      }).select().maybeSingle();
      if (!retry.error && retry.data) { this._emitChat(retry.data); return { ok: true, retried: true }; }
    } catch {}

    this.lastChatError = error?.message || 'send failed';
    this.onChat({ id: 'local-' + Date.now(), sender: this.playerName || 'anon', body: clean, local: true });
    return { ok: false, error: this.lastChatError };
  },

  async pollChat() {
    if (!this.roomCode) return;
    try {
      const { data, error } = await supabase.from('castale_messages')
        .select('id,sender,body,created_at').eq('room_code', this.roomCode)
        .gt('created_at', this.lastChatAt || new Date(0).toISOString())
        .order('created_at', { ascending: true }).limit(40);
      if (error) { this.lastPollError = error.message; return; }
      for (const r of data || []) this._emitChat(r);
      this.lastPollError = null;
    } catch (e) { this.lastPollError = e.message; }
  },

  // ---------------- shared state (host -> guests) ----------------
  async sendState(snapshot, seat = 'host') {
    if (!this.roomCode) return;
    if (seat === 'host') {
      supabase.from('castale_states').upsert({
        room_code: this.roomCode, snapshot, updated_at: new Date().toISOString()
      }).then(() => {});
      this.broadcast('state', snapshot);
    } else {
      // guest board travels in the action stream (labelled with its author)
      supabase.from('castale_actions').insert({
        room_code: this.roomCode, by_name: this.playerName,
        type: 'state', payload: snapshot, target: 'host'
      }).then(() => {});
      this.broadcast('state', snapshot);
    }
  },

  async fetchState() {
    if (!this.roomCode) return null;
    const { data } = await supabase.from('castale_states')
      .select('snapshot').eq('room_code', this.roomCode).maybeSingle();
    return data?.snapshot || null;
  },

  broadcast(event, payload) {
    if (this.channel && this.realtime) {
      try { this.channel.send({ type: 'broadcast', event, payload }); } catch {}
    }
  },

  // ---------------- actions (guests -> host) ----------------
  async sendAction(action) {
    if (!this.roomCode) return;
    const { by, ...rest } = action;
    const target = rest.target || 'host';
    delete rest.target;
    try {
      const { data } = await supabase.from('castale_actions').insert({
        room_code: this.roomCode, by_name: by || this.playerName,
        type: action.type, payload: rest, target
      }).select('id').maybeSingle();
      if (data?.id) this.lastActionId = Math.max(this.lastActionId, data.id);
    } catch {}
    // guests mirror their board into the action stream so the host can see it
    if (action.type === 'state') return;
  },

  async pollActions() {
    if (!this.roomCode) return;
    const { data } = await supabase.from('castale_actions')
      .select('id,by_name,type,payload,target').eq('room_code', this.roomCode)
      .gt('id', this.lastActionId).order('id', { ascending: true }).limit(60);
    for (const row of data || []) {
      this.lastActionId = Math.max(this.lastActionId, row.id);
      if (row.type === 'state') {
        if (this.ownerName && row.by_name === this.ownerName) this.onState(row.payload);
        continue;
      }
      this.onAction({ ...row.payload, type: row.type, by: row.by_name, target: row.target, viaDb: true });
    }
  },

  // ---------------- results ----------------
  async checkUnlock(name) {
    const { data, error } = await supabase.rpc('castale_check_unlock', { p_name: name });
    if (error) throw error;
    return data;
  },

  async reportWave(name, wave) {
    const { data, error } = await supabase.rpc('castale_report_wave', { p_name: name, p_wave: wave });
    if (error) throw error;
    return data;
  },

  // Unranked result: recorded for history, never pays gems. Writes have to go
  // through the RPC — castale_scores has no INSERT policy, so a direct insert
  // from the browser would be rejected (and, before that, was wide open).
  async reportScore(mode, wave, gold, result, { difficulty = 'medium', score = 0, kills = 0 } = {}) {
    const tag = String(mode || 'solo');
    const [gameMode, diffFromMode] = tag.split(':');
    const diff = ['easy', 'medium', 'hard', 'nightmare'].includes(diffFromMode)
      ? diffFromMode : difficulty;
    try {
      const { data, error } = await supabase.rpc('castale_report_run', {
        p_player_name: this.playerName || 'guest',
        p_mode: ['solo', 'coop', 'versus'].includes(gameMode) ? gameMode : 'solo',
        p_difficulty: diff,
        p_wave: Math.max(1, Math.round(wave)),
        p_score: Math.max(0, Math.round(score || gold || 0)),
        p_kills: Math.max(0, Math.round(kills)),
        p_gold: Math.max(0, Math.round(gold)),
        p_result: result === 'victory' ? 'victory' : result === 'defeat' ? 'defeat' : 'ended'
      });
      return error ? null : data;
    } catch { return null; }
  },

  // The lobby/leaderboard board: verified runs only, best score first.
  async leaderboard(difficulty = 'all', limit = 8) {
    let q = supabase.from('castale_scores')
      .select('player_name,mode,difficulty,wave_reached,score,gold_earned,total_kills,shatters,verified,created_at')
      .eq('verified', true)
      .order('score', { ascending: false }).limit(limit);
    if (difficulty && difficulty !== 'all') q = q.eq('difficulty', difficulty);
    const { data } = await q;
    return data || [];
  },

  // ---------------- meta / community ----------------
  async publishMap({ name, cols, rows, path, air, nickname }) {
    const { data, error } = await supabase.rpc('castale_publish_map', {
      p_nickname: nickname, p_name: name, p_cols: cols, p_rows: rows,
      p_path: path, p_air: air
    });
    if (error) throw error;
    return data;
  },

  async communityMaps(limit = 30) {
    const { data, error } = await supabase.from('castale_maps')
      .select('id,name,author,cols,rows,path,air,plays,created_at')
      .order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return data || [];
  },

  async setStatus(status) {
    try { await supabase.rpc('castale_set_status', { p_code: this.roomCode, p_status: status }); } catch {}
  },

  async leave() {
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    if (this.roomCode) {
      try { await supabase.rpc('castale_leave_room', { p_code: this.roomCode }); } catch {}
      try { await supabase.from('castale_presence').delete()
        .eq('room_code', this.roomCode).eq('player_name', this.playerName); } catch {}
    }
    if (this.channel) { try { await supabase.removeChannel(this.channel); } catch {} }
    this.channel = null;
    this.realtime = false;
    this.roomCode = null;
    this.lastActionId = 0;
  }
};

function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += letters[Math.floor(Math.random() * letters.length)];
  return s;
}
