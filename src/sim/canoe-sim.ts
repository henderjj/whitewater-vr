/**
 * The canoe on the river: a small purpose-written simulation, no physics
 * engine. Position, heading, balance and the water aboard, pushed by the
 * blades, the current and the rocks. The host runs it as the truth; the
 * guest runs the same steps to feel its own strokes at once and is eased
 * towards the host (src/sim/reconcile.ts). Allocates nothing in `step`.
 *
 * Heading 0 faces -Z in the river's space and grows turning right. Forces
 * and slips are worked out in canoe space (src/sim/canoe.ts).
 */

import { type BoatSpec, BOATS, SEAT_Z, type Seat } from './canoe.js';
import { Blade, createPaddle, type PaddleState } from './paddle.js';
import { createWater, type River } from './river.js';

/** Canoe, two paddlers and gear, kg. */
const DRY_MASS = 235;
/** Resistance to turning, kg·m². */
const INERTIA = 330;
/** Along the hull, where the current is felt, m. */
const STRIPS = [-2.0, -1.0, 0, 1.0, 2.0] as const;
/** The hull as circles, for rocks: place along it and radius, m. */
const HULL = [
  [-2.15, 0.2],
  [-1.1, 0.38],
  [0, 0.44],
  [1.1, 0.38],
  [2.15, 0.2],
] as const;
/** Spinning is held to this in normal play and in comfort mode, rad/s. */
export const MAX_SPIN = (45 * Math.PI) / 180;
export const MAX_SPIN_COMFORT = (25 * Math.PI) / 180;
/** Leant further than this for `TIP_SECONDS`, the canoe goes over, rad. */
export const TIP_ANGLE = 0.21;
export const TIP_SECONDS = 1;
/** Water aboard that swamps her, litres. */
export const WATER_FULL = 160;
/** Roll restoring torque, N·m per rad. */
const STIFFNESS = 900;
const ROLL_INERTIA = 60;
/** Torque from one paddler's head moving a metre off the centre line, N·m. */
const LEAN_TORQUE = 260;
/** Head offsets smaller than this are just sitting, and larger ones don't count for more, m. */
const LEAN_DEAD = 0.04;
const LEAN_MAX = 0.4;
/** Hits harder than this can throw a paddler out, m/s. */
const THROW_SPEED = 2.4;
const THROW_COOLDOWN = 25;
/** Held broadside on a rock this long, she is pinned, s. */
const PIN_SECONDS = 1.1;
/** Both leaning and both pushing for this long gets her off, s. */
const FREE_SECONDS = 1.4;

export interface Paddler {
  paddle: PaddleState;
  blade: Blade;
  /** The head's distance right of the centre line, m. */
  lean: number;
  aboard: boolean;
}

export function createPaddler(seat: Seat): Paddler {
  return { paddle: createPaddle(seat), blade: new Blade(), lean: 0, aboard: true };
}

/** What happened in the last step, for the rules, the sound and the buzz. */
export interface Happenings {
  /** Hardest hit, m/s (0 for none), and where on the canoe, m along it. */
  hit: number;
  hitAt: number;
  capsized: '' | 'tipped' | 'swamped';
  /** A paddler was thrown out. */
  thrown: Seat | null;
  freed: boolean;
}

export class CanoeSim {
  x = 0;
  z = 0;
  heading = 0;
  vx = 0;
  vz = 0;
  spin = 0;
  /** Lean to the right, rad, and how fast it is changing. */
  roll = 0;
  rollRate = 0;
  /** Litres aboard. */
  water = 0;
  /** Seconds this canoe has been simulated: the waves' own rhythm. */
  time = 0;
  /** Seconds spent leant too far. */
  tipping = 0;
  /** Where the surface carries her: height and bow-up pitch, eased. */
  y = 0;
  pitch = 0;
  /** Pinned: which obstacle (index), or -1. */
  pinned = -1;
  freeing = 0;
  /** Right (+1) or left (-1): the side the rock she is pinned on lies. */
  pinSide = 0;
  /** Who is in the water, holding the gunwale, on which side, and how far they are hauled in (0 to 1). */
  overboard: Seat | null = null;
  overboardSide: -1 | 1 = 1;
  haul = 0;

