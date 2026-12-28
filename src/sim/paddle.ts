/**
 * The paddle: where it is from where the hands are, and the push its blade
 * gives the canoe. Engine-free. All positions are canoe space
 * (src/sim/canoe.ts).
 *
 * It is one rigid stick, and each hand stays where it took hold of it: one on
 * the T-grip, the other at one place on the shaft. The line between the real
 * hands sets which way it points; when they are nearer or further apart than
 * their places on it, it lies midway between them. A hand taking hold never
 * turns it end for end, unless the blade was up in the air (docs/paddling.md).
 * Turning the top hand turns the blade, as a T-grip does, and a paddle in one
 * hand turns with that hand.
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
/**
 * How much nearer or further apart than their places on the paddle two real
 * hands may be before the lower one's place moves along the shaft, m. With
 * nothing solid to hold, their distance changes all through a stroke. Half of
 * it is the furthest each glove is then drawn from its hand.
 */
export const GRIP_PLAY = 0.15;
/** A scripted lower hand rising this far above the other becomes the top one, m. */
const SWAP_HEIGHT = 0.1;
/** Hands closer than this say nothing about which way the paddle points, m, and once they have been that close they must part to this. */
const MIN_SPREAD = 0.15;
const PARTED = 0.22;
/** A blade up in the air (its direction's height, the sine of 37 degrees) for this long, s: the hands are held for the other way round, so they change ends. */
const UPENDED = 0.6;
const UPENDED_FOR = 0.25;
/** Hands this near level (the sine of 20 degrees) don't say which takes the T-grip of a stowed paddle: it goes as they last held it. */
const LEVEL_HANDS = 0.34;
/** Two hands that take a stowed paddle within this long of each other take it together, s. */
const TOGETHER = 0.4;
/** How much the hand below counts as the one nearer the blade, beside where the blade is. */
const DOWNWARDS = 0.5;
/** A hand taking hold, letting go or coming back into view, or two that part again, move the paddle over this long, s, not at once. */
const SETTLE = 0.12;
/** A hand that moves faster than this between two frames, m/s, over and above this far, m, has been found again by the headset. */
const FOUND_SPEED = 8;
const FOUND_JUMP = 0.06;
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
  /** How far down the shaft the lower hand holds it, m. */
  spread: number;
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
    spread: 0.62,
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

const onShaft = (along: number): number => Math.min(LOWER_HAND_MAX, Math.max(LOWER_HAND_MIN, along));

export type Side = 'left' | 'right';

const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

/** Works out the paddle from the two hands, frame by frame. */
export class PaddleHands {
  /** Which hand has the T-grip. */
  top: Side = 'left';
  /** How far down the shaft the lower hand is, m. */
  spread = 0.62;
  /** Somebody else says which hand has the T-grip (the crewmate's page does, for their paddle): set `top` before each update. */
  told = false;
  /** Hands that still hold on though the headset can't see them. The paddle goes with the other hand, and they find it as they left it. */
  readonly unseen: Record<Side, boolean> = { left: false, right: false };
  /** Times the hands changed ends with the blade in the air, so the change can be felt. */
  changes = 0;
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
  /** Both hands held it last frame, seen or not, and which of them were seen. */
  private pair = false;
  private sawLeft = false;
  private sawRight = false;
  /** Seconds since it was taken from the gunwale. */
  private heldFor = 0;
  /** Which hand had the T-grip when both last held it. */
  private lastTop: Side | null = null;
  /** The hands have been too close together to point the paddle, and haven't parted since. */
  private met = false;
  private upended = 0;
  /** Seconds left of moving to where the hands now have it. */
  private settle = 0;
  private readonly fromGrip: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly fromDir: Vec3 = { x: 0, y: -1, z: 0 };
  private readonly lastLeft: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly lastRight: Vec3 = { x: 0, y: 0, z: 0 };
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;

