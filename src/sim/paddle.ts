/**
 * The paddle: where it is from where the hands are, and the push its blade
 * gives the canoe. Engine-free. All positions are canoe space
 * (src/sim/canoe.ts).
 *
 * It is one rigid stick. The higher hand holds the T-grip and the lower one
 * sets which way the shaft points; if the real hands drift apart the paddle
 * keeps its length and the gloves stay on it. Lifting it over the boat and
 * raising the other hand swaps which is on top. Turning the top hand turns
 * the blade, as a T-grip does, and a paddle in one hand turns with that hand.
 * The canoe's sides are solid to it, up to a point (src/sim/hull-guard.ts).
 *
 * The water is forgiving on purpose: the game reads what a stroke is meant
 * to do (docs/paddling.md) and turns that into a force with a ceiling, so a
 * gentle, steady stroke does as much as a hard one. A real hand's blade must
 * also face the way it is pulled (`squareness`), unless the player turns
 * that off.
 */

import { SEAT_Z, type Seat, WATERLINE } from './canoe.js';
import { FIST_AXIS, FIST_FORWARD, type Quat, turnBack, turnBy } from './fist.js';
import { bladeInBoat, HullGuard } from './hull-guard.js';

/** Tip to grip, m. */
export const PADDLE_LENGTH = 1.45;
export const BLADE_LENGTH = 0.5;
/** Where the lower hand may sit along the shaft from the T-grip, m. */
export const LOWER_HAND_MIN = 0.3;
export const LOWER_HAND_MAX = 0.88;
/** The lower hand must rise this far above the other to become the top one, m. */
const SWAP_HEIGHT = 0.1;
/** Hands closer than this say nothing about which way the paddle points, m. */
const MIN_SPREAD = 0.15;
/** A lone fist this upright (the height of its unit axis) takes the shaft, thumb up; a flatter one takes the T-grip. */
const UPRIGHT = 0.6;
/** A hand pointing along the shaft says nothing about how the blade is turned: below this it is ignored, above the other it is all that counts. */
const TURN_FROM = 0.15;
const TURN_FULL = 0.45;
/** How much of a stroke's push one hand alone can give. */
export const ONE_HAND_POWER = 0.4;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** One paddler's paddle, as the simulation and the crewmate need to know it. */
export interface PaddleState {
  /** In the hands (one or both), rather than clipped to the gunwale. */
  held: boolean;
  /** 1 with both hands on it, less with one. */
  power: number;
  /** The T-grip's middle. */
  grip: Vec3;
  /** Unit vector from the grip towards the blade. */
  dir: Vec3;
  /** The blade's middle moving relative to the canoe, m/s. */
  vel: Vec3;
  /** Unit vector across the blade, along the T-grip. */
  wide: Vec3;
  /** Which way the blade faces counts: edge-on, it slips through the water. Scripted blades always face the right way, so theirs doesn't. */
  angled: boolean;
}

export function createPaddle(seat: Seat): PaddleState {
  const paddle: PaddleState = {
    held: false,
    power: 0,
    grip: { x: 0, y: 0, z: 0 },
    dir: { x: 0, y: -1, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    wide: { x: 1, y: 0, z: 0 },
    angled: false,
  };
  stowPaddle(paddle, seat);
  return paddle;
}

/** Clip the paddle along the right gunwale, where a free hand finds it. */
export function stowPaddle(p: PaddleState, seat: Seat): void {
  p.held = false;
  p.power = 0;
  p.angled = false;
  p.grip.x = 0.36;
  p.grip.y = 0.41;
  p.grip.z = SEAT_Z[seat] - 0.55 + PADDLE_LENGTH / 2;
  p.dir.x = seat === 'bow' ? -0.06 : 0.02;
  p.dir.y = 0;
  p.dir.z = -1;
  normalise(p.dir);
  p.vel.x = p.vel.y = p.vel.z = 0;
}

function normalise(v: Vec3): void {
  const l = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) || 1;
  v.x /= l;
  v.y /= l;
  v.z /= l;
}

