/**
 * A seated paddler's body, for drawing it and for keeping scripted hands
 * where arms can put them. Engine-free, canoe space (src/sim/canoe.ts).
 */

import { SEAT_EYE, SEAT_Z, type Seat } from './canoe.js';
import type { Vec3 } from './paddle.js';

/** Hips above the floor and behind the eyes, m. */
export const HIP_HEIGHT = 0.31;
export const BODY_BACK = 0.1;
/** The neck's base below the eyes, and how far behind them, m. */
export const NECK_DROP = 0.155;
export const NECK_BACK = BODY_BACK * 0.75;
/** Hips to the neck's base, and to the shoulders' height, m. */
export const TORSO_LENGTH = 0.5;
export const SHOULDER_UP = TORSO_LENGTH - 0.05;
/** The shoulder joints from the middle, m. */
export const SHOULDER_WIDE = 0.185;
/** Upper arm and forearm, down to the glove's cuff, m. */
export const UPPER_ARM = 0.3;
export const FOREARM = 0.27;
/** A handle this far from the shoulder can be held without locking the elbow: the arm, and a hand that doesn't quite point along it, m. */
export const HAND_REACH = 0.59;
/** How far a scripted paddler's eyes are ahead of the seat's, sitting still, m. */
export const HEAD_AHEAD = 0.03;

/** Where a paddler's shoulder is with their eyes at (x, y, z): `m` is -1 for the left one, 1 for the right. */
export function shoulderAt(x: number, y: number, z: number, seat: Seat, m: number, out: Vec3): Vec3 {
  const up = SHOULDER_UP / TORSO_LENGTH;
  const hipZ = SEAT_Z[seat] + BODY_BACK;
  out.x = x * up + SHOULDER_WIDE * m;
  out.y = HIP_HEIGHT + (y - NECK_DROP - HIP_HEIGHT) * up;
  out.z = hipZ + (z + NECK_BACK - hipZ) * up;
  return out;
}

/** The same for a scripted paddler leaning sideways by `lean`. */
export function restingShoulder(seat: Seat, lean: number, m: number, out: Vec3): Vec3 {
  return shoulderAt(lean, SEAT_EYE, SEAT_Z[seat] - HEAD_AHEAD, seat, m, out);
}
