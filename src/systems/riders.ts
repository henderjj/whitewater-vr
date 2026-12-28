import type { Object3D } from '@iwsdk/core';

/**
 * Things stowed in the canoe that are not part of her model: the bailers on
 * their pegs, the clipped-on paddles and the lashed bags. Their own systems
 * put them where they go in a level canoe, each frame, and set `aboard`.
 * RiverViewSystem, which tilts the hull with the waves and the crew's
 * weight, then tilts them with it, so they move as one in the same frame.
 */
export interface Rider {
  object: Object3D;
  /** It goes with the hull; false while a hand has it. */
  aboard: boolean;
}

const riders: Rider[] = [];

export function addRider(object: Object3D): Rider {
  const rider = { object, aboard: true };
  riders.push(rider);
  return rider;
}

/** Take everything stowed from where it is in a level canoe to where it is in `boat`, which turns about the origin. */
export function tiltRiders(boat: Object3D): void {
  for (let i = 0; i < riders.length; i++) {
    const { object, aboard } = riders[i];
    if (!aboard) continue;
    object.position.applyQuaternion(boat.quaternion);
    object.quaternion.premultiply(boat.quaternion);
  }
}
