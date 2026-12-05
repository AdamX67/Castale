// ---------------------------------------------------------------------------
// Anti-cheat run tracker.
//
// The live numbers the leaderboard trusts — score, gold, waves, kills and the
// start time — live in this closure. Nothing here is exposed on `window`, and
// the only way out is `snapshot()`, which returns a frozen copy.
//
// The run hash is SHA-256 of (nickname + wave + score + kills + salt), the
// same string the server recomputes in `castale_submit_run`. Gem payouts are
// derived from the wave count, so a forged score cannot mint gems.
// ---------------------------------------------------------------------------
import { runHash, validateRun } from './meta.js';

const state = {
  nickname: '',
  score: 0,
  gold: 0,
  wavesCleared: 0,
  totalKills: 0,
  shatters: 0,
  runStartTime: 0,
  running: false
};

export const runTracker = {
  begin(nickname) {
    state.nickname = (nickname || 'guest').toLowerCase();
    state.score = 0;
    state.gold = 0;
    state.wavesCleared = 0;
    state.totalKills = 0;
    state.shatters = 0;
    state.runStartTime = Date.now();
    state.running = true;
  },

  // called from the game loop; cheap enough to run every frame
  sync({ score, gold, wave, kills, shatters }) {
    if (!state.running) return;
    state.score = Math.max(0, Math.floor(score || 0));
    state.gold = Math.max(0, Math.floor(gold || 0));
    state.wavesCleared = Math.max(0, Math.floor((wave || 0) - 1));
    state.totalKills = Math.max(0, Math.floor(kills || 0));
    state.shatters = Math.max(0, Math.floor(shatters || 0));
  },

  get durationSec() {
    return state.running ? Math.max(0, Math.round((Date.now() - state.runStartTime) / 1000)) : 0;
  },

  // public, read-only view
  snapshot() {
    return Object.freeze({
      nickname: state.nickname,
      score: state.score,
      gold: state.gold,
      wavesCleared: state.wavesCleared,
      totalKills: state.totalKills,
      shatters: state.shatters,
      durationSec: this.durationSec,
      running: state.running
    });
  },

  // The client-side gate. Returns { ok, reason } without touching the network.
  async seal() {
    const snap = this.snapshot();
    const reason = validateRun({
      wave: snap.wavesCleared, score: snap.score,
      kills: snap.totalKills, durationSec: snap.durationSec
    });
    if (reason) return { ok: false, reason, snapshot: snap };
    const hash = await runHash(snap.nickname, snap.wavesCleared, snap.score, snap.totalKills);
    return { ok: true, hash, snapshot: snap };
  },

  end() {
    const snap = this.snapshot();
    state.running = false;
    return snap;
  }
};
