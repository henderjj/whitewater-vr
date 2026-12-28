/**
 * Scripted strokes: where a paddler's two hands go to make a stroke. The
 * computer paddler, the practice crewmate, the keyboard on a flat page and
 * the tests all paddle through this, so they work the same paddle, blade
 * and water as a player's hands do. Engine-free, canoe space.
 */

import { HAND_REACH, restingShoulder } from './body.js';
import { hullHalfWidth, SEAT_Z, type Seat, WATERLINE } from './canoe.js';
import { PADDLE_LENGTH, type Side, type StrokeKind, type Vec3 } from './paddle.js';

export type ScriptKind = Exclude<StrokeKind, 'none'> | 'rest';

/** Part of a stroke spent pulling; the rest carries the blade back through the air. */
const PULL = 0.48;
/** Seconds a stroke takes at an easy pace. */
export const EASY_PERIOD = 1.7;
/** How fast the scripted blade may move, m/s: quicker than any stroke, slow enough to look like arms. */
const TIP_SPEED = 4.2;
const DEEP = WATERLINE - 0.42;
/** How far a fully skewed stroke moves the blade sideways over the pull, m. */
const SLANT = 0.6;
const CLEAR = WATERLINE + 0.28;
/** The blade's tip as it leaves the water and goes back in. */
const LOW = WATERLINE + 0.1;

/** The lower hand's usual place down the shaft, and how far it may slide, m. */
const SPREAD = 0.64;
const SPREAD_MIN = 0.36;
const SPREAD_MAX = 0.8;
const REACH_STEPS = 8;
/** The top hand stays this far ahead of its shoulder, and no higher than this above it, m. */
const TOP_AHEAD = 0.15;
const TOP_ABOVE = 0.34;
/** How far a blade changing sides stays from the top hand's place, m. */
const BERTH = 1.2;

export class StrokeArm {
  kind: ScriptKind = 'rest';
  side: Side = 'right';
  period = EASY_PERIOD;
  /** -1 to 1: which way a rudder steers (right positive). */
  steer = 0;
  /**
   * -1.15 to 1.15: a forward or back stroke that also moves the paddler's end of
   * the canoe sideways, as a paddler does to keep her straight without
   * missing a stroke. 1 pushes the blade out as it comes past, which moves
   * their end away from it (a J-stroke); -1 pulls it in, which moves their
   * end towards it.
   */
  skew = 0;
  /** 0 to 1 through the stroke; the pull comes first. */
  phase = 0.9;
  /** The hands, canoe space: on the T-grip and on the shaft. */
  readonly top: Vec3 = { x: 0, y: 0, z: 0 };
  readonly low: Vec3 = { x: 0, y: 0, z: 0 };
  /** Which hand has the T-grip. */
  topHand: Side = 'left';
  /** On the way from one side to the other, until the blade is back in the water. */
  private crossing = false;
  private readonly tip: Vec3 = { x: 0.6, y: 0.4, z: 0 };
  private readonly anchor: Vec3 = { x: 0, y: 0.8, z: 0 };
  private readonly goal: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly hold: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly shoulder: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(readonly seat: Seat) {
    this.tip.z = SEAT_Z[seat] - 0.6;
    this.anchor.z = SEAT_Z[seat] - 0.4;
    this.update(0);
  }

  /** Is the blade in the pulling half of a stroke? */
  get pulling(): boolean {
    return this.kind !== 'rest' && this.phase < PULL;
  }

  /** Start a stroke now (to keep time with the other paddler). */
  catchNow(): void {
    this.phase = 0;
  }

  /** How far out from the centre line the blade is, `t` of the way through a pull: straight along the hull, or slanted by `skew`. */
  private across(t: number): number {
    return 0.62 + SLANT * (this.skew > 0 ? this.skew * t : -this.skew * (1 - t));
  }