function copy(from: Vec3, to: Vec3): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
}

export type Side = 'left' | 'right';

/** Works out the paddle from the two hands, frame by frame. */
export class PaddleHands {
  /** Which hand has the T-grip. */
  top: Side = 'left';
  /** How far down the shaft the lower hand is, m. */
  spread = 0.62;
  /** Unit vector along the T-grip, and so across the blade, as the top hand turns it (when hands with a rotation hold it). */
  readonly wide: Vec3 = { x: 1, y: 0, z: 0 };
  /** The one hand holding it, and the paddle as it sits in that hand's grip space. */
  private lone: Side | null = null;
  private readonly loneDir: Vec3 = { x: 0, y: -1, z: 0 };
  private readonly loneWide: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly tmp: Vec3 = { x: 0, y: 0, z: 0 };
  /** Keeps it out of the canoe's sides. */
  readonly guard = new HullGuard();
  /** The way the hands point it, before the hull has its say. */
  private readonly meant: Vec3 = { x: 0, y: -1, z: 0 };
  private wasHeld = false;
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;

  /**
   * `left` and `right` are the middles of the fists, or null for a hand that
   * is not holding on. `leftTurn` and `rightTurn` are the hands' grip poses'
   * rotations; scripted hands have none, and their blade is turned for them.
   */
  update(
    out: PaddleState,
    left: Vec3 | null,
    right: Vec3 | null,
    seat: Seat,
    dt: number,
    leftTurn: Quat | null = null,
    rightTurn: Quat | null = null,
  ): void {
    if (!left && !right) {
      stowPaddle(out, seat);
      this.lone = null;
      this.wasHeld = false;
      this.guard.reset();
      return;
    }
    if (this.wasHeld) copy(this.meant, out.dir);
    if (left && right) {
      if (!this.wasHeld || out.power < 1) {
        this.top = left.y >= right.y ? 'left' : 'right';
      } else if (this.top === 'left' ? right.y > left.y + SWAP_HEIGHT : left.y > right.y + SWAP_HEIGHT) {
        this.top = this.top === 'left' ? 'right' : 'left';
      }
      const top = this.top === 'left' ? left : right;
      const low = this.top === 'left' ? right : left;
      const dx = low.x - top.x;
      const dy = low.y - top.y;
      const dz = low.z - top.z;
      const apart = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (apart > MIN_SPREAD) {
        out.dir.x = dx / apart;
        out.dir.y = dy / apart;
        out.dir.z = dz / apart;
        this.spread = Math.min(LOWER_HAND_MAX, Math.max(LOWER_HAND_MIN, apart));
      } else if (!this.wasHeld) {
        out.dir.x = 0;
        out.dir.y = -1;
        out.dir.z = 0;
      }
      out.grip.x = top.x;
      out.grip.y = top.y;
      out.grip.z = top.z;
      out.power = 1;
      this.lone = null;
      const turn = this.top === 'left' ? leftTurn : rightTurn;
      if (turn) this.turnBlade(out.dir, turn, this.top);
    } else {
      // One hand: the paddle keeps pointing the way it did and goes with that hand.
      const side: Side = left ? 'left' : 'right';
      const hand = (left ?? right)!;
      const turn = left ? leftTurn : rightTurn;
      if (!this.wasHeld && turn) {
        this.takeAlone(out.dir, turn, side);
      } else if (!this.wasHeld) {
        this.top = side;
        out.dir.x = side === 'left' ? 0.35 : -0.35;
        out.dir.y = -0.8;
        out.dir.z = -0.35;
        normalise(out.dir);
      }
      if (turn) {
        // It sits in the hand as it did when the other let go, and turns with it.
        if (this.lone !== side) {
          turnBack(turn, out.dir.x, out.dir.y, out.dir.z, this.loneDir);
          turnBack(turn, this.wide.x, this.wide.y, this.wide.z, this.loneWide);
          this.lone = side;
        }
        turnBy(turn, this.loneDir.x, this.loneDir.y, this.loneDir.z, out.dir);
        turnBy(turn, this.loneWide.x, this.loneWide.y, this.loneWide.z, this.wide);
      }
      const back = this.top === side ? 0 : this.spread;
      out.grip.x = hand.x - out.dir.x * back;
      out.grip.y = hand.y - out.dir.y * back;
      out.grip.z = hand.z - out.dir.z * back;
      out.power = ONE_HAND_POWER;
    }
    out.held = true;
    copy(out.dir, this.meant);
    // Scripted strokes are laid out to work as they are: only their drawing is kept off the hull (PaddleSystem).
    if (leftTurn || rightTurn) this.guard.update(out, dt);
    const reach = PADDLE_LENGTH - BLADE_LENGTH / 2;
    const x = out.grip.x + out.dir.x * reach;
    const y = out.grip.y + out.dir.y * reach;
    const z = out.grip.z + out.dir.z * reach;
    if (this.wasHeld && dt > 0) {
      // Eased over about 40 ms: tracking noise shouldn't shove the boat.
      const k = Math.min(1, dt / 0.04);
      out.vel.x += (clampSpeed((x - this.lastX) / dt) - out.vel.x) * k;
      out.vel.y += (clampSpeed((y - this.lastY) / dt) - out.vel.y) * k;
      out.vel.z += (clampSpeed((z - this.lastZ) / dt) - out.vel.z) * k;
    } else {
      out.vel.x = out.vel.y = out.vel.z = 0;
    }
    this.lastX = x;
    this.lastY = y;
    this.lastZ = z;
    this.wasHeld = true;
    out.wide.x = this.wide.x;
    out.wide.y = this.wide.y;
    out.wide.z = this.wide.z;
  }

