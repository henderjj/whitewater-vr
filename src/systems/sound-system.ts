import { createSystem, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { game } from '../game-state.js';
import { onSettingChange } from '../live-settings.js';
import { settings } from '../settings.js';
import { type Seat, SEATS, WATERLINE } from '../sim/canoe.js';
import { frameDelta } from '../sim/frame-clock.js';
import { rng } from '../sim/random.js';
import { paddling } from './paddle-system.js';
import { splashes } from './splash.js';

/**
 * The river and the paddles, made in the browser from filtered noise: no
 * sound files. The rush of the water is all round and follows how fast and
 * how rough it is; each blade is heard from where it lands, so a player
 * knows without looking that their crewmate's stroke went in, and on which
 * side (docs/sound.md). Nothing is played both dry and through a panner.
 */
export class SoundSystem extends createSystem({}) {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private rush!: { gain: GainNode; tone: BiquadFilterNode };
  private roar!: { gain: GainNode; tone: BiquadFilterNode };
  private lap!: { gain: GainNode; tone: BiquadFilterNode };
  private blades!: Record<Seat, PannerNode>;
  private hull!: PannerNode;
  private pulls!: Record<Seat, GainNode>;
  private wait = 0;
  private hitWait = 0;
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();
  private readonly forward = new Vector3();
  private readonly up = new Vector3();
  /** Until each paddle may knock again, s. */
  private readonly knockWait = { bow: 0, stern: 0 };
  /** One-shot sounds played, for the tests. */
  private played = { catch: 0, exit: 0, hit: 0, splash: 0, knock: 0 };

  init(): void {
    const start = () => this.start();
    window.addEventListener('pointerdown', start);
    window.addEventListener('keydown', start);
    this.cleanupFuncs.push(
      () => window.removeEventListener('pointerdown', start),
      () => window.removeEventListener('keydown', start),
      onSettingChange((key) => {
        if (key === 'sound' && this.ctx) this.master.gain.setTargetAtTime(settings.sound * 0.8, this.ctx.currentTime, 0.1);
      }),
      this.world.visibilityState.subscribe((v) => {
        if (v !== VisibilityState.NonImmersive) this.start();
        if (!this.ctx) return;
        if (v === VisibilityState.Hidden) void this.ctx.suspend();
        else void this.ctx.resume();
      }),
      () => void this.ctx?.close(),
    );
    (window as unknown as { __sound: unknown }).__sound = {
      played: this.played,
      state: () => this.ctx?.state ?? 'off',
      levels: () => (this.ctx ? { rush: this.rush.gain.gain.value, roar: this.roar.gain.gain.value } : null),
    };
  }

  /** Browsers start sound only after a press or on entering VR. */
  private start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    if (settings.bot || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = settings.sound * 0.8;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -12;
    this.master.connect(limit).connect(ctx.destination);
    this.noise = noiseBuffer(ctx, 5);
    // Hiss for fast water, a low roar for rapids, and a lapping under the hull.
    this.rush = this.loop('bandpass', 900, 0.5, 1);
    this.roar = this.loop('lowpass', 240, 0.4, 0.55);
    this.lap = this.loop('bandpass', 420, 1.6, 0.35);
    this.blades = { bow: this.panner(), stern: this.panner() };
    this.hull = this.panner();
    this.pulls = { bow: this.pull(this.blades.bow), stern: this.pull(this.blades.stern) };
  }

  private loop(type: BiquadFilterType, frequency: number, q: number, rate: number): { gain: GainNode; tone: BiquadFilterNode } {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.playbackRate.value = rate;
    const tone = ctx.createBiquadFilter();
    tone.type = type;
    tone.frequency.value = frequency;
    tone.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(tone).connect(gain).connect(this.master);
    source.start(0, rate * 1.7);
    return { gain, tone };
  }

  private panner(): PannerNode {
    const panner = this.ctx!.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.rolloffFactor = 0.6;
    panner.connect(this.master);
    return panner;
  }

  /** The swirl of a blade being pulled, as loud as it pushes. */
  private pull(to: PannerNode): GainNode {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.playbackRate.value = 0.8;
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 620;
    tone.Q.value = 0.9;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(tone).connect(gain).connect(to);
    source.start(0, Math.random() * 3);
    return gain;
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    const ctx = this.ctx;
    this.hitWait -= dt;
    if (!ctx || ctx.state !== 'running') return;
    const { sim, run } = game;
    const now = ctx.currentTime;
    for (const seat of SEATS) {
      const b = sim.crew[seat].blade;
      const panner = this.blades[seat];
      if (b.under > 0 || b.left) {
        panner.positionX.value = b.x;
        panner.positionY.value = WATERLINE;
        panner.positionZ.value = b.z;
      }
      if (b.caught) this.shot('catch', panner, 900, 2600, 0.16, 0.5);
      if (b.left) this.shot('exit', panner, 1500, 700, 0.12, 0.22);
      // Wood on stone, and a softer tap on the canoe's own side.
      this.knockWait[seat] -= dt;
      if ((b.struck || paddling.tapped[seat]) && this.knockWait[seat] <= 0) {
        this.knockWait[seat] = 0.3;
        panner.positionX.value = b.x;
        panner.positionY.value = WATERLINE;
        panner.positionZ.value = b.z;
        if (b.struck) this.shot('knock', panner, 420, 170, 0.09, 0.9);
        else this.shot('knock', panner, 520, 300, 0.05, 0.25);
      }
    }
    if (sim.happened.hit > 0.5 && this.hitWait <= 0) {
      this.hitWait = 0.35;
      this.hull.positionZ.value = sim.happened.hitAt;
      this.shot('hit', this.hull, 95, 60, 0.28, Math.min(1.6, 0.5 + sim.happened.hit * 0.4), 'lowpass');
    }
    for (let i = 0; i < splashes.count; i++) {
      const s = splashes.list[i];
      this.hull.positionX.value = s.x;
      this.hull.positionZ.value = s.z;
      this.shot('splash', this.hull, 1300, 480, 0.3, 0.35 + s.size * 0.5);
    }
    // The slow parts, ten times a second.
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 0.1;
    this.listen();
    const w = sim.here;
    const flow = Math.sqrt(w.vx * w.vx + w.vz * w.vz);
    const dark = 1 - game.darkness * 0.7;
    const wild = Math.min(1, w.rough + w.hole + w.foam * 0.5);
    this.rush.gain.gain.setTargetAtTime((0.02 + 0.05 * Math.min(1.6, flow / 1.6) + 0.13 * wild) * dark, now, 0.35);
    this.rush.tone.frequency.setTargetAtTime(700 + 500 * wild + 120 * flow, now, 0.4);
    this.roar.gain.gain.setTargetAtTime((0.02 * flow + 0.42 * wild) * dark, now, 0.5);
    const slip = Math.sqrt(sim.slipX * sim.slipX + sim.slipZ * sim.slipZ);
    this.lap.gain.gain.setTargetAtTime(run.phase === 'capsized' ? 0.25 : Math.min(0.12, 0.012 + slip * 0.045), now, 0.15);
    for (const seat of SEATS) {
      const b = sim.crew[seat].blade;
      this.pulls[seat].gain.setTargetAtTime(b.under > 0 ? b.strength * 0.3 : 0, now, 0.05);
    }
  }

  private listen(): void {
    const ctx = this.ctx!;
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const head = immersive ? this.player.head : this.camera;
    head.updateWorldMatrix(true, false);
    head.matrixWorld.decompose(this.pos, this.quat, this.scale);
    this.forward.set(0, 0, -1).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
    const l = ctx.listener;
    if (!l.positionX) return;
    l.positionX.value = this.pos.x;
    l.positionY.value = this.pos.y;
    l.positionZ.value = this.pos.z;
    l.forwardX.value = this.forward.x;
    l.forwardY.value = this.forward.y;
    l.forwardZ.value = this.forward.z;
    l.upX.value = this.up.x;
    l.upY.value = this.up.y;
    l.upZ.value = this.up.z;
  }

  /** A burst of filtered noise whose pitch slides from one note to another. */
  private shot(
    what: 'catch' | 'exit' | 'hit' | 'splash' | 'knock',
    to: AudioNode,
    from: number,
    until: number,
    seconds: number,
    loud: number,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const ctx = this.ctx!;
    this.played[what]++;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.playbackRate.value = 0.85 + Math.random() * 0.3;
    const tone = ctx.createBiquadFilter();
    tone.type = type;
    tone.Q.value = 0.8;
    tone.frequency.setValueAtTime(from, now);
    tone.frequency.exponentialRampToValueAtTime(until, now + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(loud, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    source.connect(tone).connect(gain).connect(to);
    source.start(now, Math.random() * 4, seconds + 0.05);
  }
}

/** Seconds of soft noise that loops without a click. */
function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(seconds * rate);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  const random = rng(99);
  let brown = 0;
  for (let i = 0; i < length; i++) {
    const white = random() * 2 - 1;
    brown = brown * 0.97 + white * 0.12;
    // Water comes and goes: a slow swell, whole turns to the loop.
    const swell = 0.8 + 0.2 * Math.sin((i / length) * Math.PI * 2 * 3) * Math.sin((i / length) * Math.PI * 2 * 7);
    data[i] = (white * 0.55 + brown * 0.8) * swell;
  }
  const blend = Math.floor(rate * 0.05);
  for (let i = 0; i < blend; i++) {
    const t = i / blend;
    data[i] = data[i] * t + data[length - blend + i] * (1 - t);
  }
  return buffer;
}
