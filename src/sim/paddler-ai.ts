/**
 * The computer paddler, for solo play and for the practice crewmate. It
 * takes the seat the player doesn't, paddles on the other side at the
 * player's pace, stops when they stop, and does its half of the jobs that
 * need two: leaning, getting off a rock, bailing and hauling a swimmer in.
 * It never steers for the player. Engine-free.
 *
 * The pilot below it is different: it takes the whole canoe down a river by
 * itself, both paddles, to test that every river can be run and to show the
 * game off.
 */

import type { CanoeSim } from './canoe-sim.js';
import { otherSeat, type Seat } from './canoe.js';
import type { Side, StrokeKind } from './paddle.js';
import { createWater, type River, wakeLength } from './river.js';
import { EASY_PERIOD, type ScriptKind, StrokeArm } from './stroke-script.js';

/** The slowest and quickest strokes it will keep time with, s. */
const MIN_PERIOD = 1.1;
const MAX_PERIOD = 2.8;
/** Water aboard that makes it stop to bail, and to pick the paddle up again, litres. */
const BAIL_FROM = 62;
const BAIL_TO = 18;
/** Litres a second it bails. */
export const BAIL_RATE = 6.5;

/** How long the player's blade must be kept still before the computer brakes too, s. */
const HOLD_SECONDS = 0.45;

const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

export class ComputerPaddler {
  readonly arm: StrokeArm;
  /** The head's offset right of the centre line, m. */
  lean = 0;
  bailing = false;
  /** Hauling the player back in. */
  pulling = false;
  private sincePartner = 99;
  private partnerPeriod = EASY_PERIOD;
  private partnerKind: StrokeKind = 'none';
  private seen: StrokeKind = 'none';
  private seenFor = 0;
  private lastStrokes = 0;
  private overboardFor = 0;

  constructor(readonly seat: Seat) {
    this.arm = new StrokeArm(seat);
  }

  update(sim: CanoeSim, dt: number): void {
    const partner = sim.crew[otherSeat(this.seat)];
    const blade = partner.blade;
    const arm = this.arm;
    this.sincePartner += dt;
    // Keep time with the player: note each stroke as it lands, and copy what it does once that is clear.
    // A new run starts the count again: that is not a stroke.
    if (blade.strokes < this.lastStrokes) this.lastStrokes = blade.strokes;
    if (blade.strokes !== this.lastStrokes) {
      if (this.sincePartner < MAX_PERIOD * 1.3) {
        this.partnerPeriod += (Math.max(MIN_PERIOD, Math.min(MAX_PERIOD, this.sincePartner)) - this.partnerPeriod) * 0.5;
      }
      this.lastStrokes = blade.strokes;
      this.sincePartner = 0;
      if (arm.phase > 0.45) arm.catchNow();
    }
    // Every stroke stops for a moment as it goes in and comes out: only a blade kept still is braking.
    this.seenFor = blade.kind === this.seen ? this.seenFor + dt : 0;
    this.seen = blade.kind;
    const clear = blade.kind === 'hold' ? HOLD_SECONDS : 0.06;
    if (blade.under > 0.2 && blade.strength > 0.2 && this.seenFor > clear) this.partnerKind = blade.kind;
    const partnerSide: Side = blade.x < 0 ? 'left' : 'right';
    const active = this.sincePartner < this.partnerPeriod * 1.35 || blade.under > 0;

    const swamped = this.bailing ? sim.water > BAIL_TO : sim.water > BAIL_FROM;
    this.bailing = swamped && sim.pinned < 0 && sim.overboard === null;
    this.overboardFor = sim.overboard === otherSeat(this.seat) ? this.overboardFor + dt : 0;
    this.pulling = this.overboardFor > 1.5;

    let kind: ScriptKind = 'rest';
    if (this.pulling || this.bailing) {
      kind = 'rest';
    } else if (sim.pinned >= 0) {
      // Shove off the rock when the player does.
      arm.side = sim.pinSide > 0 ? 'right' : 'left';
      kind = partner.blade.idle < 1.2 ? 'pry' : 'hold';
    } else if (active) {
      if (blade.x !== 0 && blade.under > 0) arm.side = other(partnerSide);
      if (this.partnerKind === 'rudder') kind = 'forward';
      else if (this.partnerKind !== 'none') kind = this.partnerKind;
    }
    arm.kind = kind;
    arm.period = this.partnerPeriod;

    // Lean with the player and against the roll, half a beat late, as a person would.
    const target = sim.pinned >= 0 ? sim.pinSide * 0.26 : clamp(-sim.roll * 1.7 + partner.lean * 0.25, 0.24);
    this.lean += (target - this.lean) * Math.min(1, dt * 3.5);
    arm.update(dt, this.lean);
  }
}

const clamp = (v: number, most: number): number => (v > most ? most : v < -most ? -most : v);

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * A good line down the river: the offset from the centre at each metre,
 * through every gate and clear of rocks, holes and trees. Found by looking
 * at every way across a grid (dynamic programming), once per river.
 */
