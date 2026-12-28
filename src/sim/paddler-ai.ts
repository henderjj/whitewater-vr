/**
 * The computer paddler, for solo play and for the practice crewmate. It
 * takes the seat the player doesn't, paddles on the other side at the
 * player's pace, stops when they stop, and does its half of the jobs that
 * need two: leaning, getting off a rock, bailing and hauling a swimmer in.
 * Both going forward, it shapes its strokes to keep her straight however
 * hard the player pulls, and to bring her round to where they look or push
 * a thumbstick (src/sim/mate-aim.ts). It never chooses the way itself.
 * Engine-free.
 *
 * The pilot below it is different: it takes the whole canoe down a river by
 * itself, both paddles, to test that every river can be run and to show the
 * game off.
 */

import type { CanoeSim } from './canoe-sim.js';
import { otherSeat, type Seat } from './canoe.js';
import { createGuidance, type Guidance, MateAim, wrapAngle } from './mate-aim.js';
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
/** How long the player must steer before the computer joins in, s: hands wander sideways as a blade goes in and comes out. */
const STEER_SECONDS = 0.22;
/** How much of a stroke's work must be of one kind to call it that. */
const MOSTLY = 0.6;

/** Slant given to a stroke for each radian off the aim, and for each rad/s she is turning. */
const PER_ANGLE = 3.2;
const PER_SPIN = 4;
/** How quickly it learns the slant that evens out the player's strokes, per rad-second off, and the most it learns. */
const LEARN = 1.6;
const LEARN_MOST = 1.2;
const LEARN_WITHIN = 0.45;
/**
 * How far past the aim to point for each radian she travels off it, and the most, rad; not when she is slow, or going
 * another way altogether.
 */
const PER_DRIFT = 0.6;
const PAST_MOST = 0.35;
const DRIFT_SPEED = 0.6;
const DRIFT_WIDEST = 1.2;
/** Further off the aim than this it gives up the forward stroke for a draw or a pry, and goes back to it below the second, rad. */
const TURN_FROM = 0.42;
const TURN_TO = 0.2;

/** The most it slants a stroke: as far out as a draw reaches. */
const SKEW_MOST = 1.15;

/** Slower than this with something solid beside it, it shoves off rather than paddling on, m/s; and it goes on for this long, s. */
const STUCK_SPEED = 0.45;
const SHOVE_SECONDS = 1.6;
/** How long after the player shoves off something it still helps, s. */
const HELP_SECONDS = 0.7;

type Judged = 'forward' | 'back' | 'draw' | 'pry';
const JUDGED: readonly Judged[] = ['forward', 'back', 'draw', 'pry'];

const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

export class ComputerPaddler {
  readonly arm: StrokeArm;
  /** Where the player wants to go: whoever owns this paddler fills it in each frame. */
  readonly guide: Guidance = createGuidance();
  readonly aim = new MateAim();
  /** The head's offset right of the centre line, m. */
  lean = 0;
  /** Where its head is turned from the bow, right positive, rad: towards the aim. */
  look = 0;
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
  /** Shoving off a rock or a bank: for how much longer, s, and on which side. */
  private shovingFor = 0;
  private shoveSide: Side = 'left';
  /** What the player's present stroke has done so far, strength by seconds. */
  private readonly work: Record<Judged, number> = { forward: 0, back: 0, draw: 0, pry: 0 };
  /** The slant learnt to even out the player's strokes, in turning to the right. */
  private evening = 0;
  private backing = false;
  /** The stroke it is turning her hard with, if it is. */
  private turning: 'draw' | 'pry' | null = null;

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
    if (blade.strokes < this.lastStrokes) {
      this.lastStrokes = blade.strokes;
      this.evening = 0;
    }
    if (blade.strokes !== this.lastStrokes) {
      if (this.sincePartner < MAX_PERIOD * 1.3) {
        this.partnerPeriod += (Math.max(MIN_PERIOD, Math.min(MAX_PERIOD, this.sincePartner)) - this.partnerPeriod) * 0.5;
      }
      this.lastStrokes = blade.strokes;
      this.sincePartner = 0;
      for (const kind of JUDGED) this.work[kind] = 0;
      if (arm.phase > 0.45) arm.catchNow();
    }
    this.judge(sim, dt);
    const partnerSide: Side = blade.x < 0 ? 'left' : 'right';
    const active = this.sincePartner < this.partnerPeriod * 1.35 || blade.under > 0;

    const swamped = this.bailing ? sim.water > BAIL_TO : sim.water > BAIL_FROM;
    this.bailing = swamped && sim.pinned < 0 && sim.overboard === null;
    this.overboardFor = sim.overboard === otherSeat(this.seat) ? this.overboardFor + dt : 0;
    this.pulling = this.overboardFor > 1.5;

    let kind: ScriptKind = 'rest';
    let guiding = false;
    // Looking over a shoulder while backing up is not asking to turn round: back off straight.
    const backing = this.partnerKind === 'back';
    if (backing && !this.backing) this.aim.hold(sim.heading);
    this.backing = backing;
    this.aim.update(this.guide, sim.heading, dt, !backing);
    if (this.pulling || this.bailing) {
      kind = 'rest';
    } else if (sim.pinned >= 0) {
      // Shove off the rock when the player does.
      arm.side = sim.pinSide > 0 ? 'right' : 'left';
      kind = partner.blade.idle < 1.2 ? 'pry' : 'hold';
    } else if (this.shoving(sim, active, dt)) {
      arm.side = this.shoveSide;
      kind = 'pry';
    } else if (blade.sinceShove < HELP_SECONDS) {
      kind = this.help(blade.awayX, blade.awayZ);
    } else if (active) {
      if (blade.x !== 0 && blade.under > 0) arm.side = other(partnerSide);
      if (this.partnerKind === 'rudder') kind = 'forward';
      else if (this.partnerKind !== 'none') kind = this.partnerKind;
      guiding = this.partnerKind === 'forward' || this.partnerKind === 'back';
    } else if (this.aim.called) {
      // Told to turn while the player rests.
      kind = 'forward';
      guiding = true;
    }
    if (guiding) {
      kind = this.guideStroke(sim, kind, active, dt);
    } else {
      // The player is steering, or nobody is paddling: wherever she points then is where to carry on.
      if (!this.aim.called) this.aim.heading = sim.heading;
      arm.skew = 0;
      this.turning = null;
    }
    arm.kind = kind;
    arm.period = this.partnerPeriod;

