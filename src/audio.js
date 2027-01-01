// Small procedural sound engine. No audio files needed.
const MASTER_GAIN = 0.48;
const MUTE_KEY = 'dg-muted';

function readMuteSetting() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuteSetting(muted) {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Storage can be blocked in private windows. Sound still works.
  }
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = readMuteSetting();
    this.ambientStarted = false;
  }

  ensure() {
    if (this.ctx) {
      // Mobile browsers suspend audio when the tab loses focus or after a call.
      // Resume it on the next user gesture.
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_GAIN;
      this.master.connect(this.ctx.destination);
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  // Call from a user gesture (tap, click, key press) so phones unlock sound.
  unlock() {
    if (!this.ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted, persist = true) {
    this.muted = Boolean(muted);
    if (persist) writeMuteSetting(this.muted);
    if (this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.03);
    }
  }

  noise(duration = 0.2, gain = 0.4, filterType = 'lowpass', freq = 1800, q = 0.8) {
    if (!this.ensure() || this.muted) return;
    const ctx = this.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const pm = this._pitchMul || 1;
    const gm = this._gainMul || 1;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq * pm;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain * gm, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start();
  }

  tone({ freq = 440, endFreq = freq, duration = 0.15, type = 'sine', gain = 0.15, delay = 0, attack = 0.005 }) {
    if (!this.ensure() || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const pm = this._pitchMul || 1;
    const gm = this._gainMul || 1;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * pm, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq * pm), t0 + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain * gm, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  play(name, opts = {}) {
    if (!this.ensure()) return;
    if (this.muted) return;
    const side = opts.side === 'w' || opts.side === 'b' ? opts.side : null;
    // Ivory weapons and boots sound sharper; Crimson sounds deeper and heavier.
    this._pitchMul = side === 'b' ? 0.88 : side === 'w' ? 1.07 : 1;
    this._gainMul = side === 'b' ? 1.08 : side === 'w' ? 0.96 : 1;
    switch (name) {
      case 'select':
        this.tone({ freq: 520, endFreq: 700, duration: 0.07, type: 'triangle', gain: 0.12 });
        this.noise(0.05, 0.08, 'highpass', 2400);
        break;
      case 'deselect':
        this.tone({ freq: 420, endFreq: 300, duration: 0.07, type: 'triangle', gain: 0.08 });
        break;
      case 'move':
        this.tone({ freq: 150, endFreq: 70, duration: 0.16, type: 'sine', gain: 0.22 });
        this.noise(0.09, 0.12, 'lowpass', 700);
        break;
      case 'hit':
        this.tone({ freq: 95, endFreq: 40, duration: 0.28, type: 'sine', gain: 0.4 });
        this.noise(0.22, 0.28, 'lowpass', 600);
        this.tone({ freq: 1650, endFreq: 900, duration: 0.1, type: 'square', gain: 0.04 });
        break;
      case 'shot':
        this.noise(0.34, 0.74, 'lowpass', 2800);
        this.noise(0.1, 0.42, 'highpass', 1800);
        this.tone({ freq: 135, endFreq: 36, duration: 0.32, type: 'sine', gain: 0.66 });
        this.tone({ freq: 240, endFreq: 60, duration: 0.16, type: 'sawtooth', gain: 0.17 });
        break;
      case 'shot_pistol':
        this.noise(0.16, 0.66, 'lowpass', 3200);
        this.noise(0.06, 0.36, 'highpass', 2200);
        this.tone({ freq: 190, endFreq: 55, duration: 0.14, type: 'sine', gain: 0.48 });
        this.tone({ freq: 320, endFreq: 90, duration: 0.07, type: 'square', gain: 0.1 });
        break;
      case 'shot_bazooka':
        this.noise(0.55, 0.78, 'lowpass', 1200);
        this.noise(0.22, 0.44, 'bandpass', 520, 1.1);
        this.tone({ freq: 95, endFreq: 30, duration: 0.5, type: 'sawtooth', gain: 0.42 });
        this.tone({ freq: 60, endFreq: 24, duration: 0.6, type: 'sine', gain: 0.56, delay: 0.04 });
        break;
      case 'shot_rifle':
        this.noise(0.22, 0.74, 'lowpass', 2900);
        this.noise(0.07, 0.44, 'highpass', 1900);
        this.tone({ freq: 150, endFreq: 42, duration: 0.2, type: 'sine', gain: 0.5 });
        this.tone({ freq: 260, endFreq: 70, duration: 0.1, type: 'sawtooth', gain: 0.13 });
        break;
      case 'shot_smg':
        this.noise(0.09, 0.56, 'lowpass', 2500);
        this.noise(0.04, 0.28, 'highpass', 2100);
        this.tone({ freq: 210, endFreq: 80, duration: 0.07, type: 'square', gain: 0.16 });
        break;
      case 'shot_sniper':
        this.noise(0.42, 0.8, 'lowpass', 4200);
        this.noise(0.14, 0.48, 'highpass', 2400);
        this.tone({ freq: 120, endFreq: 28, duration: 0.45, type: 'sine', gain: 0.7 });
        this.noise(0.3, 0.18, 'lowpass', 900, 0.7);
        break;
      case 'shot_shotgun':
        this.noise(0.44, 0.8, 'lowpass', 1700);
        this.noise(0.13, 0.44, 'highpass', 1100);
        this.tone({ freq: 100, endFreq: 28, duration: 0.42, type: 'sine', gain: 0.66 });
        this.tone({ freq: 170, endFreq: 48, duration: 0.2, type: 'sawtooth', gain: 0.16 });
        break;
      case 'explosion':
        this.noise(0.85, 0.82, 'lowpass', 480);
        this.noise(0.3, 0.4, 'bandpass', 900, 0.8);
        this.tone({ freq: 62, endFreq: 20, duration: 0.75, type: 'sine', gain: 0.7 });
        break;
      case 'dry':
        this.noise(0.06, 0.2, 'highpass', 2600);
        this.tone({ freq: 900, endFreq: 500, duration: 0.05, type: 'square', gain: 0.06 });
        break;
      case 'plane':
        this.noise(0.45, 0.25, 'bandpass', 900, 1.2);
        this.tone({ freq: 180, endFreq: 70, duration: 0.4, type: 'sine', gain: 0.16 });
        break;
      case 'check':
        this.tone({ freq: 880, endFreq: 880, duration: 0.16, type: 'square', gain: 0.07 });
        this.tone({ freq: 660, endFreq: 660, duration: 0.22, type: 'square', gain: 0.07, delay: 0.15 });
        break;
      case 'win':
        [392, 523, 659, 784].forEach((f, i) =>
          this.tone({ freq: f, endFreq: f, duration: 0.55, type: 'triangle', gain: 0.12, delay: i * 0.11 }),
        );
        break;
      case 'lose':
        [330, 277, 220, 165].forEach((f, i) =>
          this.tone({ freq: f, endFreq: f, duration: 0.6, type: 'sawtooth', gain: 0.055, delay: i * 0.13 }),
        );
        break;
      case 'draw':
        [330, 330].forEach((f, i) =>
          this.tone({ freq: f, endFreq: f, duration: 0.5, type: 'triangle', gain: 0.1, delay: i * 0.2 }),
        );
        break;
      case 'step': {
        const runBoost = opts.run ? 1.3 : 1;
        if (side === 'b') {
          // Crimson: heavy combat boots.
          this.tone({ freq: 92, endFreq: 46, duration: 0.1, type: 'sine', gain: 0.15 * runBoost });
          this.noise(0.09, 0.14 * runBoost, 'lowpass', 500);
          this.noise(0.03, 0.05, 'highpass', 1100);
        } else {
          // Ivory: lighter boots with a crisper step.
          this.tone({ freq: 168, endFreq: 88, duration: 0.065, type: 'triangle', gain: 0.08 * runBoost });
          this.noise(0.045, 0.1 * runBoost, 'bandpass', 1500, 0.9);
          this.noise(0.05, 0.065 * runBoost, 'lowpass', 700);
        }
        break;
      }
      case 'impact':
        this.noise(0.18, 0.34, 'lowpass', 620);
        this.noise(0.08, 0.22, 'bandpass', side === 'b' ? 1200 : 2100, 1.4);
        this.tone({ freq: 100, endFreq: 40, duration: 0.2, type: 'sine', gain: 0.45 });
        if (side === 'b') this.tone({ freq: 230, endFreq: 95, duration: 0.16, type: 'square', gain: 0.05 });
        break;
      case 'casing':
        this.tone({ freq: 2900, endFreq: 2100, duration: 0.055, type: 'triangle', gain: 0.032 });
        this.tone({ freq: 2050, endFreq: 1550, duration: 0.05, type: 'triangle', gain: 0.026, delay: 0.07 });
        break;
      case 'victory':
        if (side === 'b') {
          // Crimson victory march: low brass and a slow drum.
          [110, 110, 164.8, 146.8, 130.8, 196, 164.8, 110].forEach((f, i) => {
            this.tone({ freq: f, endFreq: f, duration: 0.42, type: 'sawtooth', gain: 0.075, delay: i * 0.17 });
            this.tone({ freq: f * 2, endFreq: f * 2, duration: 0.36, type: 'triangle', gain: 0.045, delay: i * 0.17 });
            if (i % 2 === 0) this.noise(0.12, 0.2, 'lowpass', 210);
          });
          this.tone({ freq: 55, endFreq: 55, duration: 1.5, type: 'sine', gain: 0.22 });
        } else {
          // Ivory victory fanfare: bright brass with snare rolls.
          [392, 523.3, 659.3, 784, 1046.5, 784, 1046.5, 1318.5].forEach((f, i) => {
            this.tone({ freq: f, endFreq: f, duration: 0.36, type: 'triangle', gain: 0.12, delay: i * 0.14 });
            this.tone({ freq: f / 2, endFreq: f / 2, duration: 0.32, type: 'square', gain: 0.026, delay: i * 0.14 });
            if (i % 2 === 1) this.noise(0.09, 0.15, 'highpass', 2600);
          });
          [523.3, 659.3, 784, 1046.5].forEach((f) => {
            this.tone({ freq: f, endFreq: f, duration: 1.1, type: 'triangle', gain: 0.08, delay: 1.12 });
          });
        }
        break;
      default:
        break;
    }
    this._pitchMul = 1;
    this._gainMul = 1;
  }

  // Low battlefield drone for atmosphere. Starts only after a user gesture.
  startAmbient() {
    if (this.ambientStarted || !this.ensure()) return;
    this.ambientStarted = true;
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 240;
    filter.Q.value = 0.6;
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 55;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = 82.4;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.018;
    lfo.connect(lfoGain);
    lfoGain.connect(g.gain);
    o1.connect(filter);
    o2.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    o1.start();
    o2.start();
    lfo.start();
  }
}

export const sound = new SoundEngine();