export function planLine(river: River): Float32Array {
  const STEP = 2;
  const CELL = 0.5;
  const rows = Math.floor(river.length / STEP) + 1;
  let widest = 0;
  for (let i = 0; i <= river.length; i++) widest = Math.max(widest, river.half[i]);
  const cols = 2 * Math.ceil(widest / CELL) + 1;
  const mid = (cols - 1) / 2;
  const cost = new Float32Array(rows * cols);
  const water = createWater();
  for (let r = 0; r < rows; r++) {
    const s = r * STEP;
    const half = river.halfAt(s);
    for (let c = 0; c < cols; c++) {
      const n = (c - mid) * CELL;
      const edge = half - 1.3 - Math.abs(n);
      let k = edge < 0 ? 60 - edge * 60 : 0.012 * n * n;
      river.sampleAt(s, n, water);
      k += water.eddy * 3 + water.hole * 25 + water.rough * 1.2;
      for (const f of river.spec.features) {
        if (f.kind === 'rock' && f.top - river.rise > -0.35) {
          const a = s - f.s;
          if (a > -4 - f.r && a < Math.max(f.r + 2.5, wakeLength(f.r) * 0.4)) {
            const gap = Math.abs(n - f.n) - f.r;
            if (gap < 1.5) k += 90 * (1.5 - gap);
            else if (gap < 2.4) k += 3 * (2.4 - gap);
          }
        } else if (f.kind === 'strainer' && Math.abs(s - f.s) < 9) {
          const gap = half - f.side * n - f.reach;
          if (gap < 2.4) k += 80 * (2.4 - gap);
        }
      }
      for (const g of river.spec.gates) {
        if (Math.abs(s - g.s) <= 2.5) k += 30 * Math.max(0, Math.abs(n - g.n) - 0.2);
      }
      cost[r * cols + c] = k;
    }
  }
  const best = new Float32Array(rows * cols).fill(Infinity);
  const from = new Int16Array(rows * cols);
  for (let c = 0; c < cols; c++) best[c] = cost[c];
  for (let r = 1; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (let d = -2; d <= 2; d++) {
        const p = c + d;
        if (p < 0 || p >= cols) continue;
        const v = best[(r - 1) * cols + p] + cost[r * cols + c] + d * d * 1.1;
        if (v < best[r * cols + c]) {
          best[r * cols + c] = v;
          from[r * cols + c] = p;
        }
      }
    }
  }
  let c = 0;
  for (let k = 1; k < cols; k++) if (best[(rows - 1) * cols + k] < best[(rows - 1) * cols + c]) c = k;
  const path = new Float32Array(rows);
  for (let r = rows - 1; r >= 0; r--) {
    path[r] = (c - mid) * CELL;
    c = from[r * cols + c];
  }
  const line = new Float32Array(river.length + 1);
  for (let i = 0; i <= river.length; i++) {
    const a = Math.min(rows - 1, Math.floor(i / STEP));
    const b = Math.min(rows - 1, a + 1);
    const t = (i - a * STEP) / STEP;
    line[i] = path[a] + (path[b] - path[a]) * t;
  }
  return line;
}

/** Takes the whole canoe down the river, both paddles. */
export class Pilot {
  readonly arms: Record<Seat, StrokeArm> = { bow: new StrokeArm('bow'), stern: new StrokeArm('stern') };
  readonly leans: Record<Seat, number> = { bow: 0, stern: 0 };
  private readonly line: Float32Array;
  private readonly at = { x: 0, z: 0 };

  constructor(readonly river: River) {
    this.line = planLine(river);
    this.arms.bow.side = 'right';
    this.arms.stern.side = 'left';
    this.arms.stern.phase = this.arms.bow.phase;
  }

  update(sim: CanoeSim, dt: number): void {
    const ahead = Math.min(this.river.length, Math.max(0, sim.s + 4 + sim.speed * 1.1));
    this.river.toWorld(ahead, this.line[Math.round(ahead)], this.at);
    const dx = this.at.x - sim.x;
    const dz = this.at.z - sim.z;
    const aim = Math.atan2(dx, -dz);
    const want = wrap(aim - sim.heading) - sim.spin * 0.7;
    // Which way she is really going, current and all.
    const drift = sim.speed > 0.4 ? wrap(aim - Math.atan2(sim.vx, -sim.vz)) : 0;
    const { bow, stern } = this.arms;
    // The bow paddles on the right and the stern on the left throughout. Two draws turn her right and two prys left;
    // a draw with a pry slides her sideways.
    if (sim.pinned >= 0) {
      bow.side = stern.side = sim.pinSide > 0 ? 'right' : 'left';
      bow.kind = stern.kind = 'pry';
    } else {
      bow.side = 'right';
      stern.side = 'left';
      if (Math.abs(want) > 0.26) {
        bow.kind = stern.kind = want > 0 ? 'draw' : 'pry';
      } else if (Math.abs(drift) > 0.09 && Math.abs(want + drift) > 0.1) {
        bow.kind = drift > 0 ? 'draw' : 'pry';
        stern.kind = drift > 0 ? 'pry' : 'draw';
      } else {
        bow.kind = stern.kind = 'forward';
        if (Math.abs(want) > 0.12) stern.kind = want > 0 ? 'draw' : 'pry';
      }
    }
    for (const seat of ['bow', 'stern'] as const) {
      const target = sim.pinned >= 0 ? sim.pinSide * 0.26 : clamp(-sim.roll * 1.7, 0.24);
      this.leans[seat] += (target - this.leans[seat]) * Math.min(1, dt * 3.5);
      this.arms[seat].period = 1.45;
      this.arms[seat].update(dt, this.leans[seat]);
    }
  }
}