  /** One hand takes the stowed paddle the way that hand is held: round the shaft if the fist is upright, else by the T-grip. */
  private takeAlone(dir: Vec3, turn: Quat, side: Side): void {
    const m = side === 'left' ? -1 : 1;
    const a = this.tmp;
    turnBy(turn, FIST_AXIS[0] * m, FIST_AXIS[1], FIST_AXIS[2], a);
    if (Math.abs(a.y) > UPRIGHT) {
      this.top = side === 'left' ? 'right' : 'left';
      const down = a.y > 0 ? -1 : 1;
      dir.x = a.x * down;
      dir.y = a.y * down;
      dir.z = a.z * down;
    } else {
      this.top = side;
      dir.x = -0.35 * m;
      dir.y = -0.8;
      dir.z = -0.35;
      const along = dir.x * a.x + dir.y * a.y + dir.z * a.z;
      dir.x -= a.x * along;
      dir.y -= a.y * along;
      dir.z -= a.z * along;
    }
    normalise(dir);
    this.turnBlade(dir, turn, side, true);
  }

  /**
   * Turns the blade with a hand. The T-grip lies square to both the shaft and
   * the way the knuckles point, which is along the fist when the palm is over
   * the top, and still says something sensible when the fist is upright, as
   * a controller is often held.
   */
  private turnBlade(dir: Vec3, turn: Quat, side: Side, fresh = false): void {
    const f = this.tmp;
    turnBy(turn, FIST_FORWARD[0] * (side === 'left' ? -1 : 1), FIST_FORWARD[1], FIST_FORWARD[2], f);
    let x = f.y * dir.z - f.z * dir.y;
    let y = f.z * dir.x - f.x * dir.z;
    let z = f.x * dir.y - f.y * dir.x;
    const l = Math.sqrt(x * x + y * y + z * z);
    const w = this.wide;
    const t = Math.min(1, Math.max(0, (l - TURN_FROM) / (TURN_FULL - TURN_FROM)));
    if (l > 1e-4) {
      // Both faces of the blade are alike: take the way round nearer to where it was.
      const s = (x * w.x + y * w.y + z * w.z < 0 ? -1 : 1) / l;
      const k = fresh && l > TURN_FROM ? 1 : t;
      x = w.x + (x * s - w.x) * k;
      y = w.y + (y * s - w.y) * k;
      z = w.z + (z * s - w.z) * k;
    } else {
      x = w.x;
      y = w.y;
      z = w.z;
    }
    const along = x * dir.x + y * dir.y + z * dir.z;
    x -= dir.x * along;
    y -= dir.y * along;
    z -= dir.z * along;
    if (x * x + y * y + z * z < 1e-4) return;
    w.x = x;
    w.y = y;
    w.z = z;
    normalise(w);
  }
}

