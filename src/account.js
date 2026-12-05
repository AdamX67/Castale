// ---------------------------------------------------------------------------
// Castale accounts — real Supabase auth with a persisted session and a
// profile row (display name, best wave, Rail unlock, games played).
// ---------------------------------------------------------------------------
import { supabase } from './net.js';

export const account = {
  user: null,
  profile: null,
  onChange: () => {},
  _sub: null,

  async init() {
    try {
      const { data } = await supabase.auth.getSession();
      this.user = data?.session?.user || null;
      if (this.user) await this.loadProfile();
    } catch { /* offline */ }

    try {
      const { data } = supabase.auth.onAuthStateChange(async (_event, session) => {
        this.user = session?.user || null;
        if (this.user) await this.loadProfile();
        else this.profile = null;
        this.onChange(this.user);
      });
      this._sub = data?.subscription || null;
    } catch { /* offline */ }
    this.onChange(this.user);
    return this.user;
  },

  get displayName() {
    return this.profile?.display_name || this.user?.user_metadata?.display_name
      || (this.user?.email ? this.user.email.split('@')[0] : '');
  },

  async loadProfile() {
    if (!this.user) { this.profile = null; return null; }
    const { data, error } = await supabase.from('castale_profiles')
      .select('id,display_name,rail_unlocked,best_wave,games_played').eq('id', this.user.id).maybeSingle();
    if (error) { this.lastError = error.message; }
    if (data) {
      this.profile = data;
    } else {
      // trigger may not have fired yet — create it ourselves
      const name = this.user.user_metadata?.display_name
        || (this.user.email || 'warden').split('@')[0];
      const ins = await supabase.from('castale_profiles')
        .insert({ id: this.user.id, display_name: name }).select().maybeSingle();
      this.profile = ins.data || { id: this.user.id, display_name: name, rail_unlocked: false, best_wave: 0, games_played: 0 };
    }
    return this.profile;
  },

  async signUp(email, password, displayName) {
    const { data, error } = await supabase.auth.signUp({
      email, password,
      options: { data: { display_name: displayName } }
    });
    if (error) throw error;
    this.user = data.user || data.session?.user || null;
    if (data.session) await this.loadProfile();
    else if (this.user) await this.loadProfile();
    this.onChange(this.user);
    return { user: this.user, needsConfirm: !data.session };
  },

  async signIn(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user;
    await this.loadProfile();
    this.onChange(this.user);
    return this.user;
  },

  async signOut() {
    try { await supabase.auth.signOut(); } catch {}
    this.user = null;
    this.profile = null;
    this.onChange(null);
  },

  // persist progress for the signed-in account
  async reportProgress(wave, gold, result) {
    if (!this.user) return null;
    try {
      const { data, error } = await supabase.rpc('castale_report_progress', {
        p_wave: wave, p_gold: gold, p_result: result
      });
      if (error) throw error;
      if (data && !data.error) {
        this.profile = {
          ...(this.profile || {}),
          best_wave: data.best_wave,
          rail_unlocked: data.rail,
          games_played: data.games,
          display_name: data.name
        };
        this.onChange(this.user);
      }
      return data;
    } catch (e) {
      this.lastError = e.message;
      return null;
    }
  },

  get isSignedIn() { return !!this.user; },

  validate(email, password, name) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email';
    if (!password || password.length < 6) return 'Password needs at least 6 characters';
    if (name != null && name.trim().length < 3) return 'Callsign needs at least 3 characters';
    return null;
  }
};
