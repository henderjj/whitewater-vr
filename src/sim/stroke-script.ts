/**
 * Scripted strokes: where a paddler's two hands go to make a stroke. The
 * computer paddler, the practice crewmate, the keyboard on a flat page and
 * the tests all paddle through this, so they work the same paddle, blade
 * and water as a player's hands do. Engine-free, canoe space.
 */

import { SEAT_Z, type Seat, WATERLINE } from './canoe.js';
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
  private readonly tip: Vec3 = { x: 0.6, y: 0.4, z: 0 };
  private readonly anchor: Vec3 = { x: 0, y: 0.8, z: 0 };
  private readonly goal: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly hold: Vec3 = { x: 0, y: 0, z: 0 };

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
    let deep = pull ? DEEP : CLEAR + 0.12 * Math.sin(Math.PI * t);
    h.x = 0.3 * m;
    h.y = 0.98;
    h.z = z0 - 0.42;
    switch (this.kind) {
      case 'forward':
        g.x = this.across(pull ? t : 1 - ease(t)) * m;
        g.z = z0 + (pull ? -1.0 + 1.05 * t : 0.05 - 1.05 * ease(t));
        break;
      case 'back':
        g.x = this.across(pull ? t : 1 - ease(t)) * m;
        g.z = z0 + (pull ? 0.05 - 1.05 * t : -1.0 + 1.05 * ease(t));
        break;
      case 'draw':
        g.x = (pull ? 1.3 - 0.7 * t : 0.6 + 0.7 * ease(t)) * m;
        g.z = z0 - 0.45;
        break;
      case 'pry':
        g.x = (pull ? 0.6 + 0.7 * t : 1.3 - 0.7 * ease(t)) * m;
        g.z = z0 - 0.45;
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
        g.x = Math.max(0.42, g.x * m) * m;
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
    // Changing sides: up and over the boat first.
    if (tip.x * g.x < 0 && Math.abs(tip.x - g.x) > 0.3) g.y = 0.72;
    else if (Math.abs(tip.x) < 0.5 && this.kind !== 'rest') g.y = Math.max(g.y, 0.6);
    const step = dt > 0 ? TIP_SPEED * dt : 99;
    moveTowards(tip, g, step);
    moveTowards(this.anchor, h, dt > 0 ? 2.2 * dt : 99);
    let dx = tip.x - this.anchor.x;
    let dy = tip.y - this.anchor.y;
    let dz = tip.z - this.anchor.z;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l;
    dy /= l;
    dz /= l;
    const shift = lean * 0.6;
    this.top.x = tip.x - dx * PADDLE_LENGTH + shift;
    this.top.y = tip.y - dy * PADDLE_LENGTH;
    this.top.z = tip.z - dz * PADDLE_LENGTH;
    const spread = 0.64;
    this.low.x = this.top.x + dx * spread;
    this.low.y = this.top.y + dy * spread;
    this.low.z = this.top.z + dz * spread;
    // The hand on the blade's side is the lower one; at rest too.
    if (Math.abs(tip.x) > 0.35) this.topHand = tip.x > 0 ? 'left' : 'right';
  }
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
