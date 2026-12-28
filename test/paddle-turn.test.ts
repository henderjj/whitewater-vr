import { Quaternion, Vector3 } from '@iwsdk/core';
import { afterEach, describe, expect, it } from 'vitest';
import { FIST_AXIS, FIST_FORWARD, turnBack, turnBy } from '../src/sim/fist.js';
import { createPaddle, PaddleHands, type Side } from '../src/sim/paddle.js';
import { HoldKind, LockedHand, lockResolvers } from '../src/systems/hand-lock.js';

const axisOf = (side: Side) => new Vector3(FIST_AXIS[0] * (side === 'left' ? -1 : 1), FIST_AXIS[1], FIST_AXIS[2]);
const forwardOf = (side: Side) => new Vector3(FIST_FORWARD[0] * (side === 'left' ? -1 : 1), FIST_FORWARD[1], FIST_FORWARD[2]);

/** The grip rotation of a hand whose thumb end and knuckles point these ways. */
function hand(side: Side, thumb: Vector3, knuckles: Vector3): Quaternion {
  const first = new Quaternion().setFromUnitVectors(axisOf(side).normalize(), thumb.clone().normalize());
  const f = forwardOf(side).applyQuaternion(first);
  const angle = Math.atan2(f.clone().cross(knuckles).dot(thumb), f.dot(knuckles));
  return new Quaternion().setFromAxisAngle(thumb.clone().normalize(), angle).multiply(first);
}
const spin = (axis: Vector3, angle: number, q: Quaternion) => new Quaternion().setFromAxisAngle(axis, angle).multiply(q);
const v = (p: { x: number; y: number; z: number }) => new Vector3(p.x, p.y, p.z);
const AHEAD = new Vector3(0, 0, -1);
const UP = new Vector3(0, 1, 0);
// Beside the canoe, where its sides have no say.
const TOP = { x: 0.75, y: 0.98, z: -1.8 };
const LOW = { x: 0.75, y: 0.4, z: -1.8 };

/** Both hands on an upright paddle, the left one over the T-grip. */
function both(top: Quaternion, hands = new PaddleHands()): PaddleHands {
  hands.update(createPaddle('bow'), TOP, LOW, 'bow', 0.011, top, new Quaternion());
  return hands;
}

