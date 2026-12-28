/**
 * The rules of a run: the clock, gates, supplies, eddy checkpoints,
 * capsizes and medals. The host decides all of it and sends the guest the
 * result (src/systems/run-system.ts). Engine-free.
 */

import { type CanoeSim } from './canoe-sim.js';
import type { BoatId } from './canoe.js';
import { type River, type WaterLevel } from './river.js';

export const CAPSIZE_PENALTY = 15;
export const GATE_PENALTY = 5;
/** The view is dark this long around a capsize, s. */
export const CAPSIZE_SECONDS = 2.6;
/** How close a hand must come to a floating pack to take it, m. */
export const PACK_REACH = 0.45;

export type Medal = 'gold' | 'silver' | 'bronze' | 'none';
export type Phase = 'ready' | 'running' | 'capsized' | 'finished';
export const GATE_AHEAD = 0;
export const GATE_CLEAR = 1;
export const GATE_MISSED = 2;
export const PACK_AFLOAT = 0;
export const PACK_ABOARD = 1;
export const PACK_LOST = 2;

/** How a level changes the medal times: quicker water, quicker runs. */
const LEVEL_TIME: Readonly<Record<WaterLevel, number>> = { low: 1.15, medium: 1, high: 0.92 };

export interface RunResult {
  seconds: number;
  gates: number;
  gatesTotal: number;
  packs: number;
  packsTotal: number;
  capsizes: number;
  /** Seconds with the penalties on. */
  total: number;
  medal: Medal;
}

export class Run {
  phase: Phase = 'ready';
  clock = 0;
  capsizes = 0;
  /** Index into the river's checkpoints of the last eddy reached, or -1 for the start. */
  checkpoint = -1;
  gates: number[];
  packs: number[];
  /** Seconds since the capsize, while `capsized`. */
  downFor = 0;
  /** Why the last capsize happened. */
  why: 'tipped' | 'swamped' | '' = '';
  private lastS = Number.NaN;
  private lastN = 0;

  constructor(readonly river: River) {
    this.gates = river.spec.gates.map(() => GATE_AHEAD);
    this.packs = river.spec.packs.map(() => PACK_AFLOAT);
  }

  /** Put the canoe at the start, or the last eddy reached. */
  place(sim: CanoeSim): void {
    const c = this.river.checkpoints[this.checkpoint];
    if (c) {
      sim.reset(c.x, c.z, c.heading);
    } else {
      const p = { x: 0, z: 0 };
      this.river.toWorld(this.river.spec.start, 0, p);
      sim.reset(p.x, p.z, this.river.headingAt(this.river.spec.start));
    }
    this.lastS = Number.NaN;
  }

  /** Go back to the last eddy without a penalty being due (the menu's Practice). */
  jumpTo(checkpoint: number, sim: CanoeSim): void {
    this.checkpoint = Math.max(-1, Math.min(this.river.checkpoints.length - 1, checkpoint));
    if (this.phase === 'finished' || this.phase === 'capsized') this.phase = 'running';
    this.place(sim);
  }

  capsize(why: 'tipped' | 'swamped'): void {
    if (this.phase !== 'running' && this.phase !== 'ready') return;
    this.phase = 'capsized';
    this.why = why;
    this.downFor = 0;
    this.capsizes++;
    // The river takes a pack.
    const i = this.packs.lastIndexOf(PACK_ABOARD);
    if (i >= 0) this.packs[i] = PACK_LOST;
  }

  /** Host, once a frame after the canoe has moved. True when something other than the clock changed. */
  update(sim: CanoeSim, dt: number): boolean {
    if (this.phase === 'finished') return false;
    if (this.phase === 'capsized') {
      this.downFor += dt;
      if (this.downFor < CAPSIZE_SECONDS / 2) return false;
      this.place(sim);
      this.phase = 'running';
      return true;
    }
    let changed = false;
    const spec = this.river.spec;
    if (this.phase === 'ready') {
      if (sim.s < spec.start + 3) return this.track(sim, false);
      this.phase = 'running';
      changed = true;
    }
    this.clock += dt;
    if (sim.happened.capsized !== '') {
      this.capsize(sim.happened.capsized);
      return true;
    }
    return this.track(sim, changed);
  }

