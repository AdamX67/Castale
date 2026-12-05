// ---------------------------------------------------------------------------
// Castale sound: every effect is synthesised at runtime with Web Audio, so the
// game ships without a single audio file. Nothing is created until the first
// user gesture (browsers refuse to start a context before that), and every
// voice is capped so a wave of 40 enemies can't spawn 40 oscillators.
// ---------------------------------------------------------------------------

const MUTE_KEY = 'castale.muted';

// a sound that fires more often than its gap is simply skipped, not queued
const GAP = { zap: 0.045, freeze: 0.07, boom: 0.09, rail: 0.11, hit: 0.03, chime: 0.2, alarm: 0.6, shatter: 0.12, merge: 0.2, build: 0.08, lose: 1.2, click: 0.05 };

class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = localStorage.getItem(MUTE_KEY) !== '1';
    this._last = Object.create(null);
    this._noise = null;
    this.volume = 0.34;
  }

  // must be called from a gesture handler; safe to call repeatedly
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;
      // a gentle limiter keeps stacked explosions from clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 22;
      comp.ratio.value = 8;
      this.master.connect(comp).connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  setEnabled(on) {
    this.enabled = !!on;
    localStorage.setItem(MUTE_KEY, this.enabled ? '0' : '1');
    if (this.master && this.ctx) {
      const v = this.enabled ? this.volume : 0;
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
    if (this.enabled) this.unlock();
  }

  toggle() { this.setEnabled(!this.enabled); return this.enabled; }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  // shared 2s of white noise, built once
  noiseBuffer() {
    if (this._noise) return this._noise;
    const n = Math.floor(this.ctx.sampleRate * 2);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this._noise = buf;
    return buf;
  }

  noise(dur, { gain = 0.3, filter = 'lowpass', freq = 900, q = 1, pan = 0, sweep = 0 } = {}) {
    const ctx = this.ctx, t = this.now;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true;
    src.playbackRate.value = 1 + Math.random() * 0.2;
    const bp = ctx.createBiquadFilter();
    bp.type = filter;
    bp.frequency.setValueAtTime(freq, t);
    if (sweep) bp.frequency.exponentialRampToValueAtTime(Math.max(40, freq + sweep), t + dur);
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.012, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.panNode(pan);
    const chain = src.connect(bp).connect(g);
    if (p) chain.connect(p).connect(this.master); else chain.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
    return g;
  }

  tone(freq, dur, { type = 'sine', gain = 0.2, to = null, glide = null, pan = 0, delay = 0, detune = 0 } = {}) {
    const ctx = this.ctx, t = this.now + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + (glide ?? dur));
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.panNode(pan);
    const chain = o.connect(g);
    if (p) chain.connect(p).connect(this.master); else chain.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
    return o;
  }

  panNode(pan) {
    if (!pan || typeof this.ctx.createStereoPanner !== 'function') return null;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    return p;
  }

  // pan from a board pixel x, so a tower on the left is heard on the left
  static panFor(x, width) {
    if (!width) return 0;
    return ((x / width) * 2 - 1) * 0.55;
  }

  play(name, opts = {}) {
    if (!this.enabled) return;
    if (!this.ctx && !this.unlock()) return;
    if (!this.enabled) return;
    const gap = GAP[name] ?? 0.05;
    const t = this.now;
    if (this._last[name] && t - this._last[name] < gap) return;
    this._last[name] = t;
    const pan = opts.pan || 0;
    const vol = opts.gain ?? 1;
    try {
      switch (name) {
        case 'zap':
          this.noise(0.07, { gain: 0.10 * vol, filter: 'bandpass', freq: 2600, q: 4, pan, sweep: -1600 });
          this.tone(880 + Math.random() * 240, 0.09, { type: 'square', gain: 0.055 * vol, to: 320, pan });
          break;
        case 'freeze':
          this.tone(1320, 0.22, { type: 'triangle', gain: 0.09 * vol, to: 620, pan });
          this.tone(1980, 0.14, { type: 'sine', gain: 0.045 * vol, to: 1500, pan, delay: 0.02 });
          this.noise(0.16, { gain: 0.05 * vol, filter: 'highpass', freq: 3200, pan });
          break;
        case 'boom':
          this.tone(150, 0.34, { type: 'sine', gain: 0.26 * vol, to: 42, pan });
          this.noise(0.28, { gain: 0.16 * vol, filter: 'lowpass', freq: 1200, pan, sweep: -900 });
          break;
        case 'rail':
          this.noise(0.10, { gain: 0.14 * vol, filter: 'highpass', freq: 1800, pan });
          this.tone(2400, 0.13, { type: 'sawtooth', gain: 0.07 * vol, to: 260, pan });
          this.tone(120, 0.18, { type: 'sine', gain: 0.10 * vol, to: 60, pan });
          break;
        case 'shatter':
          this.noise(0.24, { gain: 0.14 * vol, filter: 'highpass', freq: 2600, pan });
          for (let i = 0; i < 4; i++) {
            this.tone(1400 + i * 420 + Math.random() * 180, 0.16, { type: 'triangle', gain: 0.035 * vol, pan, delay: i * 0.028 });
          }
          break;
        case 'hit':
          this.tone(220 + Math.random() * 60, 0.05, { type: 'square', gain: 0.03 * vol, pan });
          break;
        case 'chime':
          this.tone(784, 0.24, { type: 'triangle', gain: 0.1 * vol });
          this.tone(1175, 0.30, { type: 'triangle', gain: 0.085 * vol, delay: 0.07 });
          this.tone(1568, 0.34, { type: 'sine', gain: 0.06 * vol, delay: 0.14 });
          break;
        case 'alarm':
          this.tone(440, 0.18, { type: 'sawtooth', gain: 0.07 * vol });
          this.tone(330, 0.20, { type: 'sawtooth', gain: 0.065 * vol, delay: 0.2 });
          break;
        case 'build':
          this.tone(320, 0.10, { type: 'square', gain: 0.06 * vol, to: 640, pan });
          this.noise(0.10, { gain: 0.05 * vol, filter: 'bandpass', freq: 1400, q: 2, pan });
          break;
        case 'merge':
          this.tone(523, 0.14, { type: 'triangle', gain: 0.09 * vol });
          this.tone(784, 0.16, { type: 'triangle', gain: 0.08 * vol, delay: 0.07 });
          this.tone(1046, 0.22, { type: 'sine', gain: 0.07 * vol, delay: 0.14 });
          break;
        case 'lose':
          this.tone(320, 0.5, { type: 'sawtooth', gain: 0.10 * vol, to: 90 });
          this.noise(0.6, { gain: 0.10 * vol, filter: 'lowpass', freq: 700, sweep: -500 });
          break;
        case 'click':
          this.tone(1200, 0.04, { type: 'square', gain: 0.035 * vol });
          break;
      }
    } catch { /* an audio hiccup must never break the game loop */ }
  }
}

export const sfx = new Sfx();
