// ---------------------------------------------------------------------------
// Castale music: a small procedural score, synthesised with Web Audio like the
// sound effects, so the game still ships without a single audio file.
//
// Design notes:
//  * Two layers. A slow pad + sparse arpeggio for menus, and a driving pulse
//    for the board. The layer is chosen by `setScene()`, and both layers share
//    one scheduler so a track change never leaves a note hanging.
//  * Everything is scheduled ~1s ahead from a lookahead timer that runs off
//    setInterval, not the game loop, so music keeps time while the game is
//    paused, or while a slow frame is being drawn.
//  * Every voice feeds a music bus with its own gain, separate from the SFX
//    master, so "music volume" and "sound effects" are independent.
//  * Nothing is created before a user gesture (browsers require it), and the
//    whole thing is a no-op when Web Audio is missing.
// ---------------------------------------------------------------------------

const MUSIC_KEY = 'castale.music';      // '1' | '0'
const MUSIC_VOL_KEY = 'castale.musicVol'; // 0..100

// A minor is the home key. Frequencies are derived so chords stay in tune.
const A4 = 440;
const hz = n => A4 * Math.pow(2, (n - 69) / 12); // midi note -> hz

// chord progressions, one bar each: [root midi, chord quality]
const PROG = {
  menu: [[57, 'min'], [53, 'maj'], [48, 'maj'], [55, 'maj']],       // Am F C G
  game: [[45, 'min'], [45, 'min'], [41, 'maj'], [43, 'maj']],       // Am Am F G
  boss: [[45, 'min'], [44, 'min'], [41, 'maj'], [40, 'dim']]        // Am G#m F E
};

const QUALITY = {
  min: [0, 3, 7, 10],   // add a minor 7th for a little colour
  maj: [0, 4, 7, 11],
  dim: [0, 3, 6, 9]
};

class Music {
  constructor() {
    this.ctx = null;
    this.bus = null;
    this.enabled = localStorage.getItem(MUSIC_KEY) !== '0';
    const stored = Number(localStorage.getItem(MUSIC_VOL_KEY) ?? 45);
    this.volume = Number.isFinite(stored) ? Math.min(1, Math.max(0, stored / 100)) : 0.45;
    this.scene = 'menu';       // 'menu' | 'game' | 'boss' | 'off'
    this._timer = null;
    this._nextTime = 0;
    this._step = 0;
    this._bar = 0;
    this._bpm = 86;
    this._lookahead = 1.2;     // seconds of notes scheduled in advance
    this._tickMs = 220;
    this._nodes = new Set();   // live voices, so a scene change can fade them
  }

  // --- lifecycle ---------------------------------------------------------

