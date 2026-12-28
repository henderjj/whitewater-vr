/**
 * The canoe's dimensions, shared by the model
 * (src/scene-assets/canoe.scene-asset.ts), the systems and the engine-free
 * simulation. Canoe space: the canoe stays still at the origin and the river
 * moves past it. The floor is at y = 0, the bow points to -Z, +X is to the
 * paddlers' right.
 */

/** A 16 ft tandem canoe, m. */
export const CANOE_LENGTH = 4.9;
export const CANOE_WIDTH = 0.9;
export const HALF_LENGTH = CANOE_LENGTH / 2;
/** The gunwale (the top edge of the side) amidships, m above the floor. It sweeps up at the ends. */
export const GUNWALE_HEIGHT = 0.36;
export const END_HEIGHT = 0.54;
/** The river's surface, m above the canoe's floor. */
export const WATERLINE = 0.1;

export type Seat = 'bow' | 'stern';
export const SEATS: readonly Seat[] = ['bow', 'stern'];
/** Each paddler's head, along the canoe, m. The bow paddler sits in front. */
export const SEAT_Z: Readonly<Record<Seat, number>> = { bow: -1.35, stern: 1.45 };
export const SEAT_HEIGHT = 0.24;
/** A seat's frame: its middle behind the paddler's `SEAT_Z`, half its depth and half its thickness, m. */
export const SEAT_FRAME = { back: 0.09, half: 0.15, thick: 0.03 } as const;
/** The bars across the canoe, just under the gunwales: place along it and radius, m. */
export const THWARTS: readonly (readonly [z: number, radius: number])[] = [
  [0.02, 0.026],
  [-0.62, 0.022],
  [0.72, 0.022],
];
/** The lowest anything rests in the canoe, m. */
export const FLOOR_CLEAR = 0.012;
/** Every paddler's eyes when sitting upright, m above the floor, so one paddle length suits everyone. */
export const SEAT_EYE = 1.0;

export function otherSeat(seat: Seat): Seat {
  return seat === 'bow' ? 'stern' : 'bow';
}

/** The hull's half width at `z` along it, at the gunwale, m (0 beyond the ends). */
export function hullHalfWidth(z: number): number {
  const k = Math.min(1, Math.abs(z) / HALF_LENGTH);
  return (CANOE_WIDTH / 2) * Math.sqrt(Math.max(0, 1 - Math.pow(k, 2.6)));
}

/** The gunwale's height at `z` along the hull, m above the floor. */
export function gunwaleHeight(z: number): number {
  const k = Math.min(1, Math.abs(z) / HALF_LENGTH);
  return GUNWALE_HEIGHT + (END_HEIGHT - GUNWALE_HEIGHT) * k * k * k;
}

/** The canoes to choose from: a steady, slow one and a tippy, fast one. */
export type BoatId = 'steady' | 'swift';
export interface BoatSpec {
  id: BoatId;
  name: string;
  /** Resistance to going forward, against the steady canoe's. */
  drag: number;
  /** Resistance to being rolled, against the steady canoe's. */
  stability: number;
  /** Resistance to being turned, against the steady canoe's. */
  tracking: number;
  color: number;
}
export const BOATS: Readonly<Record<BoatId, BoatSpec>> = {
  steady: { id: 'steady', name: 'Prospector', drag: 1, stability: 1, tracking: 1, color: 0xb23a2c },
  swift: { id: 'swift', name: 'Arrow', drag: 0.72, stability: 0.62, tracking: 1.15, color: 0x2c6f8f },
};
