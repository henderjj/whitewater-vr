/**
 * What the tip sign says: only things the player can act on now, in the
 * order they matter. Engine-free, so the words can be tested.
 */

import type { CanoeSim } from './canoe-sim.js';
import type { Seat } from './canoe.js';
import type { Phase } from './run.js';

/** Water aboard that is worth saying something about, litres. */
export const TIP_WATER = 45;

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
}

/** The lessons on the lake, each done when the player has done it. */
export const LESSONS = ['forward', 'draw', 'pry', 'hold'] as const;
export type Lesson = (typeof LESSONS)[number];

export class Lessons {
  done = 0;
  private practised = 0;

  reset(): void {
    this.done = 0;
    this.practised = 0;
  }

  get current(): Lesson | null {
    return LESSONS[this.done] ?? null;
  }

  /** Watch the player's blade; a lesson is learnt after about a second and a half of doing it. */
  watch(kind: string, strength: number, dt: number): void {
    const want = this.current;
    if (want === null) return;
    if (kind === want && (strength > 0.25 || want === 'hold')) this.practised += dt;
    if (this.practised > 1.5) {
      this.done++;
      this.practised = 0;
    }
  }
}

const LESSON_WORDS: Readonly<Record<Lesson, readonly [hands: string, keys: string]>> = {
  forward: [
    'Forward stroke: reach ahead, put the blade in, pull it back past your hip',
    'Forward stroke: hold D (right side) or A (left side)',
  ],
  draw: ['Turn: reach out to the side and pull the blade in towards you', 'Turn: hold E or Q to draw the blade in towards you'],
  pry: ['The other way: blade in beside you, then push it away', 'The other way: hold C or Z to push the blade away'],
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
      : 'Taking on water: take the yellow jug by your left hip, scoop low, tip it over the side';
  }
  if (t.moored && !t.keys && !sim.crew[t.mine].paddle.held) return 'Squeeze both grips to take your paddle';
  const lesson = t.lake || t.moored ? lessons.current : null;
  if (lesson && (t.lake || lesson === 'forward')) return LESSON_WORDS[lesson][t.keys ? 1 : 0];
  return '';
}
