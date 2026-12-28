/**
 * The bailer: its size, where it hangs, and how the canoe stops it while it
 * is carried. Engine-free, canoe space, no allocation while carried.
 *
 * As with the paddle (src/sim/hull-guard.ts), a real hand can't be stopped.
 * The bailer follows the hand but stays on its own side of the hull, the
 * seats and the thwarts, sliding along them; once the hand is further away
 * than a bailer can be drawn from it, it comes through to the hand.
 */

import {
  FLOOR_CLEAR,
  gunwaleHeight,
  HALF_LENGTH,
  hullHalfWidth,
  SEAT_FRAME,
  SEAT_HEIGHT,
  SEAT_Z,
  SEATS,
  THWARTS,
  type Seat,
} from './canoe.js';
import { sideAt } from './hull-guard.js';
import type { Vec3 } from './paddle.js';

/** The jug below the middle of its handle: its rim and foot, and its radius at each, m. */
export const JUG_RIM = 0.06;
export const JUG_FOOT = 0.195;
export const JUG_RIM_RADIUS = 0.086;
export const JUG_FOOT_RADIUS = 0.068;
/** The handle's thickness, and the peg it hangs on: its radius, how far it reaches from the hull's middle and how far under the handle's middle it is, m. */
export const HANDLE_THICK = 0.009;
export const PEG_RADIUS = 0.009;
export const PEG_DROP = HANDLE_THICK + PEG_RADIUS + 0.001;

/** Where a seat's bailer hangs: on a peg inside the left gunwale, just ahead of the knee, where nothing of the canoe or the paddler is in its way. */
export function bailerHome(seat: Seat, out: Vec3): Vec3 {
  out.z = SEAT_Z[seat] - 0.58;
  out.x = -(hullHalfWidth(out.z) - 0.145);
  out.y = gunwaleHeight(out.z) - 0.04;
  return out;
}

/** Two balls that fill the jug: how far below the handle, and how big, m. */
const BALLS = [
  [0.1, 0.08],
  [0.125, 0.07],
] as const;
/** The furthest it is held back from the hand, m. */
export const HELD_BACK = 0.15;
/** It is moved this far at a time, so it can't jump a wall, and no more times than this in a frame. */
const STEP = 0.025;
const MOST_STEPS = 24;
/** How fast it comes through to a hand that has gone past, m/s. */
const THROUGH = 3;
const WALL = 0.014;
const RAIL_THICK = 0.024;
const PIECES = 7;

export class BailerGuard {
  /** Where the handle is, for drawing. */
  readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  /** Held off the hand by something solid. */
  touching = false;
  /** Set for the frame in which it met something. */
  met = false;
  private through = false;
  private hit = false;

  /** Taken hold of at `hand`. */
  take(hand: Vec3): void {
    this.at.x = hand.x;
    this.at.y = hand.y;
    this.at.z = hand.z;
    this.touching = this.met = false;
    // It may start against something: let it out first.
    this.through = true;
  }

  /** The hand's middle, and which way is up for the jug (unit). */
  update(hand: Vec3, up: Vec3, dt: number): void {
    const { at } = this;
    let far = apart(hand, at);
    if (this.through) {
      const k = far > THROUGH * dt ? (THROUGH * dt) / far : 1;
      at.x += (hand.x - at.x) * k;
      at.y += (hand.y - at.y) * k;
      at.z += (hand.z - at.z) * k;
      if (k === 1) {
        this.clear(up);
        // Solid again once there is nothing in it.
        if (this.hit) set(at, hand);
        else this.through = false;
      }
      this.touching = this.met = false;
      return;
    }
    let hit = false;
    for (let i = 0; i < MOST_STEPS && far > 1e-4; i++) {
      const k = far > STEP ? STEP / far : 1;
      at.x += (hand.x - at.x) * k;
      at.y += (hand.y - at.y) * k;
      at.z += (hand.z - at.z) * k;
      this.clear(up);
      hit ||= this.hit;
      const now = apart(hand, at);
      // Arrived, or as near as the canoe lets it.
      if (k === 1 || now > far - 1e-4) {
        far = now;
        break;
      }
      far = now;
    }
    if (far > HELD_BACK) this.through = true;
    this.met = hit && !this.touching;
    this.touching = hit;
  }

