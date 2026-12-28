/**
 * Where the player wants to go, for the computer paddler: worked out from
 * where they look, or from a push of a thumbstick, which always wins.
 * Engine-free (docs/paddling.md, "Keeping straight, and telling it where to go").
 *
 * People also look at rocks, scenery and their crewmate, so a look counts
 * only once it has rested on one spot for a moment, and not at all when it
 * is far off the bow or down at the paddle. Looks are kept as headings on
 * the river, not angles from the canoe: looking at a gap while she comes
 * round to it is one steady look.
 */

/** How the player steers the computer paddler. */
export type SteerBy = 'look' | 'stick';

/** A look further off the bow than this is at something else, rad. */
export const LOOK_WIDEST = (75 * Math.PI) / 180;
/** Looking down (or up) more steeply than this is at the paddle, the water aboard or the sky, rad. */
export const LOOK_STEEPEST = (50 * Math.PI) / 180;
/** How long a look must rest in one place to count, s. */
export const LOOK_REST = 0.7;
/** How far it may wander and still be resting there, rad. */
const LOOK_WANDER = (13 * Math.PI) / 180;
/** A look nearer the present aim than this doesn't change it, or a head held a little askew would turn her for ever, rad. */
const LOOK_SAME = (6 * Math.PI) / 180;
/** Looking along a bow this close to the aim is not a new one either: she points past it to make up for the current, rad. */
const BOW_NEAR = 0.4;
/** Thumbsticks pushed less than this are only being rested on. */
export const STICK_FROM = 0.45;
/** How far ahead of the bow a full push of the stick aims, rad. */
const STICK_LEAD = 0.6;

const TURN = Math.PI * 2;
export const wrapAngle = (a: number): number => a - TURN * Math.round(a / TURN);

/** What the player is doing about where to go, this frame. */
export interface Guidance {
  by: SteerBy;
  /** Which way their head faces from the bow, right positive, and up, rad; NaN when nobody knows. */
  yaw: number;
  pitch: number;
  /** A thumbstick, -1 (left) to 1 (right). */
  stick: number;
}

export function createGuidance(): Guidance {
  return { by: 'look', yaw: Number.NaN, pitch: 0, stick: 0 };
}

export class MateAim {
  /** The heading to aim for on the river, rad. */
  heading = 0;
  /** The stick is being pushed now. */
  called = false;
  private spot = Number.NaN;
  private rested = 0;

  /** Forget what was asked for and hold `heading`. */
  hold(heading: number): void {
    this.heading = heading;
    this.spot = Number.NaN;
    this.rested = 0;
  }

  /** `looking`: heed looks as well as the stick. */
  update(g: Guidance, heading: number, dt: number, looking = true): void {
    const stick = Math.abs(g.stick) > STICK_FROM ? g.stick : 0;
    // Let go: that way will do.
    if (this.called && stick === 0) this.hold(heading);
    this.called = stick !== 0;
    if (this.called) {
      this.hold(heading + stick * STICK_LEAD);
      return;
    }
    if (g.by !== 'look' || !looking) return;
    // Comparisons are false for NaN, so an unknown look never counts.
    if (!(Math.abs(g.yaw) < LOOK_WIDEST && Math.abs(g.pitch) < LOOK_STEEPEST)) {
      this.spot = Number.NaN;
      return;
    }
    const look = heading + g.yaw;
    const off = wrapAngle(look - this.spot);
    if (Math.abs(off) < LOOK_WANDER) {
      this.spot += off * Math.min(1, dt * 5);
      this.rested += dt;
      const same =
        Math.abs(wrapAngle(this.spot - this.heading)) < LOOK_SAME ||
        (Math.abs(g.yaw) < LOOK_SAME && Math.abs(wrapAngle(heading - this.heading)) < BOW_NEAR);
      if (this.rested > LOOK_REST && !same) this.heading = this.spot;
    } else {
      this.spot = look;
      this.rested = 0;
    }
  }
}
