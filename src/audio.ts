// Procedural Web Audio API soundscape + Com's recorded Smiley voice lines (ElevenLabs + Smiley FX).
export const VOICE_LINES = {
  "open-your-eyes": "./audio/smiley-open-your-eyes.mp3", // "Open... open your eyes."
  "where-are-you": "./audio/smiley-where-are-you.mp3", // "Where are you?"
  "i-see-you": "./audio/smiley-i-see-you.mp3", // "I see you."
  "little-brother": "./audio/smiley-little-brother.mp3", // "I'm your little brother."
  "almost-got-you": "./audio/smiley-almost-got-you.mp3", // "I almost got you."
  "chase-chuckle": "./audio/smiley-chase-chuckle.mp3", // quiet suppressed chuckle while chasing
} as const;
export type VoiceLine = keyof typeof VOICE_LINES;
const VOICE_KEYS = Object.keys(VOICE_LINES) as VoiceLine[];

export interface VoicePlayInfo {
  line: VoiceLine;
  take: number; // index of the line (1..6), kept for debug logs
  reason: string;
  pan: number;
  gain: number;
  engine: "buffer" | "element" | "none";
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneOsc: OscillatorNode | null = null;
  private droneGain: GainNode | null = null;
  private droneOsc2: OscillatorNode | null = null;
  private muted = false;
  private heartbeatTimer = 0;
  private breathTimer = 2.5;
  private ambientTimer = 5;
  private noiseBuf: AudioBuffer | null = null;

  // Voice
  private voiceBuffers = new Map<VoiceLine, AudioBuffer>();
  private voiceElements = new Map<VoiceLine, HTMLAudioElement>();
  private voiceLoading = false;
  private voiceLoaded = false;
  private voiceBusyUntil = 0; // ctx time: a full spoken line is playing until then
  private voiceCooldownUntil = 0; // ctx time
  private chuckleBusyUntil = 0; // ctx time
  private currentVoice: { stop: () => void; chuckle: boolean } | null = null;
  public voiceLog: VoicePlayInfo[] = [];
  public onVoiceStart: ((info: VoicePlayInfo) => void) | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.45;
      this.master.connect(this.ctx.destination);

      // Subtle low dread drone (two detuned voices for a slow beating pulse)
      this.droneOsc = this.ctx.createOscillator();
      this.droneGain = this.ctx.createGain();
      this.droneOsc.type = "sawtooth";
      this.droneOsc.frequency.value = 44;
      this.droneOsc2 = this.ctx.createOscillator();
      this.droneOsc2.type = "sine";
      this.droneOsc2.frequency.value = 44.7;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 120;

      this.droneGain.gain.value = 0.06;
      this.droneOsc.connect(filter);
      this.droneOsc2.connect(filter);
      filter.connect(this.droneGain);
      this.droneGain.connect(this.master);
      this.droneOsc.start();
      this.droneOsc2.start();

