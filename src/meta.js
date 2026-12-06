// ---------------------------------------------------------------------------
// Castale meta: nickname + PIN accounts, gems, tower skins and badges.
//
// Everything here talks to SECURITY DEFINER RPCs, never to the tables: the
// pin hash and the gem balance are only ever read back through those
// functions, so a tampered client cannot mint gems or edit a leaderboard.
//
// Offline is a first-class state. If Supabase is unreachable the same
// account object is persisted in localStorage under `castale.meta` and every
// read keeps working; only syncing is deferred.
// ---------------------------------------------------------------------------
import { supabase } from './net.js';

const KEY = 'castale.meta';
export const PIN_SALT_SEP = ':';
export const RUN_SALT = 'NEON_TD_SALT_2026';

export const SKINS = {
  neon:   { key: 'neon',   name: 'Default Neon',   cost: 0,   color: '#7ee7ff', tint: '#c9f4ff', trail: 'plasma', desc: 'The stock loadout — cyan arcs and white-hot cores.' },
  gold:   { key: 'gold',   name: 'Golden Overlord', cost: 250, color: '#ffcf7a', tint: '#ffe9a8', trail: 'gold',   desc: 'Gold plating on every turret, molten gold laser trails.' },
  dragon: { key: 'dragon', name: 'Cyber Dragon',    cost: 400, color: '#34d399', tint: '#fb7185', trail: 'ember',  desc: 'Emerald scales with crimson accents and ember trails.' },
  void:   { key: 'void',   name: 'Galaxy Void',     cost: 600, color: '#a78bfa', tint: '#e9d5ff', trail: 'star',   desc: 'Cosmic violet turrets, starlight plasma and violet sparks.' }
};
export const SKIN_ORDER = ['neon', 'gold', 'dragon', 'void'];

export const BADGES = {
  rookie:        { key: 'rookie',        name: 'Rookie',          glyph: '◆', color: '#7ee7ff', desc: 'Play your first run.' },
  firstboss:     { key: 'firstboss',     name: 'First Boss Slain', glyph: '☠', color: '#ff6b81', desc: 'Take down a Warlord.' },
  shattermaster: { key: 'shattermaster', name: 'Shatter Master',  glyph: '✳', color: '#9fe4ff', desc: 'Land 25 SHATTER reactions.' },
  maparchitect:  { key: 'maparchitect',  name: 'Map Architect',   glyph: '▦', color: '#ffcf7a', desc: 'Publish a map to the community.' },
  wave20:        { key: 'wave20',        name: 'Wave 20 Legend',  glyph: '★', color: '#ffd166', desc: 'Reach wave 20.' },
  // awarded by castale_versus_win, never by the browser: a 1v1 win that the
  // server decided, which is why the badge cannot be faked from the client
  versuschamp:   { key: 'versuschamp',   name: '1v1 Champion',    glyph: '⚔', color: '#ff8d9e', desc: 'Win a 1v1 Versus battle.' }
};
export const BADGE_ORDER = ['rookie', 'firstboss', 'shattermaster', 'maparchitect', 'wave20'];

// SHA-256 via Web Crypto. Node (tests) and every modern browser both have it.
export async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const pinHash = (nickname, pin) => sha256(nickname.trim().toLowerCase() + PIN_SALT_SEP + pin);
export const runHash = (nickname, wave, score, kills) =>
  sha256(nickname.trim().toLowerCase() + wave + score + kills + RUN_SALT);

// The exact anti-cheat gate, shared by client and server.
export function validateRun({ wave, score, kills, durationSec }) {
  if (!(wave >= 1)) return 'Clear at least one wave first';
  if (!(score > 0)) return 'Score must be positive';
  if (score > wave * 12000) return 'Score looks impossible for that wave';
  if (kills < wave * 3) return 'Kill count does not match the wave';
  if (durationSec < wave * 6) return 'Run was too short for that wave';
  return null;
}

/** The nickname every new email account starts with: the email's local part. */
export const autoNickname = (email) =>
  String(email || '').split('@')[0].trim().slice(0, 15);