  readonly crew: Record<Seat, Paddler> = { bow: createPaddler('bow'), stern: createPaddler('stern') };
  boat: BoatSpec = BOATS.steady;
  maxSpin = MAX_SPIN;
  /** The water under the middle of the canoe. */
  readonly here = createWater();
  /** Going through the water, canoe space, m/s (forward is negative z). */
  slipX = 0;
  slipZ = 0;
  readonly happened: Happenings = { hit: 0, hitAt: 0, capsized: '', thrown: null, freed: false };
  /** Station and offset of the canoe's middle on the river. */
  s = 0;
  n = 0;

  private hint = -1;
  private readonly w = createWater();
  private press = 0;
  private pressOn = -1;
  private grace = 0;
  private throwWait = 5;

  constructor(public river: River) {}

  /** Put her down still and dry at a point on the river. */
  reset(x: number, z: number, heading: number): void {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.vx = this.vz = this.spin = 0;
    this.roll = this.rollRate = this.water = this.tipping = 0;
    this.pinned = -1;
    this.freeing = this.press = 0;
    this.overboard = null;
    this.haul = 0;
    this.hint = -1;
    this.grace = 2;
    this.throwWait = 5;
    this.hint = this.river.sample(x, z, -1, this.here);
    this.s = this.river.loc.s;
    this.n = this.river.loc.n;
    this.y = this.here.y;
    this.pitch = 0;
  }

  get speed(): number {
    return Math.sqrt(this.vx * this.vx + this.vz * this.vz);
  }

  /** Move on by `dt` seconds, in steps no longer than 1/80 s. `rules`: this copy decides capsizes, pins and falls (the host). */
  advance(dt: number, rules: boolean): void {
    const h = this.happened;
    h.hit = 0;
    h.capsized = '';
    h.thrown = null;
    h.freed = false;
    const steps = Math.max(1, Math.ceil(dt * 80));
    for (let i = 0; i < steps; i++) this.step(dt / steps, rules);
  }

