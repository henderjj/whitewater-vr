import { Quaternion, Vector3 } from '@iwsdk/core';
import { FIST_AXIS, FIST_CENTRE, FIST_FORWARD, HOLD_CENTRE } from '../sim/fist.js';
import type { FingerCurls } from '../sim/hand-pose.js';

/**
 * Grip locking (see docs/hands.md): while a hand holds a handle (the
 * paddle), its glove is drawn closed on the handle rather
 * than at the controller, with the handle through the middle of the fist,
 * turned only as far as that takes, so it keeps the twist of the player's
 * real hand. It eases between the two over 80 ms on taking hold and letting
 * go.
 *
 * The systems that own the controls say where each one is held by
 * registering a resolver for its kind; OwnHandsSystem locks this player's
 * hands and NetSystem the crewmate's, from which control each hand holds.
 */

/**
 * What a hand holds, as sent to the crewmate (four bits per hand, so up to
 * fifteen kinds). Add one per handle your game has, register a resolver for
 * it in the system that owns the handle, and map the system's `handUse` name
 * to it in `holdKindOf` (net-system.ts). Something drawn in the hand (the
 * bailer) needs a kind only if the crewmate must see that it is held.
 */
export const HoldKind = {
  None: 0,
  /** The paddle's T-grip, and its shaft (PaddleSystem). */
  PaddleTop: 1,
  PaddleLow: 2,
  /** The bailer (AboardSystem): it follows the hand, except where the canoe holds it back. */
  Bailer: 3,
  /** The swimmer's hand (AboardSystem): not locked either. */
  Mate: 4,
} as const;

/** Held for as long as the player squeezes, however far off the real hand is: letting go and taking hold again is what turns a paddle about. */
export const onPaddle = (kind: number): boolean => kind === HoldKind.PaddleTop || kind === HoldKind.PaddleLow;

/**
 * Where a hand at `hand` (scene space) holding a control grips it: the point
 * on the handle's centre line its palm closes round, and which way the
 * handle runs (unit, either sign). A handle that is held with the palm on
 * one side of it (a T-grip, from above) also sets `palm` to the way the palm
 * faces; otherwise the hand closes on it whichever way round is nearer.
 */
export type LockResolver = (hand: Vector3, point: Vector3, axis: Vector3, palm: Vector3) => void;

/** Resolvers by `HoldKind`, registered by the systems that own the controls. */
export const lockResolvers = new Map<number, LockResolver>();

/** Taking hold or letting go eases the drawn hand over this long, s. */
export const LOCK_EASE = 0.08;
/** A hand further than this from what it holds lets go, so the drawn hand never stretches far from the real one, m. Not from the paddle (`onPaddle`). */
export const LOCK_SLIP = 0.25;
/** The pose a hand takes on a handle. */
const CLOSED: FingerCurls = { index: 1, grip: 1, thumb: 1 };

/** One hand's locking state: where it was last held, and how far it is eased onto it. */
export class LockedHand {
  /** 0 at the controller, 1 on the handle. */
  blend = 0;
  /** The real hand's distance from the handle it holds this frame, m (0 when it holds nothing lockable). */
  strain = 0;
  /** The fist's hole axis and centre in this hand's grip space. */
  private readonly fistAxis: Vector3;
  private readonly centre: Vector3;
  /** Where a handle lies in the drawn hand. */
  private readonly holdCentre: Vector3;
  private point = new Vector3();
  private axis = new Vector3(0, 0, -1);
  private kind: number = HoldKind.None;
  private handAxis = new Vector3();
  private palm = new Vector3();
  private forward = new Vector3();
  private fist = new Vector3();
  private turn = new Quaternion();
  private lockQuat = new Quaternion();
  private lockPos = new Vector3();
  private holding = false;
  private sign = 1;