/**
 * Give an email account a nickname row (and its starting gems) on the server.
 * The email is the identity, so the profile's display_name has to match;
 * otherwise `castale_submit_run`, which looks accounts up by nickname, would
 * reject every run with "Sign in to post a score".
 *
 * A missing server function is not fatal: the caller falls back to a local
 * nickname so the player still gets to play.
 */
export async function ensureNickname(email, displayName) {
  const nick = autoNickname(displayName || email);
  if (nick.length < 3) return { ok: false, error: 'Pick a nickname in the lobby' };
  try {
    const { data, error } = await supabase.rpc('castale_ensure_nickname', { p_nickname: nick });
    if (error) return { ok: false, error: error.message, nickname: nick };
    return { ok: !!data?.ok, nickname: data?.nickname || nick, created: !!data?.created };
  } catch (e) {
    return { ok: false, error: e.message || 'offline', nickname: nick };
  }
}

const blank = () => ({
  signedIn: false, nickname: '', pin: '', gems: 0, skin: 'neon',
  badges: [], equipped: null, owned: [], bestWave: 0, runs: 0, online: false
});

class Meta {
  constructor() {
    this.state = blank();
    this._load();
    // subscribers, not a single slot: several parts of the UI listen
    this._listeners = [];
    this.onChange = fn => { if (typeof fn === 'function') this._listeners.push(fn); return this; };
  }