  private track(sim: CanoeSim, before: boolean): boolean {
    let changed = before;
    const { s, n } = sim;
    const spec = this.river.spec;
    if (!Number.isNaN(this.lastS) && s > this.lastS && this.phase === 'running') {
      for (let i = 0; i < spec.gates.length; i++) {
        const g = spec.gates[i];
        if (this.gates[i] === GATE_CLEAR || !(this.lastS < g.s && s >= g.s)) continue;
        const across = this.lastN + ((n - this.lastN) * (g.s - this.lastS)) / (s - this.lastS);
        const state = Math.abs(across - g.n) <= g.width / 2 ? GATE_CLEAR : GATE_MISSED;
        if (this.gates[i] !== state) {
          this.gates[i] = state;
          changed = true;
        }
      }
    }
    this.lastS = s;
    this.lastN = n;
    const list = this.river.checkpoints;
    for (let i = this.checkpoint + 1; i < list.length; i++) {
      const c = list[i];
      const dx = sim.x - c.x;
      const dz = sim.z - c.z;
      if (dx * dx + dz * dz < c.radius * c.radius) {
        this.checkpoint = i;
        changed = true;
      }
    }
    if (this.phase === 'running' && s >= spec.finish) {
      this.phase = 'finished';
      changed = true;
    }
    return changed;
  }

  /** A pack taken from the water; true if it was there to take. */
  takePack(i: number): boolean {
    if (this.packs[i] !== PACK_AFLOAT) return false;
    this.packs[i] = PACK_ABOARD;
    return true;
  }

  get gatesClear(): number {
    return count(this.gates, GATE_CLEAR);
  }
  get gatesMissed(): number {
    return count(this.gates, GATE_MISSED);
  }
  get packsAboard(): number {
    return count(this.packs, PACK_ABOARD);
  }

  result(): RunResult {
    const gatesTotal = this.gates.length;
    const total = this.clock + this.capsizes * CAPSIZE_PENALTY + (gatesTotal - this.gatesClear) * GATE_PENALTY;
    return {
      seconds: this.clock,
      gates: this.gatesClear,
      gatesTotal,
      packs: this.packsAboard,
      packsTotal: this.packs.length,
      capsizes: this.capsizes,
      total,
      medal: medalFor(this.river, total),
    };
  }
}

function count(list: readonly number[], value: number): number {
  let c = 0;
  for (let i = 0; i < list.length; i++) if (list[i] === value) c++;
  return c;
}

/** The medal a total time earns. Slower water in comfort mode allows for its pace. */
export function medalFor(river: River, total: number): Medal {
  const m = river.spec.medals;
  const k = river.spec.lake ? 1 : LEVEL_TIME[river.level] * (river.pace < 1 ? 1.2 : 1);
  return total <= m.gold * k ? 'gold' : total <= m.silver * k ? 'silver' : total <= m.bronze * k ? 'bronze' : 'none';
}

/** Minutes and seconds, as a clock shows them. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A run is kept, and raced against, per river, water level and canoe. */
export function runKey(river: string, level: WaterLevel, boat: BoatId): string {
  return `${river}.${level}.${boat}`;
}

/** Ghost samples a second. */
export const GHOST_HZ = 4;

/** The path of a run, to race against: x, z and heading, four times a second. */
export class GhostTrack {
  readonly points: number[] = [];

  record(clock: number, sim: CanoeSim): void {
    const due = Math.floor(clock * GHOST_HZ);
    // After a stall, fill the gap so the time stays right.
    while (this.points.length / 3 <= due) {
      this.points.push(Math.round(sim.x * 100) / 100, Math.round(sim.z * 100) / 100, Math.round(sim.heading * 1000) / 1000);
    }
  }

  clear(): void {
    this.points.length = 0;
  }
}

/** Where a ghost was at `clock` seconds; false once it has finished. */
export function ghostAt(points: readonly number[], clock: number, out: { x: number; z: number; heading: number }): boolean {
  const k = clock * GHOST_HZ;
  const i = Math.floor(k);
  if (i < 0 || (i + 1) * 3 + 2 >= points.length) return false;
  const t = k - i;
  const a = i * 3;
  // A capsize jumps back upstream: don't slide there.
  const jump = Math.abs(points[a + 3] - points[a]) + Math.abs(points[a + 4] - points[a + 1]) > 4;
  const w = jump ? 0 : t;
  out.x = points[a] + (points[a + 3] - points[a]) * w;
  out.z = points[a + 1] + (points[a + 4] - points[a + 1]) * w;
  out.heading = points[a + 2] + (points[a + 5] - points[a + 2]) * w;
  return true;
}