  constructor(readonly side: 'left' | 'right' = 'right') {
    const m = side === 'left' ? -1 : 1;
    this.fistAxis = new Vector3(FIST_AXIS[0] * m, FIST_AXIS[1], FIST_AXIS[2]).normalize();
    this.centre = new Vector3(FIST_CENTRE[0] * m, FIST_CENTRE[1], FIST_CENTRE[2]);
    this.holdCentre = new Vector3(HOLD_CENTRE[0] * m, HOLD_CENTRE[1], HOLD_CENTRE[2]);
  }

  /** How far the drawn hand is onto the handle, eased (0 to 1): how far its fingers close round it (`PosedHand.pose`). */
  get eased(): number {
    return this.blend * this.blend * (3 - 2 * this.blend);
  }

  /**
   * Work out the drawn pose for a hand at `pos`/`quat` (its grip pose) that
   * holds `kind`, into `outPos`/`outQuat` (which may be `pos`/`quat`), and
   * close `curls` round the handle as far as it is eased on. The hand is
   * turned only as far as it takes to lie along the handle. No allocation.
   */
  update(dt: number, kind: number, pos: Vector3, quat: Quaternion, outPos: Vector3, outQuat: Quaternion, curls: FingerCurls | null): void {
    const resolver = kind === HoldKind.None ? undefined : lockResolvers.get(kind);
    this.handAxis.copy(this.fistAxis).applyQuaternion(quat);
    this.fist.copy(this.centre).applyQuaternion(quat).add(pos);
    if (resolver) {
      resolver(this.fist, this.point, this.axis, this.palm.set(0, 0, 0));
      let towards = this.handAxis.dot(this.axis);
      let sure = 0;
      if (this.palm.lengthSq() > 0) {
        // The thumb's end of a fist whose knuckles point as they do now and whose palm faces `palm`.
        const m = this.side === 'left' ? -1 : 1;
        this.forward.set(FIST_FORWARD[0] * m, FIST_FORWARD[1], FIST_FORWARD[2]).applyQuaternion(quat);
        const round = this.forward.cross(this.palm).dot(this.axis) * m;
        sure = Math.abs(round);
        if (sure > 0.2) towards = round;
      }
      const sign = towards < 0 ? -1 : 1;
      if (!this.holding || kind !== this.kind) {
        // Grip it the way round the hand faces as it takes hold, and keep to that...
        this.sign = sign;
      } else if (sure > 0.6 && sign !== this.sign) {
        // ...unless the palm is over it and the hand has plainly come round: ease on again the right way.
        this.sign = sign;
        this.blend = 0;
      }
      if (this.sign < 0) {
        this.axis.negate();
      }
      this.holding = true;
      this.kind = kind;
      this.strain = this.fist.distanceTo(this.point);
      this.blend = Math.min(1, this.blend + dt / LOCK_EASE);
    } else {
      this.holding = false;
      this.strain = 0;
      this.blend = Math.max(0, this.blend - dt / LOCK_EASE);
    }
    if (this.blend <= 0) {
      if (outPos !== pos) outPos.copy(pos);
      if (outQuat !== quat) outQuat.copy(quat);
      return;
    }
    // Letting go: ease back from the handle where it was last held.
    this.turn.setFromUnitVectors(this.handAxis, this.axis);
    this.lockQuat.multiplyQuaternions(this.turn, quat);
    // The handle against the palm.
    this.lockPos.copy(this.holdCentre).applyQuaternion(this.lockQuat);
    this.lockPos.subVectors(this.point, this.lockPos);
    const t = this.eased;
    outPos.lerpVectors(pos, this.lockPos, t);
    outQuat.slerpQuaternions(quat, this.lockQuat, t);
    if (curls) {
      curls.index += (Math.max(curls.index, CLOSED.index) - curls.index) * t;
      curls.grip += (CLOSED.grip - curls.grip) * t;
      curls.thumb += (Math.max(curls.thumb, CLOSED.thumb) - curls.thumb) * t;
    }
  }
}