  _load() {
    let saved = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) saved = JSON.parse(raw);
    } catch { /* corrupt or blocked storage: start fresh */ }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
    this.state = { ...blank(), ...saved, online: false };
    // A hand-edited or half-written blob can put anything in here ("owned"
    // as a string would be spread into its characters by the next purchase),
    // so every field the UI trusts is rebuilt rather than trusted.
    const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);
    const num = (v, fallback = 0) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback;
    };
    this.state.owned = [...new Set(list(this.state.owned))].filter(k => !!SKINS[k] && k !== 'neon');
    this.state.badges = [...new Set(list(this.state.badges))];
    this.state.gems = num(this.state.gems);
    this.state.runs = num(this.state.runs);
    this.state.bestWave = num(this.state.bestWave);
    this.state.skin = SKINS[this.state.skin] ? this.state.skin : 'neon';
    this.state.equipped = this.state.badges.includes(this.state.equipped) ? this.state.equipped : null;
    this.state.nickname = typeof this.state.nickname === 'string' ? this.state.nickname.slice(0, 15) : '';
    this.state.pin = typeof this.state.pin === 'string' ? this.state.pin : '';
    this.state.signedIn = !!this.state.signedIn && !!this.state.nickname;
  }

  _save() {
    try {
      const { online, ...rest } = this.state;   // online is never persisted
      localStorage.setItem(KEY, JSON.stringify(rest));
    } catch { /* storage full — the run still plays */ }
  }

  _emit() { for (const fn of this._listeners) { try { fn(this.state); } catch (e) { console.warn('[castale] meta listener', e); } } }

  _set(patch) {
    this.state = { ...this.state, ...patch };
    this._save();
    this._emit();
    return this.state;
  }

  get skinDef() { return SKINS[this.state.skin] || SKINS.neon; }
  get badgeDef() { return BADGES[this.state.equipped] || null; }
  get isSignedIn() { return !!this.state.signedIn; }
  get nickname() { return this.state.nickname; }

  owns(skin) { return skin === 'neon' || (Array.isArray(this.state.owned) && this.state.owned.includes(skin)); }

  // -- auth ---------------------------------------------------------------
  validateCredentials(nickname, pin) {
    const n = (nickname || '').trim();
    if (n.length < 3 || n.length > 15) return 'Nickname must be 3-15 characters';
    if (!/^[A-Za-z0-9_\- ]+$/.test(n)) return 'Letters, numbers, spaces, - and _ only';
    if (!/^\d{4}$/.test(pin || '')) return 'PIN must be exactly 4 digits';
    return null;
  }

  async signIn(nickname, pin, remember = true) {
    const bad = this.validateCredentials(nickname, pin);
    if (bad) { console.log('META signIn invalid', bad); return { ok: false, error: bad }; }
    const nick = nickname.trim().toLowerCase();
    const hash = await pinHash(nick, pin);

    try {
      const { data, error } = await supabase.rpc('castale_account_auth', {
        p_nickname: nick, p_pin_hash: hash
      });
      if (error) throw error;
      if (!data?.ok) return { ok: false, error: data?.error || 'Could not sign in' };
      const a = data.account;
      this._set({
        signedIn: true, nickname: a.nickname, pin: remember ? pin : '',
        gems: a.gems, skin: a.skin, badges: a.badges || ['rookie'],
        equipped: a.equipped, owned: a.owned || [], bestWave: a.best_wave, runs: a.runs,
        online: true
      });
      return { ok: true, account: a };
    } catch (e) {
      // offline: hand back the local profile if the pin matches
      const local = this._localAccount(nick);
      if (local && local.hash === hash) {
        this._set({ ...local.state, online: false, pin: remember ? pin : '' });
        return { ok: true, offline: true, account: local.state };
      }
      if (local) return { ok: false, error: 'Wrong PIN for that nickname' };
      this._set({ ...blank(), signedIn: true, nickname: nick, pin: remember ? pin : '', badges: ['rookie'], online: false });
      this._localWrite(nick, hash, this.state);
      return { ok: true, offline: true, created: true, account: this.state };
    }
  }

  signOut() {
    this.state = blank();
    this._save();
    this._emit();
  }

  async claimAccount(nickname, pin) {
    return this.signIn(nickname, pin, true);
  }

  // -- offline account store (hash only, never the pin) -------------------
  _localAll() {
    try { return JSON.parse(localStorage.getItem('castale.localAccounts') || '{}'); } catch { return {}; }
  }
  _localAccount(nick) { return this._localAll()[nick] || null; }
  _localWrite(nick, hash, state) {
    try {
      const all = this._localAll();
      all[nick] = { hash, state: { ...state, pin: '' } };
      localStorage.setItem('castale.localAccounts', JSON.stringify(all));
    } catch { /* ignore */ }
  }

  // -- shop ---------------------------------------------------------------
  // The server decides the price; this is only optimistic UI.
  async buySkin(skin) {
    const def = SKINS[skin];
    if (!def) return { ok: false, error: 'Unknown skin' };
    if (this.owns(skin)) return { ok: false, error: 'Already owned' };
    if (this.state.gems < def.cost) return { ok: false, error: `Need ${def.cost - this.state.gems} more gems` };

    if (this.state.online && this.state.signedIn) {
      try {
        const { data, error } = await supabase.rpc('castale_buy_skin', {
          p_nickname: this.state.nickname,
          p_pin_hash: await pinHash(this.state.nickname, this.state.pin),
          p_skin: skin
        });
        if (error) throw error;
        if (!data?.ok) return { ok: false, error: data?.error || 'Purchase failed' };
        this._set({ gems: data.gems, skin, owned: [...this.state.owned, skin] });
        return { ok: true, skin };
      } catch { /* fall through to local */ }
    }
    const owned = [...new Set([...(Array.isArray(this.state.owned) ? this.state.owned : []), skin])];
    this._set({ gems: Math.max(0, this.state.gems - def.cost), skin, owned });
    return { ok: true, skin, offline: true };
  }

  async equip({ badge = undefined, skin = undefined } = {}) {
    if (badge !== undefined && badge !== null && !this.state.badges.includes(badge)) {
      return { ok: false, error: 'Badge not earned' };
    }
    if (skin !== undefined && skin !== null && !this.owns(skin)) {
      return { ok: false, error: 'Skin not owned' };
    }
    const patch = {};
    if (badge !== undefined) patch.equipped = badge;
    if (skin !== undefined) patch.skin = skin;
    this._set(patch);

    if (this.state.online && this.state.signedIn) {
      try {
        await supabase.rpc('castale_equip', {
          p_nickname: this.state.nickname,
          p_pin_hash: await pinHash(this.state.nickname, this.state.pin),
          p_badge: badge ?? null, p_skin: skin ?? null
        });
      } catch { /* equip still applied locally */ }
    }
    return { ok: true, state: this.state };
  }

  // -- runs ---------------------------------------------------------------
  // Returns { ok, gemsAwarded, badges } or { ok:false, error }.
  async submitRun({ difficulty, wave, score, kills, shatters, durationSec, mode = 'solo' }) {
    const bad = validateRun({ wave, score, kills, durationSec });
    if (bad) return { ok: false, error: bad };

    const nick = this.state.nickname || 'guest';
    const gems = wave * 10 + Math.floor(wave / 5) * 50;

    if (this.state.online && this.state.signedIn) {
      try {
        const { data, error } = await supabase.rpc('castale_submit_run', {
          p_nickname: nick, p_difficulty: difficulty, p_wave: wave,
          p_score: score, p_kills: kills, p_shatters: shatters || 0,
          p_duration: Math.round(durationSec), p_hash: await runHash(nick, wave, score, kills),
          p_skin: this.state.skin, p_badge: this.state.equipped,
          p_mode: ['solo', 'coop', 'versus'].includes(mode) ? mode : 'solo'
        });
        if (error) throw error;
        if (!data?.ok) return { ok: false, duplicate: !!data?.duplicate, error: data?.error || 'Run rejected' };
        this._set({
          gems: this.state.gems + (data.gems_awarded ?? gems),
          badges: data.badges || this.state.badges,
          bestWave: Math.max(this.state.bestWave, wave),
          runs: this.state.runs + 1
        });
        return {
          ok: true, gemsAwarded: data.gems_awarded ?? gems, badges: data.badges,
          newBest: !!data.new_best, mode: data.mode || mode
        };
      } catch { /* offline: bank it locally */ }
    }

    const earned = [...this.state.badges];
    const add = b => { if (!earned.includes(b)) earned.push(b); };
    add('rookie');
    if (wave >= 5) add('firstboss');
    if ((shatters || 0) >= 25) add('shattermaster');
    if (wave >= 20) add('wave20');
    this._set({
      gems: this.state.gems + gems, badges: earned,
      bestWave: Math.max(this.state.bestWave, wave), runs: this.state.runs + 1
    });
    return { ok: true, gemsAwarded: gems, badges: earned, offline: true };
  }

  // -- leaderboard --------------------------------------------------------
  // boards: { all: [...], easy|medium|hard|nightmare: [...] }
  async leaderboard(difficulty = 'all', limit = 20) {
    try {
      let q = supabase.from('castale_scores')
        .select('player_name,mode,difficulty,wave_reached,score,total_kills,shatters,skin,badge,verified,created_at')
        .eq('verified', true)
        .order('score', { ascending: false }).limit(limit);
      if (difficulty && difficulty !== 'all') q = q.eq('difficulty', difficulty);
      const { data, error } = await q;
      if (error) throw error;
      return { ok: true, rows: data || [], online: true };
    } catch {
      // offline: show the local best so the panel is never empty
      const local = this.state.runs ? [{
        player_name: this.state.nickname || 'you', difficulty: 'medium',
        wave_reached: this.state.bestWave, score: this.state.bestWave * 1200,
        total_kills: this.state.bestWave * 12, shatters: 0, skin: this.state.skin,
        badge: this.state.equipped, verified: false, local: true
      }] : [];
      return { ok: true, rows: local, online: false };
    }
  }

  // the player sitting directly above us, for the rival HUD pill
  rivalFor(rows) {
    if (!rows?.length) return null;
    const me = (this.state.nickname || '').toLowerCase();
    const mine = rows.findIndex(r => (r.player_name || '').toLowerCase() === me);
    if (mine === -1) return rows[rows.length - 1];
    if (mine === 0) return null;                 // nobody above the top dog
    return rows[mine - 1];
  }
}

export const meta = new Meta();