const clampSpeed = (v: number): number => (v > 5 ? 5 : v < -5 ? -5 : v);

/** What a stroke is meant to do, as the game reads it. */
export type StrokeKind = 'none' | 'forward' | 'back' | 'draw' | 'pry' | 'rudder' | 'hold';

/** The most one blade can push, N. */
export const MAX_FORCE = 135;
/** Blade speed that gets the full push, m/s: a gentle, steady pull. */
const FULL_SPEED = 1.0;
/** A stroke's push fades once it has given this much, N·s, so a long haul gains nothing. */
export const STROKE_IMPULSE = 95;
/** How much of the canoe's own speed a moving blade feels: all of it would make a fast canoe hard to paddle. */
const SPEED_FELT = 0.3;
/** The shaft's outward angle that steers nowhere when trailing it as a rudder, rad. */
const RUDDER_NEUTRAL = 0.2;

/** Turned up to this far from square, a blade still gets its full push: the cosine of 35 degrees. */
const SQUARE_ENOUGH = 0.82;
/** What is left of the push with the blade edge-on. */
const EDGE_ON = 0.05;

/**
 * How well the blade catches water moving along (x, z), any length: 1 facing
 * it squarely or nearly, falling to `EDGE_ON` as it turns edge-on. Only its
 * turn about the shaft counts, not how the shaft slants, which changes all
 * through a good stroke.
 */
export function squareness(p: PaddleState, x: number, z: number): number {
  if (!p.angled) return 1;
  const { dir, wide } = p;
  // The way the water comes at the shaft, less the part that runs along it.
  const along = x * dir.x + z * dir.z;
  const all = x * x + z * z;
  const past = all - along * along;
  // Hardly moving, or sliding along its own length: the turn says nothing.
  if (past < 1e-6 || past < all * 0.01) return 1;
  const nx = wide.y * dir.z - wide.z * dir.y;
  const ny = wide.z * dir.x - wide.x * dir.z;
  const nz = wide.x * dir.y - wide.y * dir.x;
  const size = nx * nx + ny * ny + nz * nz;
  if (size < 1e-6) return 1;
  const facing = Math.abs(nx * x + nz * z) / Math.sqrt(past * size);
  return Math.min(1, EDGE_ON + ((1 - EDGE_ON) * facing) / SQUARE_ENOUGH);
}

/** One blade in the water, followed through each stroke. */
export class Blade {
  kind: StrokeKind = 'none';
  /** Push on the canoe, N, canoe space, and where it acts. */
  fx = 0;
  fz = 0;
  x = 0;
  z = 0;
  /** How much of the blade is under, 0 to 1. */
  under = 0;
  /** The push against its ceiling, 0 to 1 (the controllers buzz with it). */
  strength = 0;
  /** How squarely the blade meets the water, 0 to 1: its share of the push. */
  bite = 1;
  /** The blade went in or came out since these were last cleared (CanoeSim does, each frame). */
  caught = false;
  left = false;
  /** Strokes since the start, and N·s given in this one. */
  strokes = 0;
  given = 0;
  /** Seconds since it last pushed properly. */
  idle = 99;
  /** Against something solid (a bank, a rock, a tree; CanoeSim works it out): how hard that shoves the canoe, N, and how far in the hands have it, m. */
  shove = 0;
  into = 0;
  /** How far it has been pressed against it since they met, m. */
  pressed = 0;
  /** Which way it is shoved, canoe space. Kept after the blade comes away. */
  awayX = 0;
  awayZ = 0;
  /** It met something solid since this was last cleared, and seconds since it last shoved off properly. */
  struck = false;
  sinceShove = 99;