    const off = guiding ? wrapAngle(this.aim.heading - sim.heading) : 0;
    this.look += (clamp(off, 0.9) - this.look) * Math.min(1, dt * 4);
    // Lean with the player and against the roll, half a beat late, as a person would.
    const target = sim.pinned >= 0 ? sim.pinSide * 0.26 : clamp(-sim.roll * 1.7 + partner.lean * 0.25, 0.24);
    this.lean += (target - this.lean) * Math.min(1, dt * 3.5);
    arm.update(dt, this.lean);
  }

  /** Slow, with a rock or the bank beside it while the player is trying to get on: time to shove its end off. */
  private shoving(sim: CanoeSim, active: boolean, dt: number): boolean {
    this.shovingFor -= dt;
    if (!active) {
      this.shovingFor = 0;
    } else if (this.shovingFor <= 0 && sim.speed < STUCK_SPEED) {
      const side = sim.solidBeside(this.seat);
      if (side !== 0) {
        this.shoveSide = side < 0 ? 'left' : 'right';
        this.shovingFor = SHOVE_SECONDS;
      }
    }
    return this.shovingFor > 0;
  }

  /** The player is shoving her off something: move this end the same way. */
  private help(awayX: number, awayZ: number): ScriptKind {
    if (Math.abs(awayZ) > Math.abs(awayX) * 1.5) return awayZ < 0 ? 'forward' : 'back';
    this.arm.side = awayX < 0 ? 'left' : 'right';
    return 'draw';
  }

  /** What the player's stroke is for: the kind that has done most of its work. */
  private judge(sim: CanoeSim, dt: number): void {
    const { blade } = sim.crew[otherSeat(this.seat)];
    // Every stroke stops for a moment as it goes in and comes out: only a blade kept still is braking.
    this.seenFor = blade.kind === this.seen ? this.seenFor + dt : 0;
    this.seen = blade.kind;
    if (blade.under <= 0.2 || blade.strength <= 0.2) return;
    if (blade.kind === 'hold' || blade.kind === 'rudder') {
      if (this.seenFor > (blade.kind === 'hold' ? HOLD_SECONDS : 0.06)) this.partnerKind = blade.kind;
      return;
    }
    if (blade.kind === 'none') return;
    const { work } = this;
    work[blade.kind] += blade.strength * dt;
    const all = work.forward + work.back + work.draw + work.pry;
    const steering = blade.kind === 'draw' || blade.kind === 'pry';
    if (this.seenFor > (steering ? STEER_SECONDS : 0.06) && work[blade.kind] > MOSTLY * all) this.partnerKind = blade.kind;
  }

  /** Shape a forward or back stroke to bring her onto the aim and keep her there. */
  private guideStroke(sim: CanoeSim, going: ScriptKind, moving: boolean, dt: number): ScriptKind {
    const { arm, aim } = this;
    // Going sideways with the current or the last turn, she points a little past the aim, so that she travels to it.
    const adrift = sim.speed > DRIFT_SPEED && going === 'forward' ? wrapAngle(aim.heading - Math.atan2(sim.vx, -sim.vz)) : 0;
    const past = Math.abs(adrift) < DRIFT_WIDEST ? clamp(adrift * PER_DRIFT, PAST_MOST) : 0;
    const off = wrapAngle(aim.heading - sim.heading) + past;
    // Already coming round to the aim is nothing to learn from.
    const closing = off * sim.spin > 0 && Math.abs(sim.spin) > 0.02;
    if (moving && !closing && Math.abs(off) < LEARN_WITHIN) this.evening = clamp(this.evening + off * LEARN * dt, LEARN_MOST);
    const right = off * PER_ANGLE - sim.spin * PER_SPIN + this.evening;
    // Pushing the blade out moves this end of the canoe the other way; the stern goes left to turn her right.
    const out = (arm.side === 'right' ? -1 : 1) * (this.seat === 'bow' ? 1 : -1);
    arm.skew = clamp(right * out, SKEW_MOST);
    // A stroke once begun is finished.
    if (!arm.pulling) {
      // Sitting so far back, a stern draw turns her less than a wide sweep that pulls in at the end.
      const sweep = moving && this.seat === 'stern' && off * out < 0;
      const far = !sweep && Math.abs(off) > (this.turning ? TURN_TO : TURN_FROM);
      this.turning = far || !moving ? (off * out > 0 ? 'pry' : 'draw') : null;
    }
    return this.turning ?? going;
  }
}

const clamp = (v: number, most: number): number => (v > most ? most : v < -most ? -most : v);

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
    const want = wrapAngle(aim - sim.heading) - sim.spin * 0.7;
    // Which way she is really going, current and all.
    const drift = sim.speed > 0.4 ? wrapAngle(aim - Math.atan2(sim.vx, -sim.vz)) : 0;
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