describe('the paddle turns with the hands', () => {
  it('the fist axes are square to each other, and turning back undoes turning', () => {
    expect(Math.abs(axisOf('right').dot(forwardOf('right')))).toBeLessThan(1e-6);
    const q = new Quaternion(0.3, -0.5, 0.2, 0.7).normalize();
    const out = { x: 0, y: 0, z: 0 };
    turnBy(q, 1, 2, 3, out);
    expect(v(out).distanceTo(new Vector3(1, 2, 3).applyQuaternion(q))).toBeLessThan(1e-9);
    turnBack(q, out.x, out.y, out.z, out);
    expect(v(out).distanceTo(new Vector3(1, 2, 3))).toBeLessThan(1e-9);
  });

  it('the T-grip lies along a fist held palm down over it, and turns with it degree for degree', () => {
    for (const degrees of [0, 20, 45, 80]) {
      const a = (degrees * Math.PI) / 180;
      const hands = new PaddleHands();
      for (let i = 0; i <= 8; i++) both(spin(UP, (a * i) / 8, hand('left', new Vector3(1, 0, 0), AHEAD)), hands);
      const want = new Vector3(1, 0, 0).applyAxisAngle(UP, a);
      expect(v(hands.wide).angleTo(want)).toBeLessThan(1e-3);
    }
  });

  it('a fist held upright, as a controller often is, turns the blade too', () => {
    const upright = hand('left', UP, AHEAD);
    expect(Math.abs(both(upright).wide.x)).toBeCloseTo(1, 3);
    const hands = both(upright);
    for (let i = 1; i <= 6; i++) both(spin(UP, i / 10, upright), hands);
    expect(v(hands.wide).angleTo(new Vector3(1, 0, 0).applyAxisAngle(UP, 0.6))).toBeLessThan(1e-3);
  });

  it('knuckles pointing down the shaft leave the blade as it was, without a jump', () => {
    const hands = both(hand('left', new Vector3(1, 0, 0), AHEAD));
    let last = v(hands.wide);
    for (let i = 1; i <= 60; i++) {
      both(spin(new Vector3(1, 0, 0), (-i / 60) * Math.PI, hand('left', new Vector3(1, 0, 0), AHEAD)), hands);
      expect(v(hands.wide).angleTo(last)).toBeLessThan(0.1);
      last = v(hands.wide);
    }
  });

  it('one hand carries the whole paddle round with it, from where the other let go', () => {
    const hands = new PaddleHands();
    const paddle = createPaddle('bow');
    const top = hand('left', new Vector3(1, 0, 0), AHEAD);
    hands.update(paddle, TOP, LOW, 'bow', 0.011, top, new Quaternion());
    const [dir, wide] = [v(paddle.dir), v(hands.wide)];
    // The paddle takes a moment to settle into the one hand.
    for (let i = 0; i < 12; i++) hands.update(paddle, TOP, null, 'bow', 0.011, top, null);
    expect(v(paddle.dir).distanceTo(dir)).toBeLessThan(1e-6);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0.3, 0.2, 0.9).normalize(), 0.7);
    hands.update(paddle, TOP, null, 'bow', 0.011, turn.clone().multiply(top), null);
    expect(v(paddle.dir).distanceTo(dir.applyQuaternion(turn))).toBeLessThan(1e-6);
    expect(v(hands.wide).distanceTo(wide.applyQuaternion(turn))).toBeLessThan(1e-6);
  });

  it('one hand takes the shaft with an upright fist and the T-grip with a flat one', () => {
    for (const side of ['left', 'right'] as const) {
      const other = side === 'left' ? 'right' : 'left';
      const take = (q: Quaternion) => {
        const hands = new PaddleHands();
        const paddle = createPaddle('bow');
        hands.update(paddle, side === 'left' ? TOP : null, side === 'right' ? TOP : null, 'bow', 0.011, q, q);
        return { hands, paddle };
      };
      const tilted = new Vector3(0.2, 0.9, -0.3).normalize();
      const shaft = take(hand(side, tilted, new Vector3(0, -0.3, -0.9).normalize()));
      expect(shaft.hands.top).toBe(other);
      expect(v(shaft.paddle.dir).angleTo(tilted.clone().negate())).toBeLessThan(1e-6);
      const flat = new Vector3(side === 'left' ? 1 : -1, 0, 0);
      const grip = take(hand(side, flat, AHEAD));
      expect(grip.hands.top).toBe(side);
      expect(Math.abs(v(grip.paddle.dir).dot(flat))).toBeLessThan(1e-6);
      expect(grip.paddle.dir.y).toBeLessThan(-0.8);
      expect(Math.abs(v(grip.hands.wide).dot(flat))).toBeCloseTo(1, 5);
    }
  });
});

describe('the glove on the T-grip', () => {
  afterEach(() => lockResolvers.clear());

  it('closes on it palm down whichever way round the bar is given, even from an upright fist', () => {
    for (const side of ['left', 'right'] as const) {
      for (const sign of [1, -1]) {
        lockResolvers.set(HoldKind.PaddleTop, (_hand, point, axis, palm) => {
          point.set(0, 1, 0);
          axis.set(sign, 0, 0);
          palm.set(0, -1, 0);
        });
        const lock = new LockedHand(side);
        const q = new Quaternion();
        const upright = hand(side, UP, AHEAD);
        for (let i = 0; i < 10; i++) lock.update(0.011, HoldKind.PaddleTop, new Vector3(0, 1, 0), upright, new Vector3(), q, null);
        // Thumbs point at each other over the top of a paddle.
        expect(axisOf(side).applyQuaternion(q).x * (side === 'left' ? 1 : -1)).toBeCloseTo(1, 4);
        expect(forwardOf(side).applyQuaternion(q).z).toBeCloseTo(-1, 4);
      }
    }
  });
});
