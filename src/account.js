// ---------------------------------------------------------------------------
// Castale accounts — real Supabase auth with a persisted session and a
// profile row (display name, best wave, Rail unlock, games played).
// ---------------------------------------------------------------------------
import { supabase } from './net.js';
import { autoNickname } from './meta.js';

export const account = {
  user: null,
  profile: null,
  onChange: () => {},
  _sub: null,
  /** set when the page was opened from a reset link that could not be used */
  linkError: '',

  // Supabase turns `#access_token=…&type=recovery` (or a PKCE `?code=…`) into
  // a session exactly once, on init, so the auth client must exist before the
  // first `getSession()`. Reading the URL ourselves only reports *why* a link
  // failed — the token itself is never parsed here.
  _readLinkError() {
    try {
      const h = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
      if (h.get('error') || h.get('error_description')) {
        const code = h.get('error_code');
        if (code === 'otp_expired' || /expired/i.test(h.get('error_description') || ''))
          return 'That reset link has expired. Press "Forgot password?" to get a fresh one.';
        return h.get('error_description')?.replace(/\+/g, ' ') || 'That sign-in link could not be used.';
      }
      const q = new URLSearchParams(String(location.search || ''));
      if (q.get('error') || q.get('error_description'))
        return 'That sign-in link could not be used. Try again.';
    } catch { /* offline */ }
    return '';
  },

  async init() {
    this.linkError = this._readLinkError();
    try {
      const { data } = await supabase.auth.getSession();
      this.user = data?.session?.user || null;
      if (this.user) await this.loadProfile();
    } catch { /* offline */ }
    if (this.linkError) {
      try { document.dispatchEvent(new CustomEvent('castale:recovery')); } catch {}
    }

    try {
      const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          this._recovery = true;
          // let the UI open the "choose a new password" screen
          try { document.dispatchEvent(new CustomEvent('castale:recovery')); } catch {}
        }
        if (event === 'SIGNED_OUT') this._recovery = false;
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

  // Password recovery. Supabase mails a link back to this page with a
  // `type=recovery` token; onAuthStateChange fires PASSWORD_RECOVERY when the
  // user lands on it, and completeReset() sets the new password there.
  async requestPasswordReset(email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')) return { ok: false, error: 'Enter a valid email first' };
    try {
      // Supabase only honours a redirect that is on the project's allow-list.
      // This is the default target; override it with VITE_AUTH_REDIRECT when
      // the app is hosted somewhere new (a preview URL, a custom domain).
      const configured = import.meta.env?.VITE_AUTH_REDIRECT;
      const redirectTo = configured || (location.origin + location.pathname);
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) {
        // the provider's own wording ("email rate limit exceeded") reads like a
        // bug to a player; say what they can actually do about it
        const msg = error.message || '';
        if (/rate limit|too many/i.test(msg))
          return { ok: false, error: 'Too many reset mails just now — wait an hour and try again.' };
        if (/(invalid|unable to validate).*(email|address)|(email|address).*(invalid|not valid)/i.test(msg))
          return { ok: false, error: "That address isn't one this account uses. Check the spelling." };
        return { ok: false, error: msg };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message || 'Could not send the reset mail' };
    }
  },

  // called from the recovery screen; the recovery token is already the session
  async completeReset(password) {
    if (!password || password.length < 6) return { ok: false, error: 'Password needs at least 6 characters' };
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { ok: false, error: error.message };
      this.user = (await supabase.auth.getUser()).data?.user || this.user;
      await this.loadProfile();
      this.onChange(this.user);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message || 'Could not set the password' };
    }
  },

  // Give this email account a nickname row on the server. Returns
  // { ok, nickname, created } or { ok:false, error, taken }.
  async ensureNickname(email, displayName) {
    if (!this.user) return { ok: false, error: 'Sign in first' };
    const nick = autoNickname(displayName || email || this.user.email || '');
    if (!nick || nick.length < 3) return { ok: false, error: 'Pick a nickname in the lobby' };
    try {
      const { data, error } = await supabase.rpc('castale_ensure_nickname', { p_nickname: nick });
      if (error) return { ok: false, error: error.message, nickname: nick };
      if (!data?.ok) return { ok: false, error: data?.error || 'Nickname refused', taken: !!data?.taken, nickname: nick };
      if (this.profile) this.profile.nickname = data.nickname || nick;
      return { ok: true, nickname: data.nickname || nick, created: !!data.created };
    } catch (e) {
      return { ok: false, error: e.message || 'offline', nickname: nick };
    }
  },

  // 1v1 champion payout. The claim is only a claim: castale_versus_win checks
  // the session, rate-limits a repeat, and decides the gems and the badge.
  async versusWin(matchKey, kills) {
    if (!this.user) return { ok: false, error: 'Sign in to claim the reward' };
    try {
      const { data, error } = await supabase.rpc('castale_versus_win', {
        p_match: String(matchKey || 'match').slice(0, 32),
        p_kills: Math.max(0, Math.floor(Number(kills) || 0))
      });
      if (error) return { ok: false, error: error.message };
      if (!data?.ok) return { ok: false, error: data?.error || 'Reward refused' };
      if (this.profile) this.profile.badges = data.badges || this.profile.badges;
      return data;
    } catch (e) {
      return { ok: false, error: e.message || 'Could not claim the reward' };
    }
  },

  // true when the page was opened from a recovery link
  get recoveryPending() { return !!this._recovery; },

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