  /** Moves it out of whatever it is in. */
  private clear(up: Vec3): void {
    this.hit = false;
    for (let b = 0; b < BALLS.length; b++) {
      const [below, r] = BALLS[b];
      this.offHull(up, below, r);
      this.offBeams(up, below, r);
    }
  }

  private offHull(up: Vec3, below: number, r: number): void {
    const { at } = this;
    const z = at.z - up.z * below;
    if (Math.abs(z) >= HALF_LENGTH) return;
    const x = at.x - up.x * below;
    const y = at.y - up.y * below;
    const top = gunwaleHeight(z);
    if (y > top + r + RAIL_THICK) return;
    const side = x < 0 ? -1 : 1;
    const inside = Math.abs(x) < sideAt(Math.min(top, Math.max(0, y)), z);
    if (inside && y > 0 && y - r < FLOOR_CLEAR) this.nudge(0, FLOOR_CLEAR + r - y);
    // The nearest place on the side, piece by piece from the floor to the gunwale.
    let best = Infinity;
    let bx = 0;
    let by = 0;
    let thick = WALL;
    let ax = sideAt(0, z);
    let ay = 0;
    for (let i = 1; i <= PIECES; i++) {
      const cy = (top * i) / PIECES;
      const cx = sideAt(cy, z);
      const ex = cx - ax;
      const ey = cy - ay;
      const t = Math.min(1, Math.max(0, ((side * x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
      const dx = side * x - (ax + ex * t);
      const dy = y - (ay + ey * t);
      const d = dx * dx + dy * dy;
      if (d < best) {
        best = d;
        bx = dx;
        by = dy;
        thick = i === PIECES && t > 0.9 ? RAIL_THICK : WALL;
      }
      ax = cx;
      ay = cy;
    }
    const d = Math.sqrt(best);
    const into = r + thick - d;
    if (into > 0 && d > 1e-5) this.nudge(((side * bx) / d) * into, (by / d) * into);
  }

  /** The thwarts, and the seats with their frames. */
  private offBeams(up: Vec3, below: number, r: number): void {
    const { at } = this;
    for (let i = 0; i < THWARTS.length; i++) {
      const [tz, tr] = THWARTS[i];
      this.offBeam(up, below, r, tz, tz, gunwaleHeight(tz) - 0.02, tr);
    }
    for (let i = 0; i < SEATS.length; i++) {
      const z = SEAT_Z[SEATS[i]] + SEAT_FRAME.back;
      if (Math.abs(at.z - z) < 0.6) this.offBeam(up, below, r, z - SEAT_FRAME.half, z + SEAT_FRAME.half, SEAT_HEIGHT, SEAT_FRAME.thick);
    }
  }

  /** Something running right across the boat, from `z0` to `z1` along it. */
  private offBeam(up: Vec3, below: number, r: number, z0: number, z1: number, y0: number, thick: number): void {
    const { at } = this;
    const z = at.z - up.z * below;
    const y = at.y - up.y * below;
    if (Math.abs(at.x - up.x * below) > hullHalfWidth(z)) return;
    const dz = z - Math.min(z1, Math.max(z0, z));
    const dy = y - y0;
    const d = Math.sqrt(dz * dz + dy * dy);
    const into = r + thick - d;
    if (into <= 0 || d < 1e-5) return;
    this.hit = true;
    at.y += (dy / d) * into;
    at.z += (dz / d) * into;
  }

  private nudge(x: number, y: number): void {
    this.hit = true;
    this.at.x += x;
    this.at.y += y;
  }
}

function set(to: Vec3, from: Vec3): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
}

function apart(a: Vec3, b: Vec3): number {
  const x = a.x - b.x;
  const y = a.y - b.y;
  const z = a.z - b.z;
  return Math.sqrt(x * x + y * y + z * z);
}