  /**
   * `left` and `right` are the middles of the fists, or null for a hand that
   * is not holding on (or can't be seen: `unseen`). `leftTurn` and
   * `rightTurn` are the hands' grip poses' rotations; scripted hands have
   * none, their blade is turned for them, and they are exactly where they
   * hold the paddle, so none of the allowances for real hands apply.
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
    const real = leftTurn !== null || rightTurn !== null;
    const pair = (left !== null || this.unseen.left) && (right !== null || this.unseen.right);
    if (!left && !right) {
      if (this.wasHeld && (this.unseen.left || this.unseen.right)) {
        // Held, but by no hand that can be seen: it waits where it is.
        out.vel.x = out.vel.y = out.vel.z = 0;
        this.sawLeft = this.sawRight = false;
        return;
      }
      stowPaddle(out, seat);
      this.lone = null;
      this.wasHeld = this.pair = this.met = false;
      this.sawLeft = this.sawRight = false;
      this.heldFor = this.upended = this.settle = 0;
      this.guard.reset();
      return;
    }
    if (this.wasHeld) copy(this.meant, out.dir);
    copy(out.grip, this.fromGrip);
    copy(out.dir, this.fromDir);
    let turned = false;
    if (left && right) turned = this.byBoth(out, left, right, dt, real, leftTurn, rightTurn);
    else this.byOne(out, (left ?? right)!, left ? 'left' : 'right', left ? leftTurn : rightTurn);
    out.power = pair ? 1 : ONE_HAND_POWER;
    out.spread = this.spread;
    out.held = true;
    if (real && this.wasHeld) {
      const same = (left !== null) === this.sawLeft && (right !== null) === this.sawRight;
      if (!same || this.found(left, this.lastLeft, dt) || this.found(right, this.lastRight, dt)) this.settle = SETTLE;
    }
    if (turned) {
      this.settle = 0;
      this.guard.reset();
    }
    const settling = this.settle > 0;
    if (settling) this.ease(out, dt);
    this.pair = pair;
    this.sawLeft = left !== null;
    this.sawRight = right !== null;
    if (left) copy(left, this.lastLeft);
    if (right) copy(right, this.lastRight);
    this.heldFor += dt;
    copy(out.dir, this.meant);
    // Scripted strokes are laid out to work as they are: only their drawing is kept off the hull (PaddleSystem).
    if (real) this.guard.update(out, dt);
    const reach = PADDLE_LENGTH - BLADE_LENGTH / 2;
    const x = out.grip.x + out.dir.x * reach;
    const y = out.grip.y + out.dir.y * reach;
    const z = out.grip.z + out.dir.z * reach;
    if (!this.wasHeld || turned) {
      out.vel.x = out.vel.y = out.vel.z = 0;
    } else if (dt > 0 && !settling) {
      // Eased over about 40 ms: tracking noise shouldn't shove the boat. Nor should the paddle settling into the hands, so the speed waits for that.
      const k = Math.min(1, dt / 0.04);
      out.vel.x += (clampSpeed((x - this.lastX) / dt) - out.vel.x) * k;
      out.vel.y += (clampSpeed((y - this.lastY) / dt) - out.vel.y) * k;
      out.vel.z += (clampSpeed((z - this.lastZ) / dt) - out.vel.z) * k;
    }
    this.lastX = x;
    this.lastY = y;
    this.lastZ = z;
    this.wasHeld = true;
    out.wide.x = this.wide.x;
    out.wide.y = this.wide.y;
    out.wide.z = this.wide.z;
  }

  /** Both hands on it. Returns whether they have just changed ends with the blade in the air, which turns it round at once. */
  private byBoth(
    out: PaddleState,
    left: Vec3,
    right: Vec3,
    dt: number,
    real: boolean,
    leftTurn: Quat | null,
    rightTurn: Quat | null,
  ): boolean {
    const dx = right.x - left.x;
    const dy = right.y - left.y;
    const dz = right.z - left.z;
    const apart = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const fresh = !this.pair;
    let turned = false;
    if (!real) {
      if (fresh) this.top = dy <= 0 ? 'left' : 'right';
      else if (this.top === 'left' ? dy > SWAP_HEIGHT : dy < -SWAP_HEIGHT) this.top = other(this.top);
    } else if (fresh) {
      if (!this.told) this.top = this.endsFor(out.dir, dx, dy, dz, apart);
      this.met = false;
      this.upended = 0;
    } else if (!this.told) {
      turned = this.changeEnds(out.dir, dx, dy, dz, apart, dt);
    }
    this.lastTop = this.top;

    if (apart > (this.met ? PARTED : MIN_SPREAD)) {
      if (this.met) this.settle = SETTLE;
      const s = (this.top === 'left' ? 1 : -1) / apart;
      out.dir.x = dx * s;
      out.dir.y = dy * s;
      out.dir.z = dz * s;
      this.met = false;
    } else {
      this.met = real;
      if (!this.wasHeld) {
        out.dir.x = 0;
        out.dir.y = -1;
        out.dir.z = 0;
      }
    }
    if (!real) {
      if (apart > MIN_SPREAD) this.spread = onShaft(apart);
      copy(this.top === 'left' ? left : right, out.grip);
    } else {
      // The hands' places are fixed when both have hold; only hands much too near or far apart drag the lower one along.
      this.spread = onShaft(fresh ? apart : Math.min(apart + GRIP_PLAY, Math.max(apart - GRIP_PLAY, this.spread)));
      const back = this.spread / 2;
      out.grip.x = (left.x + right.x) / 2 - out.dir.x * back;
      out.grip.y = (left.y + right.y) / 2 - out.dir.y * back;
      out.grip.z = (left.z + right.z) / 2 - out.dir.z * back;
    }
    this.lone = null;
    const turn = this.top === 'left' ? leftTurn : rightTurn;
    if (turn) this.turnBlade(out.dir, turn, this.top);
    return turned;
  }