  /**
   * `slipX`, `slipZ`: the canoe's velocity through the water at the blade,
   * canoe space, m/s. `surface` is the water's height above the canoe floor.
   */
  update(p: PaddleState, seat: Seat, slipX: number, slipZ: number, dt: number, surface = WATERLINE): void {
    this.fx = 0;
    this.fz = 0;
    this.strength = 0;
    this.bite = 1;
    this.idle += dt;
    const reach = PADDLE_LENGTH - BLADE_LENGTH / 2;
    this.x = p.grip.x + p.dir.x * reach;
    this.z = p.grip.z + p.dir.z * reach;
    const depth = surface - (p.grip.y + p.dir.y * PADDLE_LENGTH);
    const wasUnder = this.under > 0;
    // A blade over the hull is resting in the boat, not in the water.
    const wet = p.held && !bladeInBoat(p);
    const under = wet ? Math.min(1, Math.max(0, (depth - (wasUnder ? 0 : 0.04)) / 0.3)) : 0;
    this.under = under;
    if (under > 0 && !wasUnder) {
      this.caught = true;
      this.given = 0;
      this.strokes++;
    } else if (under <= 0) {
      this.left = wasUnder;
      this.kind = 'none';
      return;
    }
    const side = this.x < 0 ? -1 : 1;
    const vx = p.vel.x;
    const vz = p.vel.z;
    const speed = Math.sqrt(vx * vx + vz * vz);
    const forwardSpeed = -slipZ;
    const trailing = p.dir.z > 0.4 && this.z > SEAT_Z[seat] + 0.35;
    if (trailing && speed < 0.75) {
      // Trailed behind as a rudder: turning the blade out swings the bow to that side.
      this.kind = 'rudder';
      const out = Math.atan2(p.dir.x * side, p.dir.z) - RUDDER_NEUTRAL;
      const push = 170 * forwardSpeed * Math.abs(forwardSpeed) * Math.max(-0.7, Math.min(0.7, out));
      // It steers by pushing sideways, so a blade lying flat does nothing.
      this.bite = squareness(p, 1, 0);
      this.fx = -side * clamp(push, MAX_FORCE) * under * p.power * this.bite;
      this.fz = 9 * forwardSpeed * Math.abs(forwardSpeed) * under;
    } else if (speed > 0.25) {
      const along = Math.abs(vz) > Math.abs(vx);
      const inwards = vx * side < 0;
      this.kind = along ? (vz > 0 ? 'forward' : 'back') : inwards ? 'draw' : 'pry';
      const rx = vx + slipX * SPEED_FELT;
      const rz = vz + slipZ * SPEED_FELT;
      const r = Math.sqrt(rx * rx + rz * rz) || 1;
      const drive = Math.min(1, r / FULL_SPEED);
      this.bite = squareness(p, rx, rz);
      let push = MAX_FORCE * drive * Math.sqrt(drive) * under * p.power * this.bite;
      // Dragging the blade forward through the water on the way to the next stroke is not a back stroke.
      if (this.kind === 'back' && under < 0.6) push *= 0.2;
      // A pull past the ceiling fades out.
      push *= 1 - Math.min(0.9, Math.max(0, (this.given - STROKE_IMPULSE) / 40));
      this.given += push * dt;
      this.fx = (-rx / r) * push;
      this.fz = (-rz / r) * push;
    } else {
      // Held still in the water: a brake, on that side.
      this.kind = 'hold';
      const r = Math.sqrt(slipX * slipX + slipZ * slipZ);
      this.bite = squareness(p, slipX, slipZ);
      const push = Math.min(MAX_FORCE * 0.8, 45 * r * r) * under * p.power * this.bite;
      if (r > 1e-3) {
        this.fx = (-slipX / r) * push;
        this.fz = (-slipZ / r) * push;
      }
    }
    this.strength = Math.min(1, Math.sqrt(this.fx * this.fx + this.fz * this.fz) / MAX_FORCE);
    if (this.strength > 0.25) this.idle = 0;
  }
}

const clamp = (v: number, most: number): number => (v > most ? most : v < -most ? -most : v);
