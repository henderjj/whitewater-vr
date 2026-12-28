/**
 * What the tip sign says: only things the player can act on now, in the
 * order they matter. Engine-free, so the words can be tested.
 */

import type { CanoeSim } from './canoe-sim.js';
import type { Seat } from './canoe.js';
import type { SteerBy } from './mate-aim.js';
import type { Phase } from './run.js';

/** Water aboard that is worth saying something about, litres. */
export const TIP_WATER = 45;

/** Slower than this beside a rock or a bank, the tip is to shove off, m/s. */
const STILL = 0.3;

export interface TipState {
  sim: CanoeSim;
  mine: Seat;
  phase: Phase;
  moored: boolean;
  lake: boolean;
  /** Playing with the keyboard rather than controllers. */
  keys: boolean;
  /** The other paddler is a computer. */
  solo: boolean;
  /** How the player tells it where to go. */
  mate: SteerBy;
  /** Their blade keeps slipping through edge-on (EdgeWatch). */
  edgeOn: boolean;
}

/** The lessons on the lake, each done when the player has done it. */
export const LESSONS = ['forward', 'draw', 'pry', 'hold'] as const;
export type Lesson = (typeof LESSONS)[number];

export class Lessons {
  done = 0;
  private practised = 0;
  /** Seconds of forward strokes made since the first lesson. */
  private along = 0;

  reset(): void {
    this.done = 0;
    this.along = 0;
    this.practised = 0;
  }

  get current(): Lesson | null {
    return LESSONS[this.done] ?? null;
  }

  /** Time to say how the computer paddler is steered: once they can go forward, until they have for a while. */
  get steering(): boolean {
    return this.done === 1 && this.along < STEERING_SECONDS;
  }

  /** Watch the player's blade; a lesson is learnt after about a second and a half of doing it. */
  watch(kind: string, strength: number, dt: number): void {
    if (this.done > 0 && kind === 'forward' && strength > 0.25) this.along += dt;
    const want = this.current;
    if (want === null) return;
    if (kind === want && (strength > 0.25 || want === 'hold')) this.practised += dt;
    if (this.practised > 1.5) {
      this.done++;
      this.practised = 0;
    }
  }
}

/** Notices strokes wasted on a blade that is edge-on, so the player can be told. */
export class EdgeWatch {
  /** The player should be told. */
  on = false;
  private slipped = 0;

  /** Watch the player's blade. Slicing it forward through the water edge-on is good technique, so back strokes don't count. */
  watch(kind: string, bite: number, dt: number): void {
    const pulling = kind === 'forward' || kind === 'draw' || kind === 'pry';
    if (pulling && bite < 0.5) this.slipped = Math.min(SLIPPED_SECONDS, this.slipped + dt);
    else this.slipped = Math.max(0, this.slipped - dt * (pulling ? 2 : 0.1));
    if (this.slipped >= SLIPPED_SECONDS) this.on = true;
    else if (this.slipped === 0) this.on = false;
  }
}

/** Seconds of pulling edge-on, about two strokes, before anything is said. */
const SLIPPED_SECONDS = 1.2;

/** Forward strokes, blade in the water, before the tip about steering the computer paddler makes way, s. */
const STEERING_SECONDS = 4;

/** By what they steer with, for hands and for keys. */
const STEERING_WORDS: Readonly<Record<SteerBy, readonly [hands: string, keys: string]>> = {
  look: [
    'Keep paddling and look where you want to go: your crewmate steers there. Or push a thumbstick',
    'Keep paddling and drag the view to where you want to go: your crewmate steers there. Or hold the comma or full stop key',
  ],
  stick: [
    'Keep paddling and push a thumbstick left or right: your crewmate steers that way',
    'Keep paddling and hold the comma (left) or full stop (right) key: your crewmate steers that way',
  ],
};

const LESSON_WORDS: Readonly<Record<Lesson, readonly [hands: string, keys: string]>> = {
  forward: [
    'Forward stroke: reach ahead, put the blade in, pull it back past your hip',
    'Forward stroke: hold D (right side) or A (left side)',
  ],
  draw: ['Turn: reach out to the side, turn the blade to face you and pull it in', 'Turn: hold E or Q to draw the blade in towards you'],
  pry: [
    'The other way: blade in beside you, its flat side to the canoe, then push it away',
    'The other way: hold C or Z to push the blade away',
  ],
  hold: ['Brake: hold the blade still in the water', 'Brake: hold Space'],
};

/** The tip for now, or '' for none. */
export function tipFor(t: TipState, lessons: Lessons): string {
  const { sim } = t;
  if (t.phase === 'capsized' || t.phase === 'finished') return '';
  if (sim.overboard === t.mine) return 'Hold on, your crewmate is pulling you in';
  if (sim.overboard !== null) {
    return t.keys
      ? 'Your crewmate is in the water: hold F to pull them in'
      : 'Your crewmate is in the water: reach over the side to them and squeeze';
  }
  if (sim.pinned >= 0) {
    const side = sim.pinSide > 0 ? 'right' : 'left';
    if (t.keys) return `Stuck on a rock: hold the ${side} arrow and ${side === 'right' ? 'C' : 'Z'} to lean and shove off`;
    return `Stuck on a rock: both lean ${side}, towards it, and shove with your paddles`;
  }
  if (sim.water > TIP_WATER) {
    return t.keys
      ? 'Taking on water: hold B to bail'
      : 'Taking on water: take the yellow jug ahead of your left knee, scoop low, tip it over the side';
  }
  // Checked last of the troubles, as it looks for something solid beside the seat.
  if (t.phase === 'running' && !t.moored && sim.speed < STILL) {
    const side = sim.solidBeside(t.mine);
    if (side !== 0) {
      const where = side > 0 ? 'right' : 'left';
      return t.keys
        ? `Close in on your ${where}: hold ${side > 0 ? 'C' : 'Z'} to shove off`
        : `Close in on your ${where}: set your blade against it and push her off`;
    }
  }
  if (t.moored && !t.keys && !sim.crew[t.mine].paddle.held) return 'Squeeze both grips to take your paddle';
  if (t.edgeOn && !t.keys) return 'The blade is slipping through edge-on: turn your top hand until its flat side faces the way you pull';
  if (t.lake && t.solo && lessons.steering) return STEERING_WORDS[t.mate][t.keys ? 1 : 0];
  const lesson = t.lake || t.moored ? lessons.current : null;
  if (lesson && (t.lake || lesson === 'forward')) return LESSON_WORDS[lesson][t.keys ? 1 : 0];
  return '';
}