  private step(dt: number, rules: boolean): void {
    const river = this.river;
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    this.time = (this.time + dt) % 600;
    this.grace = Math.max(0, this.grace - dt);
    this.throwWait = Math.max(0, this.throwWait - dt);
    const mass = DRY_MASS + this.water;
    // Her velocity over the ground, canoe space.
    const ux = this.vx * cos + this.vz * sin;
    const uz = -this.vx * sin + this.vz * cos;
    let fx = 0;
    let fz = 0;
    let torque = 0;
    let across = 0;
    let slipZ = 0;
    let bowY = 0;
    let sternY = 0;
    let rough = 0;
    let bankPush = 0;
    let bankTorque = 0;
    for (let i = 0; i < STRIPS.length; i++) {
      const lz = STRIPS[i];
      const w = i === 2 ? this.here : this.w;
      const at = river.sample(this.x - lz * sin, this.z + lz * cos, this.hint, w);
      if (i === 2) {
        this.hint = at;
        this.s = river.loc.s;
        this.n = river.loc.n;
      }
      const wx = w.vx * cos + w.vz * sin;
      const wz = -w.vx * sin + w.vz * cos;
      // Strip velocity through the water: turning right swings the bow right.
      const sx = ux - this.spin * lz - wx;
      const sz = uz - wz;
      const side = -(24 * sx + 62 * sx * Math.abs(sx)) * this.boat.tracking;
      fx += side;
      torque -= lz * side;
      fz -= (1.7 * sz + 2.9 * sz * Math.abs(sz)) * this.boat.drag * (1 + this.water / 200);
      across += sx / STRIPS.length;
      slipZ += sz / STRIPS.length;
      rough = Math.max(rough, w.rough);
      if (i === 0) bowY = w.y;
      if (i === 4) sternY = w.y;
      // The banks: shelving stones that slow and turn her back.
      const n = river.loc.n;
      const over = Math.abs(n) - (river.half[at] - 0.45);
      if (over > 0) {
        const inward = n > 0 ? -1 : 1;
        // Right of downstream, in canoe space.
        const rx = -river.tz[at] * cos + river.tx[at] * sin;
        const push = inward * Math.min(1.2, over) * 520 * rx;
        bankPush += push;
        bankTorque -= lz * push;
        const rz = river.tz[at] * sin + river.tx[at] * cos;
        fz += inward * Math.min(1.2, over) * 520 * rz - uz * 25;
        fx -= ux * 40;
      }
    }
    this.slipX = across;
    this.slipZ = slipZ;
    fx += bankPush;
    torque += bankTorque;

    // The blades.
    let pushing = 0;
    let leaning = 0;
    let hands = 0;
    for (let k = 0; k < 2; k++) {
      const seat: Seat = k === 0 ? 'bow' : 'stern';
      const p = this.crew[seat];
      p.aboard = this.overboard !== seat;
      const blade = p.blade;
      if (p.aboard) {
        blade.update(p.paddle, seat, across - this.spin * blade.z, slipZ + this.spin * blade.x, dt);
        this.fend(blade, p.paddle, sin, cos);
        fx += blade.fx;
        fz += blade.fz;
        // The stern's strokes turn her a little more, as they do; spare turning from plain forward strokes keeps her steerable.
        const turn = -blade.z * blade.fx + blade.x * blade.fz * (blade.kind === 'forward' ? 0.75 : 1.2);
        torque += turn;
        leaning += clampLean(p.lean);
        hands++;
        if (blade.idle < 0.9) pushing++;
      } else {
        blade.under = 0;
        blade.kind = 'none';
        // Hanging on the gunwale.
        leaning += this.overboardSide * 0.12;
      }
    }

    // Balance: she rolls with the crew's heads, the current catching her upstream edge, and the waves.
    const sideSlope = this.sideSlope(cos, sin);
    const grip = this.pinned >= 0 ? 0.35 : 1;
    const rollTorque =
      LEAN_TORQUE * leaning +
      78 * across * Math.abs(across) * grip +
      rough * rough * 125 * Math.sin(this.time * 2.3 + Math.sin(this.time * 0.9)) +
      sideSlope * 420 +
      this.here.hole * 150 * Math.sin(this.time * 1.9);
    const stiffness = STIFFNESS * this.boat.stability * (1 - 0.45 * Math.min(1, this.water / WATER_FULL));
    this.rollRate += ((rollTorque - stiffness * this.roll) / ROLL_INERTIA - this.rollRate * 4.2) * dt;
    this.roll += this.rollRate * dt;
    if (this.roll > 0.4) this.roll = 0.4;
    else if (this.roll < -0.4) this.roll = -0.4;

    // Water aboard: over the side when she leans hard, and off the tops of waves.
    const lean = Math.abs(this.roll);
    const beam = Math.min(1, Math.abs(across) * 0.7 + 0.35);
    let filling = lean > 0.15 ? (lean - 0.15) * 90 : 0;
    if (rough > 0.4) filling += (rough - 0.4) * 5.5 * beam;
    if (this.pinned >= 0) filling += river.obstacles[this.pinned]?.strainer ? 9 : 3.5;
    this.water = Math.min(WATER_FULL, this.water + filling * dt);

    if (this.pinned >= 0) {
      this.vx = this.vz = this.spin = 0;
      if (rules) this.workFree(leaning / Math.max(1, hands), pushing >= hands && hands > 0, dt, sin, cos);
    } else {
      const ax = fx / mass;
      const az = fz / mass;
      this.vx += (ax * cos - az * sin) * dt;
      this.vz += (ax * sin + az * cos) * dt;
      this.spin += (torque / (INERTIA + this.water * 1.2)) * dt;
      // A spin past the comfortable limit is eased back quickly rather than cut.
      const past = Math.abs(this.spin) - this.maxSpin;
      if (past > 0) this.spin -= Math.sign(this.spin) * past * Math.min(1, dt * 25);
      this.x += this.vx * dt;
      this.z += this.vz * dt;
      this.heading += this.spin * dt;
      this.collide(dt, rules);
    }
    const k = Math.min(1, dt * 5);
    this.y += ((bowY + sternY + this.here.y * 2) / 4 - this.y) * k;
    this.pitch += ((bowY - sternY) / 4 - this.pitch) * k;

    if (rules) {
      this.tipping = lean > TIP_ANGLE ? this.tipping + dt : Math.max(0, this.tipping - dt * 1.5);
      if (this.tipping > TIP_SECONDS) this.happened.capsized = 'tipped';
      else if (this.water >= WATER_FULL) this.happened.capsized = 'swamped';
      if (this.here.hole > 0.75 && lean > 0.15 && this.pinned < 0) this.throwOut(this.roll > 0 ? 1 : -1, 'bow');
    }
  }

