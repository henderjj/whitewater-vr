/**
 * The closed fist in a right hand's grip space (WebXR: origin in the fist,
 * -Z along the controller's handle towards the thumb, +X out of the back of
 * the hand). A left hand's are these mirrored in X. Engine-free, so the
 * paddle can be worked out from the hands without the hand model.
 */

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** The hole the curled fingers make, from the little finger towards the thumb. */
export const FIST_AXIS: readonly [number, number, number] = [0.19326625764369965, 0.700115978717804, -0.6873756647109985];
/** The middle of that hole. */
export const FIST_CENTRE: readonly [number, number, number] = [0.016, -0.019, 0.011];
/**
 * The middle of a handle as thick as the paddle's when the hand is drawn
 * holding it (radius `HANDLE_RADIUS`, m): lying in the palm, a centimetre
 * lower than the hole of an empty fist. For drawing only; the paddle is
 * worked out from `FIST_CENTRE`.
 */
export const HOLD_CENTRE: readonly [number, number, number] = [0.00685, -0.01294, 0.0137];
export const HANDLE_RADIUS = 0.0184;
/** From the wrist to the knuckles, square to the hole. */
export const FIST_FORWARD: readonly [number, number, number] = [0.009290123358368874, -0.7018587589263916, -0.7122553586959839];

/** `v` turned by `q`, into `out` (which may be `v`). */
export function turnBy(q: Quat, x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  out.x = x + q.w * tx + q.y * tz - q.z * ty;
  out.y = y + q.w * ty + q.z * tx - q.x * tz;
  out.z = z + q.w * tz + q.x * ty - q.y * tx;
}

/** `v` turned back by `q`, into `out`. */
export function turnBack(q: Quat, x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
  const tx = 2 * (q.z * y - q.y * z);
  const ty = 2 * (q.x * z - q.z * x);
  const tz = 2 * (q.y * x - q.x * y);
  out.x = x + q.w * tx + q.z * ty - q.y * tz;
  out.y = y + q.w * ty + q.x * tz - q.z * tx;
  out.z = z + q.w * tz + q.y * tx - q.x * ty;
}