  /** One hand on it (or one that can be seen): the paddle keeps pointing the way it did and goes with that hand. */
  private byOne(out: PaddleState, hand: Vec3, side: Side, turn: Quat | null): void {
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
  }

  /**
   * Which hand gets the T-grip as the second one takes hold; (dx, dy, dz) is
   * from the left hand to the right. From the gunwale, the higher one. In the
   * other hand already, the one further from the blade, so that taking hold
   * again never turns the paddle end for end.
   */
  private endsFor(dir: Vec3, dx: number, dy: number, dz: number, apart: number): Side {
    if (this.heldFor < TOGETHER || dir.y > UPENDED) {
      if (this.lastTop !== null && Math.abs(dy) < LEVEL_HANDS * apart) return this.lastTop;
      return dy <= 0 ? 'left' : 'right';
    }
    const towards = dx * dir.x + dy * (dir.y - DOWNWARDS) + dz * dir.z;
    if (Math.abs(towards) < 0.1 * apart) return this.top;
    return towards > 0 ? 'left' : 'right';
  }

  /**
   * Both hands hold on, yet may change ends: when they have met and passed
   * each other along the shaft, which leaves the paddle as it is, and when
   * they have held the blade up in the air for a moment, as raising the lower
   * hand to paddle on the other side does, which turns the paddle round.
   * Returns whether it turned.
   */
  private changeEnds(dir: Vec3, dx: number, dy: number, dz: number, apart: number, dt: number): boolean {
    if (this.met) {
      const along = (dx * dir.x + dy * dir.y + dz * dir.z) * (this.top === 'left' ? 1 : -1);
      if (apart > PARTED && along < 0) this.top = other(this.top);
      this.upended = 0;
      return false;
    }
    this.upended = dir.y > UPENDED ? this.upended + dt : 0;
    if (this.upended < UPENDED_FOR) return false;
    this.upended = 0;
    this.top = other(this.top);
    this.changes++;
    return true;
  }

  /** Has the headset just found this hand somewhere else than it thought? */
  private found(at: Vec3 | null, last: Vec3, dt: number): boolean {
    if (!at || this.told) return false;
    const dx = at.x - last.x;
    const dy = at.y - last.y;
    const dz = at.z - last.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) > FOUND_JUMP + FOUND_SPEED * dt;
  }

  /** Part of the way from where the paddle was to where the hands now have it. */
  private ease(out: PaddleState, dt: number): void {
    const { fromGrip, fromDir } = this;
    const k = Math.min(1, dt / this.settle);
    this.settle = Math.max(0, this.settle - dt);
    out.grip.x = fromGrip.x + (out.grip.x - fromGrip.x) * k;
    out.grip.y = fromGrip.y + (out.grip.y - fromGrip.y) * k;
    out.grip.z = fromGrip.z + (out.grip.z - fromGrip.z) * k;
    // Turned at an even speed.
    const turn = Math.acos(Math.min(1, Math.max(-1, fromDir.x * out.dir.x + fromDir.y * out.dir.y + fromDir.z * out.dir.z)));
    const sin = Math.sin(turn);
    if (sin < 0.01) return;
    const a = Math.sin((1 - k) * turn) / sin;
    const b = Math.sin(k * turn) / sin;
    out.dir.x = fromDir.x * a + out.dir.x * b;
    out.dir.y = fromDir.y * a + out.dir.y * b;
    out.dir.z = fromDir.z * a + out.dir.z * b;
    normalise(out.dir);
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