      // Shared noise buffer
      const len = Math.floor(this.ctx.sampleRate * 1.5);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx && this.ctx.state !== "running") {
      this.ctx.resume().catch(() => {});
    }
    // iOS: playing a (silent) media element inside the gesture unlocks HTMLAudio fallback too.
    for (const el of this.voiceElements.values()) {
      if (el && !el.dataset.primed) {
        el.dataset.primed = "1";
        const v = el.volume;
        el.volume = 0;
        el.play().then(() => {
          el.pause();
          el.currentTime = 0;
          el.volume = v;
        }).catch(() => {
          el.volume = v;
        });
      }
    }
    this.loadVoices();
  }

  private loadVoices(): void {
    if (this.voiceLoading || this.voiceLoaded) return;
    this.voiceLoading = true;
    // Prepare HTMLAudio fallbacks up front (also used for priming on iOS).
    for (const key of VOICE_KEYS) {
      try {
        const el = new Audio(VOICE_LINES[key]);
        el.preload = "auto";
        this.voiceElements.set(key, el);
      } catch {
        /* ignore */
      }
    }
    const ctx = this.ctx;
    if (!ctx) return;
    Promise.all(
      VOICE_KEYS.map(async (key) => {
        try {
          const res = await fetch(VOICE_LINES[key]);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const data = await res.arrayBuffer();
          const buf = await new Promise<AudioBuffer>((resolve, reject) => {
            // callback form for older Safari
            const p = ctx.decodeAudioData(data, resolve, reject);
            if (p && typeof (p as Promise<AudioBuffer>).then === "function") (p as Promise<AudioBuffer>).then(resolve, reject);
          });
          this.voiceBuffers.set(key, buf);
        } catch {
          /* missing clip: line simply stays silent */
        }
      })
    ).then(() => {
      this.voiceLoaded = true;
      this.voiceLoading = false;
    });
  }

  public voicesReady(): boolean {
    return this.voiceBuffers.size > 0 || this.voiceElements.size > 0;
  }

  public voiceLoadedCount(): number {
    return this.voiceBuffers.size;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    }
    if (this.muted) this.stopVoice();
    return this.muted;
  }

  public stopVoice(): void {
    if (this.currentVoice) {
      try {
        this.currentVoice.stop();
      } catch {
        /* ignore */
      }
      this.currentVoice = null;
    }
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  /** True while one of Smiley's full spoken lines is audible. */
  public isVoicePlaying(): boolean {
    return this.now() < this.voiceBusyUntil;
  }

  private startClip(
    key: VoiceLine,
    gain: number,
    pan: number,
    chuckle: boolean
  ): { duration: number; engine: VoicePlayInfo["engine"] } {
    let duration = chuckle ? 1.7 : 3.5;
    let engine: VoicePlayInfo["engine"] = "none";
    this.stopVoice();
    const buf = this.voiceBuffers.get(key);
    if (this.ctx && this.master && buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = this.muted ? 0 : gain;
      let tail: AudioNode = g;
      src.connect(g);
      if (typeof this.ctx.createStereoPanner === "function") {
        const p = this.ctx.createStereoPanner();
        p.pan.value = pan;
        g.connect(p);
        tail = p;
      }
      tail.connect(this.master);
      src.start();
      duration = buf.duration;
      engine = "buffer";
      const handle = { stop: () => src.stop(), chuckle };
      this.currentVoice = handle;
      src.onended = () => {
        if (this.currentVoice === handle) this.currentVoice = null;
      };
    } else {
      const el = this.voiceElements.get(key);
      if (el) {
        try {
          el.pause();
          el.currentTime = 0;
        } catch {
          /* ignore */
        }
        el.volume = this.muted ? 0 : Math.min(1, gain);
        el.play().catch(() => {});
        duration = isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
        engine = "element";
        this.currentVoice = { stop: () => el.pause(), chuckle };
      }
    }
    return { duration, engine };
  }

  /**
   * Play one of Com's recorded Smiley lines.
   * - never overlaps another line; honours a cooldown after the previous line
   * - cuts off a quiet chase chuckle so the words are always clear
   * - distance gain + stereo pan from Smiley's direction relative to the player's view
   * Returns true if the line started.
   */
  public playVoiceLine(
    line: VoiceLine,
    opts: { distance: number; pan: number; reason: string; force?: boolean; cooldown?: number }
  ): boolean {
    const now = this.now();
    if (!opts.force && (now < this.voiceBusyUntil || now < this.voiceCooldownUntil)) return false;
    if (!this.voiceBuffers.has(line) && !this.voiceElements.has(line)) return false;

    const dist = Math.max(0, opts.distance);
    const gain = Math.max(0.28, Math.min(1, 1.05 - dist / 16));
    const pan = Math.max(-1, Math.min(1, opts.pan)) * 0.8;

    const { duration, engine } = this.startClip(line, gain * 1.35, pan, false);
    if (engine === "none") return false;
    this.chuckleBusyUntil = 0;
    this.voiceBusyUntil = now + duration + 0.15;
    this.voiceCooldownUntil = now + duration + (opts.cooldown ?? 3.2);
    const info: VoicePlayInfo = {
      line,
      take: VOICE_KEYS.indexOf(line) + 1,
      reason: opts.reason,
      pan: +pan.toFixed(2),
      gain: +gain.toFixed(2),
      engine,
    };
    this.voiceLog.push(info);
    if (this.voiceLog.length > 80) this.voiceLog.shift();
    this.onVoiceStart?.(info);
    return true;
  }

  /** Back-compat helper: Smiley's "Open... open your eyes." */
  public playOpenYourEyes(opts: { distance: number; pan: number; reason: string; force?: boolean }): number {
    return this.playVoiceLine("open-your-eyes", opts) ? 1 : 0;
  }

  /**
   * Quiet suppressed chuckle that slips out while Smiley chases.
   * Never plays over (or right after) a spoken line; distance-attenuated and panned toward him.
   */
  public playChaseChuckle(opts: { distance: number; pan: number; reason?: string }): boolean {
    const now = this.now();
    if (now < this.voiceBusyUntil || now < this.chuckleBusyUntil) return false;
    if (this.muted) return false;
    const key: VoiceLine = "chase-chuckle";
    if (!this.voiceBuffers.has(key) && !this.voiceElements.has(key)) return false;
    const dist = Math.max(0, opts.distance);
    // Quiet even up close; fades with distance but stays audible as he closes in.
    const gain = Math.max(0.12, Math.min(0.62, 0.66 - dist / 30));
    const pan = Math.max(-1, Math.min(1, opts.pan)) * 0.85;
    const { duration, engine } = this.startClip(key, gain, pan, true);
    if (engine === "none") return false;
    this.chuckleBusyUntil = now + duration + 0.2;
    const info: VoicePlayInfo = {
      line: key,
      take: VOICE_KEYS.indexOf(key) + 1,
      reason: opts.reason ?? "chase-chuckle",
      pan: +pan.toFixed(2),
      gain: +gain.toFixed(2),
      engine,
    };
    this.voiceLog.push(info);
    if (this.voiceLog.length > 80) this.voiceLog.shift();
    return true;
  }

  public updateAmbience(
    dt: number,
    smileyDist: number,
    moving: boolean,
    sprinting: boolean,
    extra?: { hiding?: boolean; eyesClosed?: boolean }
  ): void {
    if (!this.ctx || !this.master || this.muted) return;
    const hiding = Boolean(extra?.hiding);
    const eyesClosed = Boolean(extra?.eyesClosed);

    let dread = Math.max(0, Math.min(1, 1 - (smileyDist - 3) / 17));
    if (hiding && smileyDist < 12) dread = Math.min(1, dread + 0.3);
    if (eyesClosed) dread = Math.min(1, dread + 0.15);

    if (this.droneGain && this.droneOsc) {
      this.droneGain.gain.setTargetAtTime(0.05 + dread * 0.16, this.ctx.currentTime, 0.15);
      this.droneOsc.frequency.setTargetAtTime(42 + dread * 24, this.ctx.currentTime, 0.15);
    }

    if (dread > 0.15) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.playHeartbeat(0.18 + dread * 0.55);
        this.heartbeatTimer = Math.max(0.3, 1.05 - dread * 0.72);
      }
    }

    // Soft nervous breathing while eyes are closed or hiding
    if (hiding || eyesClosed) {
      this.breathTimer -= dt;
      if (this.breathTimer <= 0) {
        this.playBreath(0.08 + dread * 0.1, sprinting);
        this.breathTimer = 2.6 + Math.random() * 0.9 - dread * 0.8;
      }
    } else {
      this.breathTimer = Math.min(this.breathTimer, 1.2);
    }

    // Distant house creaks / knocks
    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0) {
      const r = Math.random();
      if (r < 0.45) this.playCreak();
      else if (r < 0.75) this.playKnock();
      else this.playDistantGroan();
      this.ambientTimer = 6 + Math.random() * 9;
    }
  }

  // ---------------------------------------------------------------- helpers
  private noise(duration: number, filterType: BiquadFilterType, freq: number, q: number, vol: number, when = 0, attack = 0.005, freqEnd?: number): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const now = this.ctx.currentTime + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, now);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, now + duration);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(now, Math.random() * 0.5);
    src.stop(now + duration + 0.02);
  }

  private tone(type: OscillatorType, f0: number, f1: number, duration: number, vol: number, when = 0, attack = 0.004): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), now + duration);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private ready(): boolean {
    return Boolean(this.ctx && this.master && !this.muted);
  }

  // ---------------------------------------------------------------- ambience
  private playHeartbeat(volume: number): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    for (const offset of [0, 0.14]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(offset === 0 ? 68 : 54, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.12);
      gain.gain.setValueAtTime(volume * (offset === 0 ? 1 : 0.7), now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    }
  }

  private playBreath(vol: number, fast: boolean): void {
    const d = fast ? 0.45 : 0.8;
    this.noise(d, "bandpass", 700, 1.2, vol, 0, d * 0.45, 1400); // inhale
    this.noise(d * 1.1, "bandpass", 1200, 1.0, vol * 0.8, d + 0.08, d * 0.3, 500); // exhale
  }

  private playCreak(): void {
    if (!this.ready()) return;
    const base = 180 + Math.random() * 220;
    const dur = 0.5 + Math.random() * 0.6;
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(base, now);
    // stepped pitch wobble like wood straining
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      osc.frequency.linearRampToValueAtTime(base * (1 + (Math.random() - 0.4) * 0.25), now + (dur * i) / steps);
    }
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = base * 3;
    f.Q.value = 6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.07, now + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(f);
    f.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playKnock(): void {
    if (!this.ready()) return;
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const t = i * (0.28 + Math.random() * 0.1);
      this.tone("sine", 110, 55, 0.16, 0.16, t);
      this.noise(0.08, "lowpass", 500, 0.8, 0.1, t);
    }
  }

  private playDistantGroan(): void {
    if (!this.ready()) return;
    this.tone("sine", 70, 52, 2.2, 0.09, 0, 0.8);
    this.tone("triangle", 141, 104, 2.0, 0.03, 0.1, 0.8);
  }

  // ---------------------------------------------------------------- player
  /** Footstep synced to the walk/sprint bob. Alternating feet get slight variation. */
  /** Subtle low dread swell when Smiley enters the house. */
  public playDreadSwell(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    for (const [f0, f1, vol, type] of [
      [38, 62, 0.22, "sine"],
      [57, 93, 0.08, "triangle"],
      [76, 121, 0.035, "sawtooth"],
    ] as [number, number, number, OscillatorType][]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const flt = this.ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.value = 320;
      osc.type = type;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + 2.4);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(vol, now + 1.6);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 3.5);
    }
  }

  /** Soft relieved exhale + gentle chime when it becomes safe to come out / open your eyes. */
  public playRelief(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    this.noise(1.1, "bandpass", 900, 0.9, 0.07, 0.02, 0.25, 420);
    const now = this.ctx.currentTime;
    for (const [f, t] of [
      [659.25, 0.15],
      [987.77, 0.42],
    ] as [number, number][]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + t);
      g.gain.exponentialRampToValueAtTime(0.06, now + t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t + 1.1);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + t);
      osc.stop(now + t + 1.2);
    }
  }

  /** Tiny watch beep when raising / stowing the heart-rate watch. */
  public playWatchBeep(): void {
    if (!this.ready()) return;
    this.tone("square", 1760, 1760, 0.05, 0.025);
  }

  /** Jumpscare kill impact: sharp horror thud + grab scrape. */
  public playKillImpact(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    this.tone("sine", 150, 32, 0.55, 0.9);
    this.tone("triangle", 90, 40, 0.4, 0.4, 0.02);
    this.noise(0.35, "lowpass", 1800, 0.7, 0.55, 0, 0.003, 300);
    this.noise(0.5, "bandpass", 2400, 1.4, 0.22, 0.08, 0.02, 700);
    // Harsh strobe stabs
    for (let i = 0; i < 4; i++) this.noise(0.06, "highpass", 1500, 0.8, 0.18, 0.25 + i * 0.2);
  }

  public playFootstep(sprinting: boolean, foot: number): void {
    if (!this.ready()) return;
    const v = (sprinting ? 0.2 : 0.1) * (0.85 + Math.random() * 0.3);
    const pitch = foot % 2 === 0 ? 1 : 0.9;
    this.tone("triangle", (sprinting ? 120 : 95) * pitch + Math.random() * 18, 34 * pitch, sprinting ? 0.1 : 0.075, v);
    this.noise(sprinting ? 0.09 : 0.06, "lowpass", sprinting ? 900 : 650, 0.7, v * 0.55);
    if (sprinting) this.noise(0.05, "highpass", 2500, 0.7, 0.035, 0.01);
  }

  public playHideRustle(entering: boolean): void {
    if (!this.ready()) return;
    // fabric rustle
    this.noise(0.45, "bandpass", 1800, 0.8, 0.16, 0, 0.08, 900);
    this.noise(0.3, "highpass", 3200, 0.6, 0.06, 0.12, 0.05);
    // bed-spring creak
    const b = entering ? 420 : 360;
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime + 0.05;
      const osc = this.ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(b, now);
      osc.frequency.linearRampToValueAtTime(b * 0.72, now + 0.35);
      const f = this.ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 1500;
      f.Q.value = 9;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.09, now + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      osc.connect(f);
      f.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.42);
    }
    this.tone("sine", 90, 50, 0.18, 0.12, 0.02);
  }

  // ---------------------------------------------------------------- items
  public playClueChime(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    // eerie chord: minor-second cluster with a slow swell and detune
    const notes = [220, 233.08, 329.63, 466.16, 622.25];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i % 2 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime(i * 4 - 8, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.11, now + 0.25 + i * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + 2.0);
    });
    // shimmering high bell
    [1318.5, 1760].forEach((f, i) => this.tone("sine", f, f, 1.2, 0.05, 0.1 + i * 0.18, 0.01));
  }

  public playWeaponPickup(): void {
    if (!this.ready()) return;
    // metallic clink + short bright chime
    this.noise(0.06, "highpass", 3500, 0.7, 0.18);
    [2093, 2793, 3520].forEach((f, i) => this.tone("sine", f * (0.99 + Math.random() * 0.02), f, 0.35 + i * 0.1, 0.09 - i * 0.02, i * 0.015));
    this.tone("triangle", 320, 180, 0.12, 0.12);
  }

  public playWeaponSwitch(): void {
    if (!this.ready()) return;
    this.noise(0.035, "bandpass", 2600, 2, 0.16);
    this.tone("square", 1400, 900, 0.03, 0.04, 0.03);
    this.noise(0.12, "bandpass", 1200, 0.8, 0.06, 0.05, 0.03);
  }

  // ---------------------------------------------------------------- combat
  public playSwing(): void {
    if (!this.ready()) return;
    this.noise(0.26, "bandpass", 500, 1.4, 0.26, 0, 0.06, 2600);
    this.noise(0.18, "bandpass", 2400, 1.0, 0.1, 0.08, 0.04, 700);
  }

  public playImpact(heavy = true): void {
    if (!this.ready()) return;
    this.tone("triangle", heavy ? 130 : 170, 28, heavy ? 0.3 : 0.16, heavy ? 0.5 : 0.26);
    this.tone("sine", 62, 30, 0.34, heavy ? 0.4 : 0.2);
    this.noise(heavy ? 0.16 : 0.09, "lowpass", 1400, 0.7, heavy ? 0.3 : 0.16);
    this.noise(0.05, "highpass", 2800, 0.7, 0.1);
  }

  /** Hit flinch: a short, breathy stifled huff (no monster roar / growl). */
  public playSmileyHurt(): void {
    if (!this.ready() || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    // breathy exhale through the nose, dropping slightly
    this.noise(0.32, "bandpass", 1100, 1.1, 0.11, 0, 0.015, 520);
    // tiny caught "hm" in the throat, quiet and low
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(128, now);
    osc.frequency.exponentialRampToValueAtTime(96, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.07, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public playThrow(): void {
    if (!this.ready()) return;
    this.noise(0.32, "bandpass", 400, 1.2, 0.24, 0, 0.05, 1800);
    this.tone("sine", 280, 85, 0.16, 0.12);
  }

  public playClatter(): void {
    if (!this.ready()) return;
    for (let i = 0; i < 4; i++) {
      const t = i * (0.07 + Math.random() * 0.06) + (i === 0 ? 0 : 0.02);
      const f = 900 + Math.random() * 1600;
      this.tone("triangle", f, f * 0.6, 0.09, 0.12 / (1 + i * 0.4), t);
      this.noise(0.05, "bandpass", f * 1.5, 2, 0.08, t);
    }
    this.tone("sine", 120, 50, 0.18, 0.2);
  }

  public playThud(heavy = false): void {
    if (!this.ready()) return;
    this.tone("triangle", heavy ? 120 : 170, 30, heavy ? 0.28 : 0.16, heavy ? 0.45 : 0.26);
  }

  public playBarrierCrash(): void {
    if (!this.ready()) return;
    this.playThud(true);
    // hollow plastic knock
    this.tone("square", 240, 120, 0.12, 0.07);
    this.noise(0.22, "bandpass", 620, 1, 0.28);
    // metal legs rattling
    for (let i = 0; i < 5; i++) {
      const t = 0.08 + i * 0.075 + Math.random() * 0.03;
      const f = 1200 + Math.random() * 1800;
      this.tone("triangle", f, f * 0.8, 0.07, 0.09 / (1 + i * 0.3), t);
    }
    this.noise(0.35, "highpass", 2000, 0.6, 0.08, 0.1, 0.02);
  }

  public playWhisperSting(): void {
    if (!this.ready()) return;
    this.noise(0.7, "bandpass", 1400, 4, 0.24, 0, 0.3, 2400);
  }

  public playAmbushScreech(): void {
    if (!this.ready()) return;
    const now = 0;
    for (const freq of [190, 410, 890]) {
      if (!this.ctx || !this.master) return;
      const t = this.ctx.currentTime + now;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.9, t + 0.14);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, t + 0.55);
      gain.gain.setValueAtTime(0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.58);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.6);
    }
  }

  /** Sharp horror sting for "HE SAW YOU HIDE!" — dissonant cluster stab + sub drop + noise burst. */
  public playHorrorSting(): void {
    if (!this.ready()) return;
    [311.13, 329.63, 466.16, 622.25, 932.33].forEach((f, i) => {
      this.tone("sawtooth", f * 1.06, f, 1.3, 0.11 - i * 0.012, 0, 0.006);
    });
    this.tone("sine", 90, 28, 1.1, 0.5, 0, 0.005);
    this.noise(0.5, "highpass", 1800, 0.5, 0.22, 0, 0.004);
  }

  public playFallWhoosh(): void {
    if (!this.ready()) return;
    this.tone("sine", 340, 42, 1.1, 0.32);
    this.noise(1.1, "bandpass", 2000, 0.8, 0.18, 0, 0.2, 200);
  }
}
