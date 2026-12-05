// Every sound is made in the browser: no audio files, nothing borrowed.

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.timer = null;
  }

  /** Browsers only allow sound after a tap or click, so call this from one. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.7;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.7;
  }

  tone(freq, dur, { type = 'sine', vol = 0.2, when = 0, slideTo } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise(dur, { from = 800, to = 800, q = 1, vol = 0.2, when = 0, type = 'bandpass' } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const n = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.05, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  }

  beep(last = false) { this.tone(last ? 990 : 660, 0.16, { type: 'triangle', vol: 0.22 }); }
  shutter() {
    this.noise(0.05, { from: 4000, to: 1800, vol: 0.5, type: 'highpass' });
    this.noise(0.09, { from: 2200, to: 600, vol: 0.35, when: 0.07 });
    this.tone(1800, 0.5, { vol: 0.05, slideTo: 5200, when: 0.1 }); // flash recharging
  }
  curtain() { this.noise(0.9, { from: 500, to: 2600, q: 0.7, vol: 0.16 }); }
  step() { this.tone(70, 0.18, { vol: 0.25, slideTo: 40 }); }
  printer(dur = 1.8) {
    this.tone(88, dur, { type: 'sawtooth', vol: 0.05 });
    this.noise(dur, { from: 1500, to: 1300, q: 3, vol: 0.06 });
  }
  ding() {
    this.tone(1318, 0.9, { vol: 0.16 });
    this.tone(1976, 1.1, { vol: 0.1, when: 0.09 });
  }

  /** A short original loop for the photo session. */
  music(on) {
    clearInterval(this.timer);
    this.timer = null;
    if (!on || !this.ctx) return;
    const chords = [[261.6, 329.6, 392.0, 493.9], [220.0, 261.6, 329.6, 392.0], [174.6, 220.0, 261.6, 329.6], [196.0, 246.9, 293.7, 329.6]];
    const order = [0, 1, 2, 3, 2, 1, 3, 2];
    const stepLen = 60 / 104 / 2;
    let step = 0;
    let next = this.ctx.currentTime + 0.05;
    this.timer = setInterval(() => {
      while (next < this.ctx.currentTime + 0.25) {
        const chord = chords[Math.floor(step / 8) % chords.length];
        const when = next - this.ctx.currentTime;
        this.tone(chord[order[step % 8]] * 2, stepLen * 1.6, { type: 'triangle', vol: 0.05, when });
        if (step % 8 === 0) this.tone(chord[0] / 2, stepLen * 7, { vol: 0.09, when });
        if (step % 4 === 2) this.noise(0.03, { from: 6000, to: 5000, vol: 0.03, when, type: 'highpass' });
        next += stepLen;
        step++;
      }
    }, 80);
  }
}
