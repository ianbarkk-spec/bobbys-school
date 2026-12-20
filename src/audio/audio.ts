// All sound is synthesized with Web Audio. Nothing is downloaded.
// iOS only lets audio start from a tap, so unlock() is called from the first touch.

export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode; private noiseBuf!: AudioBuffer;
  private drone!: GainNode; private buzz!: GainNode; private heart = 0; private heartT = 0;
  private growl!: GainNode; private growlPan!: PannerNode;
  private volume = 0.8; private ambientT = 6;
  started = false;

  private silent: HTMLAudioElement | null = null;

  /**
   * Call from every tap. iPhone and iPad only start sound from a real touch, they suspend it again when the app
   * goes to the background, and their mute switch silences web audio unless a media element is playing.
   */
  unlock() {
    this.beatMute();
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
      return;
    }
    const AC: typeof AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    void ctx.resume().catch(() => {});
    // a one-sample buffer played inside the touch is what actually unlocks older iOS versions
    try { const src = ctx.createBufferSource(); src.buffer = ctx.createBuffer(1, 1, 22050); src.connect(ctx.destination); src.start(0); } catch { /* ignore */ }
    ctx.onstatechange = () => { if (ctx.state !== 'running' && !document.hidden) void ctx.resume().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { void ctx.resume().catch(() => {}); this.beatMute(); } });
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor(); this.master.connect(comp); comp.connect(ctx.destination);
    // two seconds of noise, reused by every noisy sound
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // ambient drone: two detuned low tones and a breath of filtered noise, slowly swelling
    this.drone = ctx.createGain(); this.drone.gain.value = 0; this.drone.connect(this.master);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220; lp.connect(this.drone);
    for (const f of [41.2, 43.1, 61.9]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = 0.16; o.connect(g); g.connect(lp); o.start(); }
    const wind = ctx.createBufferSource(); wind.buffer = this.noiseBuf; wind.loop = true;
    const wf = ctx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 320; wf.Q.value = 0.6;
    const wg = ctx.createGain(); wg.gain.value = 0.05; wind.connect(wf); wf.connect(wg); wg.connect(this.drone); wind.start();
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 120; lfo.connect(lg); lg.connect(wf.frequency); lfo.start();

    // light buzz (mains hum with harmonics)
    this.buzz = ctx.createGain(); this.buzz.gain.value = 0; this.buzz.connect(this.master);
    for (const [f, a] of [[120, 0.05], [240, 0.03], [360, 0.02], [3100, 0.004]] as const) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = a; o.connect(g); g.connect(this.buzz); o.start(); }

    // Bobby's breathing growl, placed where he is
    this.growlPan = this.panner(); this.growl = ctx.createGain(); this.growl.gain.value = 0;
    const go = ctx.createOscillator(); go.type = 'sawtooth'; go.frequency.value = 52;
    const gl = ctx.createOscillator(); gl.frequency.value = 7; const glg = ctx.createGain(); glg.gain.value = 9; gl.connect(glg); glg.connect(go.frequency); gl.start();
    const gf = ctx.createBiquadFilter(); gf.type = 'lowpass'; gf.frequency.value = 300;
    go.connect(gf); gf.connect(this.growl); this.growl.connect(this.growlPan); this.growlPan.connect(this.master); go.start();
    this.started = true;
    this.setAmbient(this.ambientOn);        // the menu has a low drone too, so you can tell at once that sound works
  }

  /** Make iOS treat the game as media playback, so the mute switch does not silence it. */
  private beatMute() {
    try { const as = (navigator as any).audioSession; if (as && as.type !== 'playback') as.type = 'playback'; } catch { /* not supported */ }
    if (!this.silent) {
      // half a second of silence as a WAV, looped
      const rate = 8000, n = rate / 2, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
      const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
      for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
      const a = (this.silent = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))));
      a.loop = true; a.preload = 'auto'; a.setAttribute('playsinline', ''); a.setAttribute('x-webkit-airplay', 'deny');
    }
    if (this.silent.paused) void this.silent.play().catch(() => {});
  }
  /** Is sound actually running? Used by the sound test in Settings. */
  get running() { return !!this.ctx && this.ctx.state === 'running'; }
  /** A loud, unmistakable test sound. */
  test() { this.unlock(); if (!this.ctx) return; [330, 440, 554, 659].forEach((f, i) => this.tone(0.35, f, f, 0.3, 'triangle', this.master, i * 0.16)); this.roar(); }

  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  private ambientOn = false;
  setAmbient(on: boolean) { this.ambientOn = on; if (this.ctx) this.drone.gain.setTargetAtTime(on ? 0.55 : 0.3, this.ctx.currentTime, 0.8); }

  private panner(): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 2.5; p.maxDistance = 60; p.rolloffFactor = 1.6;
    return p;
  }
  private place(p: PannerNode, x: number, y: number, z: number) {
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
  }
  /** Where the sound should go: straight to the mix, or through a 3D position. */
  private out(pos?: { x: number; y: number; z: number }): AudioNode {
    if (!pos) return this.master;
    const p = this.panner(); this.place(p, pos.x, pos.y, pos.z); p.connect(this.master); return p;
  }

  setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else { l.setPosition(x, y, z); l.setOrientation(fx, fy, fz, 0, 1, 0); }
  }

  private noise(dur: number, freq: number, q: number, gain: number, type: BiquadFilterType, dest: AudioNode, when = 0, sweepTo?: number) {
    const ctx = this.ctx!, t = ctx.currentTime + when;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  private tone(dur: number, f0: number, f1: number, gain: number, type: OscillatorType, dest: AudioNode, when = 0, attack = 0.01) {
    const ctx = this.ctx!, t = ctx.currentTime + when;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------------------------------------------------------------- one-shots
  footstep(sprint: boolean, crouch: boolean) {
    if (!this.ctx || crouch) return;
    this.noise(0.09, 500 + Math.random() * 300, 1, sprint ? 0.16 : 0.07, 'lowpass', this.master);
    this.tone(0.07, 90, 50, sprint ? 0.12 : 0.05, 'sine', this.master);
  }
  bobbyStep(pos: { x: number; y: number; z: number }, run: boolean) {
    if (!this.ctx) return;
    const d = this.out(pos);
    this.tone(0.3, 62, 24, run ? 1.5 : 1.1, 'sine', d);
    this.noise(0.16, 240, 0.8, run ? 0.8 : 0.5, 'lowpass', d);
    this.noise(0.05, 2600, 3, 0.18, 'bandpass', d, 0.03);     // claws on the floor
  }
  heartbeat() {
    if (!this.ctx) return;
    this.tone(0.11, 62, 38, 0.5, 'sine', this.master); this.tone(0.1, 55, 34, 0.35, 'sine', this.master, 0.16);
  }
  door(pos: { x: number; y: number; z: number }, open: boolean) {
    if (!this.ctx) return;
    const d = this.out(pos);
    // a rising, wavering creak, then the latch
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(open ? 180 : 420, t); o.frequency.linearRampToValueAtTime(open ? 520 : 150, t + 0.55);
    const w = ctx.createOscillator(); w.frequency.value = 23; const wg = ctx.createGain(); wg.gain.value = 60; w.connect(wg); wg.connect(o.frequency);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 6;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(f); f.connect(g); g.connect(d); o.start(t); w.start(t); o.stop(t + 0.65); w.stop(t + 0.65);
    this.noise(0.06, 1400, 2, 0.3, 'bandpass', d, open ? 0.02 : 0.55);
  }
  sting() {
    if (!this.ctx) return;
    for (const f of [311, 329, 466, 493, 740]) this.tone(1.6, f, f * 0.94, 0.11, 'sawtooth', this.master, 0, 0.02);
    this.noise(0.5, 3000, 0.7, 0.25, 'highpass', this.master);
    this.tone(1.2, 60, 28, 0.6, 'sine', this.master);
  }
  roar(pos?: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos);
    this.tone(1.3, 130, 55, 0.6, 'sawtooth', d, 0, 0.08); this.tone(1.3, 97, 41, 0.5, 'square', d, 0, 0.08);
    this.noise(1.1, 700, 0.8, 0.5, 'bandpass', d, 0, 250);
  }
  sniff(pos: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos);
    for (let i = 0; i < 3; i++) this.noise(0.16, 900, 1.5, 0.35, 'bandpass', d, i * 0.28, 1600);
    this.tone(0.9, 70, 48, 0.4, 'sawtooth', d, 0.9, 0.1);
  }
  swing(pos?: { x: number; y: number; z: number }) { if (this.ctx) this.noise(0.3, 400, 1.2, 0.5, 'bandpass', this.out(pos), 0.3, 2400); }
  throwBall(pos?: { x: number; y: number; z: number }) { if (this.ctx) this.noise(0.25, 1800, 1, 0.35, 'bandpass', this.out(pos), 0.35, 500); }
  bounce(pos: { x: number; y: number; z: number }) { if (this.ctx) { const d = this.out(pos); this.tone(0.18, 190, 80, 0.7, 'sine', d); this.noise(0.05, 900, 1, 0.3, 'lowpass', d); } }
  hit() {
    if (!this.ctx) return;
    this.tone(0.5, 110, 30, 1.0, 'sine', this.master); this.noise(0.25, 800, 0.7, 0.8, 'lowpass', this.master);
    this.tone(1.4, 2300, 2200, 0.06, 'sine', this.master, 0.05);   // ringing ears
  }
  pickup() { if (this.ctx) [660, 880, 1320].forEach((f, i) => this.tone(0.35, f, f, 0.16, 'triangle', this.master, i * 0.09)); }
  power() {
    if (!this.ctx) return;
    this.tone(0.6, 40, 120, 0.7, 'sawtooth', this.master, 0, 0.3); this.noise(0.3, 2500, 1, 0.3, 'highpass', this.master, 0.5);
    for (let i = 0; i < 5; i++) this.noise(0.03, 4000, 1, 0.25, 'highpass', this.master, 0.6 + i * 0.07 + Math.random() * 0.03);
  }
  beep(high: boolean) { if (this.ctx) this.tone(0.12, high ? 880 : 440, high ? 880 : 440, 0.12, 'square', this.master); }
  hide() { if (this.ctx) { this.noise(0.18, 300, 1, 0.3, 'lowpass', this.master); this.tone(0.1, 140, 90, 0.25, 'triangle', this.master, 0.12); } }
  gasp() { if (this.ctx) { this.noise(0.5, 1200, 1.2, 0.5, 'bandpass', this.master, 0, 2600); this.noise(0.4, 2400, 1.2, 0.3, 'bandpass', this.master, 0.55, 900); } }
  deny() { if (this.ctx) { this.tone(0.14, 160, 120, 0.3, 'square', this.master); this.tone(0.2, 120, 90, 0.3, 'square', this.master, 0.16); } }
  win() { if (this.ctx) [392, 523, 659, 784, 1047].forEach((f, i) => this.tone(0.7, f, f, 0.18, 'triangle', this.master, i * 0.14)); }
  lose() { if (this.ctx) { [220, 196, 165, 110].forEach((f, i) => this.tone(1.0, f, f * 0.97, 0.22, 'sawtooth', this.master, i * 0.3)); } }
  fizz() { if (this.ctx) { this.noise(0.08, 2500, 2, 0.4, 'bandpass', this.master); this.noise(0.9, 6000, 0.8, 0.18, 'highpass', this.master, 0.08); } }
  flashPop() { if (this.ctx) { this.noise(0.05, 5000, 1, 0.6, 'highpass', this.master); this.tone(0.9, 1800, 7000, 0.07, 'sine', this.master, 0.04, 0.3); } }
  heal() { if (this.ctx) [523, 659, 784].forEach((f, i) => this.tone(0.4, f, f, 0.14, 'sine', this.master, i * 0.12)); }
  paper() { if (this.ctx) { this.noise(0.12, 3000, 1.5, 0.25, 'bandpass', this.master); this.noise(0.1, 2200, 1.5, 0.2, 'bandpass', this.master, 0.14); } }
  /** The alarm clock: two bells hammering. */
  ring(pos: { x: number; y: number; z: number }, secs: number) {
    if (!this.ctx) return;
    const d = this.out(pos), n = Math.floor(secs * 14);
    for (let i = 0; i < n; i++) this.tone(0.06, i % 2 ? 2350 : 2800, i % 2 ? 2350 : 2800, 0.22, 'square', d, i / 14);
  }
  crunch(pos: { x: number; y: number; z: number }) { if (this.ctx) { const d = this.out(pos); this.noise(0.25, 1800, 1, 0.9, 'bandpass', d, 0, 300); this.tone(0.2, 120, 40, 0.8, 'sine', d); } }
  /** Wood and metal giving way. */
  smash(pos: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos);
    this.tone(0.4, 90, 28, 1.4, 'sine', d); this.noise(0.5, 900, 0.6, 1.2, 'lowpass', d);
    for (let i = 0; i < 6; i++) this.noise(0.07, 1500 + Math.random() * 2500, 3, 0.5, 'bandpass', d, 0.05 + i * 0.06 + Math.random() * 0.04);
  }
  /** The jump scare: a shriek on top of the roar. */
  scare() {
    if (!this.ctx) return;
    this.roar();
    for (const f of [820, 1130, 1490]) this.tone(0.7, f, f * 1.5, 0.22, 'sawtooth', this.master, 0, 0.02);
    this.noise(0.7, 2500, 0.6, 0.7, 'highpass', this.master);
  }
  /** Bobby hums a slow, slightly wrong nursery tune while he wanders. One note per call. */
  hum(pos: { x: number; y: number; z: number }, step: number) {
    if (!this.ctx) return;
    const tune = [392, 330, 392, 330, 349, 294, 330, 0, 392, 330, 392, 440, 370, 311, 262, 0];
    const f = tune[step % tune.length]; if (!f) return;
    const d = this.out(pos);
    this.tone(0.55, f / 2, f / 2 * 0.985, 0.5, 'triangle', d, 0, 0.08); this.tone(0.55, f / 2 * 1.012, f / 2, 0.2, 'sine', d, 0, 0.08);
  }
  /** His bat dragging along the floor while he searches. */
  scrape(pos: { x: number; y: number; z: number }) { if (this.ctx) this.noise(0.5, 1700, 5, 0.3, 'bandpass', this.out(pos), 0, 1200); }
  /** The noise he makes when he sees you. */
  screech(pos?: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos), ctx = this.ctx, t = ctx.currentTime;
    for (const [f0, f1, g] of [[520, 1900, 0.3], [777, 2650, 0.22], [1210, 3300, 0.14]] as const) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 0.25); o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + 1.3);
      const w = ctx.createOscillator(); w.frequency.value = 37; const wg = ctx.createGain(); wg.gain.value = f0 * 0.25; w.connect(wg); wg.connect(o.frequency);
      const gn = ctx.createGain(); gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(g, t + 0.04); gn.gain.setValueAtTime(g, t + 0.9); gn.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(gn); gn.connect(d); o.start(t); w.start(t); o.stop(t + 1.5); w.stop(t + 1.5);
    }
    this.noise(1.3, 3200, 0.7, 0.5, 'bandpass', d, 0, 1400);
    this.tone(1.4, 55, 30, 0.7, 'sawtooth', d, 0, 0.05);
  }
  /** A dry clicking in his throat, slowing down. You hear it when he is close and looking. */
  croak(pos: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos);
    let t = 0;
    for (let i = 0; i < 16; i++) { this.noise(0.022, 700 + i * 25, 9, 0.9, 'bandpass', d, t); this.tone(0.03, 150, 95, 0.35, 'square', d, t); t += 0.035 + i * 0.008; }
  }
  /** Something laughing, somewhere else in the building. */
  giggle() {
    if (!this.ctx) return;
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    const dest: AudioNode = pan ?? this.master;
    if (pan) { pan.pan.value = Math.random() < 0.5 ? -0.9 : 0.9; pan.connect(this.master); }
    for (let i = 0; i < 6; i++) { const f = 560 - i * 38; this.tone(0.11, f, f * 0.82, 0.09, 'triangle', dest, i * 0.15 + Math.random() * 0.02); this.tone(0.11, f * 0.503, f * 0.41, 0.07, 'sawtooth', dest, i * 0.15); }
  }
  /** A fist on a locker door. */
  bang(pos: { x: number; y: number; z: number }) {
    if (!this.ctx) return;
    const d = this.out(pos);
    for (let i = 0; i < 3; i++) { this.tone(0.2, 95, 38, 1.2, 'sine', d, i * 0.24); this.noise(0.12, 2300, 4, 0.8, 'bandpass', d, i * 0.24); this.noise(0.1, 300, 1, 0.9, 'lowpass', d, i * 0.24); }
  }
  /** Breath right against your ear. */
  whisper() {
    if (!this.ctx) return;
    for (let i = 0; i < 5; i++) this.noise(0.16 + Math.random() * 0.1, 2600 + Math.random() * 1800, 2.5, 0.13, 'bandpass', this.master, i * 0.2 + Math.random() * 0.05);
  }
  click() { if (this.ctx) this.tone(0.05, 700, 500, 0.08, 'triangle', this.master); }

  /** Called every frame with how the world sounds right now. */
  update(dt: number, o: { bobbyDist: number; bobby?: { x: number; y: number; z: number }; lit: boolean; chase: boolean; playing: boolean }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.buzz.gain.setTargetAtTime(o.playing && o.lit ? 0.5 : 0, t, 0.3);
    // heartbeat speeds up and gets louder as he closes in
    const near = o.playing ? Math.max(0, 1 - o.bobbyDist / 20) : 0;
    this.heart = near;
    if (near > 0.05) {
      this.heartT -= dt;
      if (this.heartT <= 0) { this.heartbeat(); this.heartT = 1.15 - near * 0.7 - (o.chase ? 0.12 : 0); }
    }
    if (o.bobby) this.place(this.growlPan, o.bobby.x, o.bobby.y + 2, o.bobby.z);
    this.growl.gain.setTargetAtTime(o.playing && o.bobby ? (o.chase ? 0.9 : 0.45) : 0, t, 0.3);
    // now and then, something creaks or knocks far away
    if (o.playing) {
      this.ambientT -= dt;
      if (this.ambientT <= 0) {
        this.ambientT = 7 + Math.random() * 14;
        const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
        const dest: AudioNode = pan ?? this.master;
        if (pan) { pan.pan.value = Math.random() * 2 - 1; pan.connect(this.master); }
        const k = Math.random();
        if (k < 0.4) { this.tone(0.9, 300 + Math.random() * 200, 180, 0.04, 'sawtooth', dest, 0, 0.3); }
        else if (k < 0.75) for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) this.tone(0.12, 95, 60, 0.12, 'sine', dest, i * 0.34);
        else this.noise(1.6, 500, 3, 0.05, 'bandpass', dest, 0, 200);
      }
    }
  }
}