  // call from a gesture handler; safe to call repeatedly
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = this.enabled ? this.volume * 0.5 : 0;
      // a limiter between the score and the speakers keeps stacked pads tame
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -22;
      comp.knee.value = 24;
      comp.ratio.value = 6;
      this.bus.connect(comp).connect(this.ctx.destination);
    } catch {
      this.ctx = null;
      return null;
    }
    if (this.enabled) this.start();
    return this.ctx;
  }

  start() {
    if (!this.ctx || this._timer) return;
    this._nextTime = this.ctx.currentTime + 0.12;
    this._step = 0;
    this._bar = 0;
    this._timer = setInterval(() => this._schedule(), this._tickMs);
    if (this._timer.unref) this._timer.unref();  // never hold a node process open
  }

  stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this._silence();
  }

  setEnabled(on) {
    this.enabled = !!on;
    localStorage.setItem(MUSIC_KEY, this.enabled ? '1' : '0');
    if (this.enabled) {
      this.unlock();
      this.start();
    } else {
      this.stop();
    }
    this._applyVolume();
    return this.enabled;
  }

  toggle() { return this.setEnabled(!this.enabled); }

  setVolume(pct) {
    this.volume = Math.min(1, Math.max(0, pct / 100));
    localStorage.setItem(MUSIC_VOL_KEY, String(Math.round(this.volume * 100)));
    this._applyVolume();
    return this.volume;
  }

  _applyVolume() {
    if (!this.bus || !this.ctx) return;
    const v = this.enabled ? this.volume * 0.5 : 0;
    this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
    this.bus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
  }

  // 'menu' | 'game' | 'boss' | 'off'; changing scene re-tunes tempo/key
  setScene(scene) {
    if (scene === this.scene) return;
    this.scene = scene;
    this._bar = 0;
    this._step = 0;
    if (scene === 'off') { this._silence(); return; }
    this._bpm = scene === 'game' ? 104 : scene === 'boss' ? 132 : 86;
    if (this.ctx) {
      this._silence(0.25);
      this._nextTime = Math.max(this._nextTime, this.ctx.currentTime + 0.05);
    }
  }

  get playing() { return !!this._timer && this.enabled; }

  // --- voices ------------------------------------------------------------

  _track(node) {
    this._nodes.add(node);
    node.onended = () => this._nodes.delete(node);
    return node;
  }

  _silence(fade = 0.12) {
    if (!this.ctx) { this._nodes.clear(); return; }
    const t = this.ctx.currentTime;
    for (const n of this._nodes) {
      try {
        if (n.gain) {
          n.gain.cancelScheduledValues(t);
          n.gain.setTargetAtTime(0.0001, t, fade / 3);
        }
        n.stop(t + fade);
      } catch { /* already stopped */ }
    }
    this._nodes.clear();
  }

  _voice(freq, t, dur, { type = 'sine', peak = 0.12, attack = 0.04, hold = 0.1, detune = 0, pan = 0, filter = 0, bus = null } = {}) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    g.__peak = peak;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.02, dur));
    let tail = g;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      f.Q.value = 0.7;
      tail = g.connect(f);
    }
    if (pan && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      tail.connect(p).connect(bus || this.bus);
    } else {
      tail.connect(bus || this.bus);
    }
    this._track(o);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  // a soft plucked string for arpeggios: triangle + a touch of noise
  _pluck(freq, t, { peak = 0.055, pan = 0 } = {}) {
    this._voice(freq, t, 0.9, { type: 'triangle', peak, attack: 0.008, filter: 2600, pan });
    this._voice(freq * 2.005, t, 0.35, { type: 'sine', peak: peak * 0.35, attack: 0.006, pan });
  }

  // --- scheduling --------------------------------------------------------

  _schedule() {
    if (!this.ctx || !this.enabled || this.scene === 'off') return;
    const beat = 60 / this._bpm;
    while (this._nextTime < this.ctx.currentTime + this._lookahead) {
      const t = this._nextTime;
      if (this.scene === 'menu') this._menuStep(t, beat);
      else this._gameStep(t, beat);
      this._nextTime += beat / 2;   // schedule in eighth notes
      this._step++;
    }
    // a suspended context (tab in the background) skips ahead instead of
    // firing a burst of overdue notes when it resumes
    if (this._nextTime < this.ctx.currentTime) this._nextTime = this.ctx.currentTime;
  }

  _chordFor(scene) {
    const prog = PROG[scene] || PROG.menu;
    return prog[Math.floor(this._bar / 8) % prog.length];
  }

  _menuStep(t, beat) {
    const step = this._step % 8;
    if (step === 0) this._bar++;
    const [root, qual] = this._chordFor('menu');
    const tones = QUALITY[qual].map(i => root + i);

    // pad: only once per bar, long and quiet
    if (step === 0) {
      for (const n of tones.slice(0, 3)) {
        this._voice(hz(n - 12), t, beat * 7.5, { type: 'sine', peak: 0.05, attack: 0.9, filter: 1400 });
        this._voice(hz(n), t, beat * 7, { type: 'triangle', peak: 0.022, attack: 1.1, detune: 6, filter: 2000 });
      }
    }
    // arpeggio: sparse, off-beat, an octave up
    if (step % 2 === 1) {
      const pick = tones[(step + this._bar) % tones.length];
      this._pluck(hz(pick + 12), t, { peak: 0.05, pan: ((step % 4) - 1.5) * 0.25 });
    }
  }

  _gameStep(t, beat) {
    const scene = this.scene === 'boss' ? 'boss' : 'game';
    const step = this._step % 8;
    if (step === 0) this._bar++;
    const [root, qual] = this._chordFor(scene);
    const tones = QUALITY[qual].map(i => root + i);

    // bass pulse on every beat: sine with a fast drop, the "engine" of a wave
    if (step % 2 === 0) {
      const n = root - 12;
      this._voice(hz(n), t, beat * 0.9, { type: 'sine', peak: 0.13, attack: 0.006, filter: 520 });
      this._voice(hz(n) * 2, t, beat * 0.5, { type: 'square', peak: 0.018, attack: 0.004, filter: 900 });
    }
    // pad every two bars, quieter than the menu so the SFX stay readable
    if (step === 0 && this._bar % 2 === 1) {
      for (const n of tones.slice(1, 4)) {
        this._voice(hz(n), t, beat * 6, { type: 'triangle', peak: 0.02, attack: 0.7, detune: -5, filter: 1800 });
      }
    }
    // arpeggio eighth notes on the off-beats
    if (step % 2 === 1) {
      const pick = tones[(step >> 1) % tones.length];
      this._pluck(hz(pick + 24), t, { peak: scene === 'boss' ? 0.055 : 0.04, pan: ((step % 4) - 1.5) * 0.3 });
    }
    // a hi-hat tick keeps momentum without stealing attention from shots
    if (scene === 'boss' && step % 4 === 2) {
      this._voice(hz(root + 48), t, 0.06, { type: 'square', peak: 0.012, attack: 0.003, filter: 6000 });
    }
  }
}

export const music = new Music();