  /** The surface's slope across the hull, down to the right positive. */
  private sideSlope(cos: number, sin: number): number {
    const w = this.w;
    this.river.sample(this.x + 0.5 * cos, this.z + 0.5 * sin, this.hint, w);
    const right = w.y;
    this.river.sample(this.x - 0.5 * cos, this.z - 0.5 * sin, this.hint, w);
    return w.y - right;
  }

  /** A blade planted on a rock shoves the canoe off it. */
  private fend(blade: Blade, paddle: PaddleState, sin: number, cos: number): void {
    if (!paddle.held) return;
    const bx = this.x + blade.x * cos - blade.z * sin;
    const bz = this.z + blade.x * sin + blade.z * cos;
    const list = this.river.obstacles;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const dx = bx - o.x;
      if (dx > 3 || dx < -3) continue;
      const dz = bz - o.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > o.r + 0.08 || d < 1e-3) continue;
      // Away from the rock, towards the canoe.
      const ax = this.x - o.x;
      const az = this.z - o.z;
      const a = Math.sqrt(ax * ax + az * az) || 1;
      const push = 150 * paddle.power;
      blade.fx += ((ax * cos + az * sin) / a) * push;
      blade.fz += ((-ax * sin + az * cos) / a) * push;
      blade.strength = 1;
      blade.idle = 0;
      return;
    }
  }

  private collide(dt: number, rules: boolean): void {
    const list = this.river.obstacles;
    let touching = -1;
    let touchX = 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const ox = o.x - this.x;
      const oz = o.z - this.z;
      const reach = o.r + 2.4;
      if (ox > reach || ox < -reach || oz > reach || oz < -reach) continue;
      for (let c = 0; c < HULL.length; c++) {
        const lz = HULL[c][0];
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        const cx = this.x - lz * sin;
        const cz = this.z + lz * cos;
        let nx = cx - o.x;
        let nz = cz - o.z;
        const d = Math.sqrt(nx * nx + nz * nz) || 1e-3;
        const into = o.r + HULL[c][1] - d;
        if (into <= 0) continue;
        nx /= d;
        nz /= d;
        this.x += nx * into;
        this.z += nz * into;
        // The touching point's velocity: hers plus the turn.
        const px = this.vx - this.spin * lz * cos;
        const pz = this.vz - this.spin * lz * sin;
        const vn = px * nx + pz * nz;
        // In canoe space, for the turn it gives.
        const lx = nx * cos + nz * sin;
        const arm = -lz * lx;
        if (vn < 0) {
          const mass = DRY_MASS + this.water;
          const j = (-1.15 * vn) / (1 / mass + (arm * arm) / INERTIA);
          this.vx += (nx * j) / mass;
          this.vz += (nz * j) / mass;
          this.spin += (arm * j) / INERTIA;
          // Stone grips a little; branches grip hard.
          const drag = Math.min(1, dt * (o.strainer ? 9 : 1.2));
          this.vx -= this.vx * drag;
          this.vz -= this.vz * drag;
          if (-vn > this.happened.hit) {
            this.happened.hit = -vn;
            this.happened.hitAt = lz;
          }
          // A knock on the side rolls her towards the rock.
          this.rollRate -= lx * vn * -0.16;
          if (rules && -vn > THROW_SPEED) this.throwOut(lx > 0 ? 1 : -1, lz <= 0 ? 'bow' : 'stern');
        }
        touching = i;
        touchX = -lx;
      }
    }
    if (!rules) return;
    // Held side-on against something by a strong current: pinned.
    const flow = Math.sqrt(this.here.vx * this.here.vx + this.here.vz * this.here.vz);
    if (touching >= 0 && this.grace <= 0) {
      const strainer = list[touching].strainer;
      const sideOn = Math.abs(this.slipX) > Math.abs(this.slipZ) * 1.1;
      if ((strainer || (sideOn && flow > 0.9)) && this.speed < 0.45) {
        this.press = this.pressOn === touching || strainer ? this.press + dt : dt;
        this.pressOn = touching;
      }
      if (this.press > (strainer ? 0.5 : PIN_SECONDS)) {
        this.pinned = touching;
        this.pinSide = touchX >= 0 ? 1 : -1;
        this.freeing = 0;
        this.press = 0;
      }
    } else {
      this.press = Math.max(0, this.press - dt * 0.5);
    }
  }

  /** Pinned: leaning to the rock lifts the upstream edge, and both paddles shove her round it. */
  private workFree(lean: number, pushing: boolean, dt: number, sin: number, cos: number): void {
    if (lean * this.pinSide > 0.06 && pushing) this.freeing += dt / FREE_SECONDS;
    else this.freeing = Math.max(0, this.freeing - dt * 0.25);
    if (this.freeing < 1) return;
    const o = this.river.obstacles[this.pinned];
    this.pinned = -1;
    this.freeing = 0;
    this.grace = 4;
    this.happened.freed = true;
    if (!o) return;
    // Off it, and round whichever end is nearer: ahead if the rock is behind her middle.
    const dx = this.x - o.x;
    const dz = this.z - o.z;
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    const along = -dx * sin + dz * cos <= 0 ? 1 : -1;
    this.vx = (dx / d) * 0.9 + sin * along * 1.3;
    this.vz = (dz / d) * 0.9 - cos * along * 1.3;
    this.spin = 0;
    this.roll *= 0.3;
  }

  private throwOut(side: -1 | 1, seat: Seat): void {
    if (this.overboard !== null || this.throwWait > 0) return;
    this.overboard = seat;
    this.overboardSide = side;
    this.haul = 0;
    this.throwWait = THROW_COOLDOWN;
    this.happened.thrown = seat;
  }

  /** The crewmate has hold of the swimmer's hand and is pulling: `pulling` each frame, back aboard after about a second. */
  pullIn(pulling: boolean, dt: number): boolean {
    if (this.overboard === null) return false;
    this.haul = pulling ? this.haul + dt / 1.2 : Math.max(0, this.haul - dt * 0.5);
    if (this.haul < 1) return false;
    this.overboard = null;
    this.haul = 0;
    return true;
  }

  /** Where a canoe-space point is on the river. */
  toWorld(lx: number, lz: number, out: { x: number; z: number }): void {
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    out.x = this.x + lx * cos - lz * sin;
    out.z = this.z + lx * sin + lz * cos;
  }

  /** Where a river point is, seen from the canoe. */
  toCanoe(x: number, z: number, out: { x: number; z: number }): void {
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    const dx = x - this.x;
    const dz = z - this.z;
    out.x = dx * cos + dz * sin;
    out.z = -dx * sin + dz * cos;
  }

  seatZ(seat: Seat): number {
    return SEAT_Z[seat];
  }
}

/** A head offset as leaning: nothing for small sways, and no more past a good lean. */
export function clampLean(lean: number): number {
  const a = Math.abs(lean);
  if (a <= LEAN_DEAD) return 0;
  return Math.sign(lean) * (Math.min(a, LEAN_MAX) - LEAN_DEAD);
}