  /** Carry the hands on by `dt`; `lean` moves them sideways with the body. */
  update(dt: number, lean = 0): void {
    const z0 = SEAT_Z[this.seat];
    const m = this.side === 'right' ? 1 : -1;
    const g = this.goal;
    const h = this.hold;
    this.phase = (this.phase + dt / this.period) % 1;
    const pull = this.phase < PULL;
    const t = pull ? this.phase / PULL : (this.phase - PULL) / (1 - PULL);
    // The stern sits where the hull narrows more towards the end; both keep the blade clear of it.
    let deep = pull ? DEEP : LOW + (CLEAR + 0.12 - LOW) * Math.sin(Math.PI * t);
    // Out of the water the blade swings wide and the top hand drops in front of the chest, which brings the shaft nearly level.
    const wide = pull ? 0 : 0.6 * Math.sin(Math.PI * t);
    h.x = (pull ? 0.2 : -0.1) * m;
    h.y = pull ? 0.98 : 0.86;
    h.z = z0 - 0.4;
    switch (this.kind) {
      case 'forward':
        g.x = (this.across(pull ? t : 1 - ease(t)) + wide) * m;
        g.z = z0 + (pull ? -1.0 + 1.05 * t : 0.05 - 1.05 * ease(t));
        break;
      case 'back':
        g.x = (this.across(pull ? t : 1 - ease(t)) + wide) * m;
        // A blade pushed out as it goes forward can't also reach as far ahead.
        g.z = z0 + 0.05 - (1.05 - 0.25 * Math.max(0, this.skew)) * (pull ? t : 1 - ease(t));
        break;
      case 'draw':
        g.x = (pull ? 1.3 - 0.7 * t : 0.6 + 0.7 * ease(t)) * m;
        g.z = z0 - 0.45 - wide * 0.6;
        break;
      case 'pry':
        g.x = (pull ? 0.6 + 0.7 * t : 1.3 - 0.7 * ease(t)) * m;
        g.z = z0 - 0.45 - wide * 0.6;
        break;
      case 'hold':
        g.x = 0.62 * m;
        g.z = z0 - 0.4;
        deep = DEEP;
        break;
      case 'rudder':
        h.x = 0.28 * m;
        h.y = 0.66;
        h.z = z0 - 0.12;
        g.z = z0 + 1.0;
        // Turning the blade out to its own side swings the bow that way.
        g.x = (0.28 + 1.12 * Math.tan(0.2 + 0.45 * this.steer * m)) * m;
        // Outside the hull, which is still wide behind the bow seat.
        g.x = Math.max(0.42, hullHalfWidth(g.z) + 0.14, g.x * m) * m;
        deep = WATERLINE - 0.36;
        break;
      default:
        // Resting across the knees, blade out over the water.
        h.x = -0.42 * m;
        h.y = 0.5;
        h.z = z0 - 0.42;
        g.x = 1.0 * m;
        g.z = z0 - 0.6;
        deep = 0.44;
    }
    g.y = deep;
    const tip = this.tip;
    // Changing sides: up and round in front, over the boat, with the top hand at the belly.
    if (tip.x * g.x < 0 && Math.abs(tip.x - g.x) > 0.3) {
      this.crossing = true;
      g.y = 0.85;
      // Out ahead first; across only once the blade is clear of the hull and the paddler.
      if (tip.z > z0 - 1.05 || tip.y < 0.6) g.x = Math.max(0.62, Math.abs(tip.x)) * Math.sign(tip.x);
      g.z = z0 - 1.45;
      h.x = 0;
      h.y = 0.72;
      h.z = z0 - 0.3;
    } else {
      if (tip.y <= LOW || this.kind === 'rest') this.crossing = false;
      if (Math.abs(tip.x) < 0.5 && this.kind !== 'rest') g.y = Math.max(g.y, 0.6);
    }
    const step = dt > 0 ? TIP_SPEED * dt : 99;
    moveTowards(tip, g, step);
    moveTowards(this.anchor, h, dt > 0 ? 2.2 * dt : 99);
    // Changing sides, the blade goes round the paddler, not close by, where the T-grip would end up behind them.
    if (this.crossing) keepWithin(tip, this.anchor.x, this.anchor.y, this.anchor.z, BERTH, 9);
    // The hand on the blade's side is the lower one; at rest too.
    if (Math.abs(tip.x) > 0.35) this.topHand = tip.x > 0 ? 'left' : 'right';
    this.placeHands(lean);
  }

  /** The top hand as near `anchor` as the paddle's length and an arm's reach allow, then the lower one on the shaft. */
  private placeHands(lean: number): void {
    const { tip, anchor, top, low, shoulder } = this;
    const m = this.topHand === 'left' ? -1 : 1;
    const tipX = tip.x + lean * 0.6;
    restingShoulder(this.seat, lean, m, shoulder);
    top.x = anchor.x + lean * 0.6;
    top.y = anchor.y;
    top.z = anchor.z;
    // Back and forth between the two limits; the paddle's length has the last word.
    for (let i = 0; i < REACH_STEPS; i++) {
      top.z = Math.min(top.z, shoulder.z - TOP_AHEAD);
      top.y = Math.min(top.y, shoulder.y + TOP_ABOVE);
      keepWithin(top, shoulder.x, shoulder.y, shoulder.z, 0, HAND_REACH);
      keepWithin(top, tipX, tip.y, tip.z, PADDLE_LENGTH, PADDLE_LENGTH);
    }
    const dx = (tipX - top.x) / PADDLE_LENGTH;
    const dy = (tip.y - top.y) / PADDLE_LENGTH;
    const dz = (tip.z - top.z) / PADDLE_LENGTH;
    // The lower hand slides along the shaft when its usual place is out of reach.
    restingShoulder(this.seat, lean, -m, shoulder);
    const nearest = (shoulder.x - top.x) * dx + (shoulder.y - top.y) * dy + (shoulder.z - top.z) * dz;
    const ox = top.x + dx * nearest - shoulder.x;
    const oy = top.y + dy * nearest - shoulder.y;
    const oz = top.z + dz * nearest - shoulder.z;
    const slack = Math.sqrt(Math.max(0, HAND_REACH * HAND_REACH - ox * ox - oy * oy - oz * oz));
    const reach = Math.min(nearest + slack, Math.max(nearest - slack, SPREAD));
    const spread = Math.min(SPREAD_MAX, Math.max(SPREAD_MIN, reach));
    low.x = top.x + dx * spread;
    low.y = top.y + dy * spread;
    low.z = top.z + dz * spread;
  }
}

/** Move `p` to between `least` and `most` from a point, straight towards or away from it. */
function keepWithin(p: Vec3, x: number, y: number, z: number, least: number, most: number): void {
  const dx = p.x - x;
  const dy = p.y - y;
  const dz = p.z - z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  const k = d < least ? least / d : d > most ? most / d : 1;
  p.x = x + dx * k;
  p.y = y + dy * k;
  p.z = z + dz * k;
}

const ease = (t: number): number => t * t * (3 - 2 * t);

function moveTowards(from: Vec3, to: Vec3, step: number): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const k = d <= step || d === 0 ? 1 : step / d;
  from.x += dx * k;
  from.y += dy * k;
  from.z += dz * k;
}
