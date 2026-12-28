/**
 * Keeping the guest's canoe on the host's. The guest moves its own copy at
 * once, so its strokes feel immediate; the host's word arrives late, stamped
 * with when it was true. This compares it with where the guest's copy was at
 * that same moment and eases the difference in over about 0.2 s, so the
 * river never jumps. Engine-free, and allocates nothing after it is made.
 */

import type { CanoeSim } from './canoe-sim.js';

export interface BoatMotion {
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  spin: number;
  roll: number;
  rollRate: number;
}
const KEYS = ['x', 'z', 'heading', 'vx', 'vz', 'spin', 'roll', 'rollRate'] as const satisfies readonly (keyof BoatMotion)[];
const N = KEYS.length;
/** Frames of history: over a second at 90 Hz. */
const SLOTS = 150;
/** Most of a correction is in after this long, s. */
export const EASE_SECONDS = 0.2;
/** Further off than this, the canoes are not the same run any more: jump, m. */
export const SNAP_DISTANCE = 4;

export class Reconciler {
  private readonly times = new Float64Array(SLOTS).fill(Number.NaN);
  /** Each frame's motion, and the corrections that had been eased in by then. */
  private readonly past = new Float64Array(SLOTS * N);
  private readonly pastEased = new Float64Array(SLOTS * N);
  private readonly eased = new Float64Array(N);
  private readonly owing = new Float64Array(N);
  private head = 0;
  private count = 0;
  /** The last correction asked for, m, for the tests. */
  error = 0;

  clear(): void {
    this.count = 0;
    this.head = 0;
    this.owing.fill(0);
    this.eased.fill(0);
    this.error = 0;
  }

  /** Remember where the copy is, after it has moved this frame. */
  record(timeMs: number, sim: CanoeSim): void {
    const i = this.head;
    this.times[i] = timeMs;
    for (let k = 0; k < N; k++) {
      this.past[i * N + k] = sim[KEYS[k]];
      this.pastEased[i * N + k] = this.eased[k];
    }
    this.head = (i + 1) % SLOTS;
    if (this.count < SLOTS) this.count++;
  }

  /** The host says this was the motion at `timeMs`, our clock. True if it had to jump. */
  correct(timeMs: number, host: BoatMotion, sim: CanoeSim): boolean {
    let a = -1;
    let b = -1;
    // Newest first: the pair of frames either side of that moment.
    for (let k = 1; k <= this.count; k++) {
      const i = (this.head - k + SLOTS) % SLOTS;
      if (this.times[i] <= timeMs) {
        a = i;
        break;
      }
      b = i;
    }
    if (a < 0 && b < 0) return this.jump(host, sim);
    if (a < 0) a = b;
    if (b < 0) b = a;
    const span = this.times[b] - this.times[a];
    const t = span > 0 ? Math.min(1, Math.max(0, (timeMs - this.times[a]) / span)) : 0;
    for (let k = 0; k < N; k++) {
      const was = this.past[a * N + k] + (this.past[b * N + k] - this.past[a * N + k]) * t;
      const had = this.pastEased[a * N + k] + (this.pastEased[b * N + k] - this.pastEased[a * N + k]) * t;
      // Less what has been put right since then.
      this.owing[k] = host[KEYS[k]] - was - (this.eased[k] - had);
    }
    this.error = Math.sqrt(this.owing[0] * this.owing[0] + this.owing[1] * this.owing[1]);
    return this.error > SNAP_DISTANCE ? this.jump(host, sim) : false;
  }

  private jump(host: BoatMotion, sim: CanoeSim): boolean {
    for (let k = 0; k < N; k++) sim[KEYS[k]] = host[KEYS[k]];
    this.clear();
    return true;
  }

  /** Ease in part of what is owing. */
  ease(dt: number, sim: CanoeSim): void {
    const w = 1 - Math.exp((-3 * dt) / EASE_SECONDS);
    for (let k = 0; k < N; k++) {
      const part = this.owing[k] * w;
      sim[KEYS[k]] += part;
      this.owing[k] -= part;
      this.eased[k] += part;
    }
  }
}
