import { Quaternion } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import {
  BLADE_LENGTH,
  createPaddle,
  GRIP_PLAY,
  LOWER_HAND_MAX,
  LOWER_HAND_MIN,
  PADDLE_LENGTH,
  PaddleHands,
  type PaddleState,
  type Vec3,
} from '../src/sim/paddle.js';
import { rng } from '../src/sim/random.js';

const DT = 1 / 72;
const Q = new Quaternion();
/** Past the end of the canoe unless said, where her sides don't hold the paddle back (hull-guard.test.ts). */
const at = (x: number, y: number, z = -4): Vec3 => ({ x, y, z });
const degrees = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z))) * 180) / Math.PI;
const between = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** `d` from `from`, at `angle` degrees above level towards `side`. */
const along = (from: Vec3, d: number, angle: number, side = 1): Vec3 =>
  at(from.x + side * d * Math.cos((angle * Math.PI) / 180), from.y + d * Math.sin((angle * Math.PI) / 180), from.z);

/** One player's real hands on their paddle; null lets go. */
class Player {
  readonly hands = new PaddleHands();
  readonly paddle: PaddleState = createPaddle('bow');
  /** The furthest the paddle turned from one frame to the next, degrees. */
  jump = 0;
  step(left: Vec3 | null, right: Vec3 | null, frames = 1): this {
    for (let i = 0; i < frames; i++) {
      const before = this.paddle.held ? { ...this.paddle.dir } : null;
      this.hands.update(this.paddle, left, right, 'bow', DT, Q, Q);
      if (before) this.jump = Math.max(this.jump, degrees(before, this.paddle.dir));
    }
    return this;
  }
  /** Where the lower glove is on the paddle. */
  get low(): Vec3 {
    const { grip, dir, spread } = this.paddle;
    return at(grip.x + dir.x * spread, grip.y + dir.y * spread, grip.z + dir.z * spread);
  }
}

const TOP = at(-0.1, 0.95);

describe('hands stay where they took hold of the paddle', () => {
  it('through strokes in which the real hands come 24 cm nearer and further apart', () => {
    const p = new Player();
    const seen: number[] = [];
    let off = 0;
    for (let i = 0; i < 72 * 12; i++) {
      const t = (i / 72) * Math.PI * 2;
      const low = along(TOP, 0.62 + 0.12 * Math.sin(t * 0.8), -60 + 15 * Math.sin(t * 0.5));
      p.step(TOP, low);
      seen.push(p.paddle.spread);
      off = Math.max(off, between(p.low, low), between(p.paddle.grip, TOP));
    }
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(1e-9);
    expect(off).toBeLessThanOrEqual(GRIP_PLAY / 2 + 1e-6);
  });

  it('however far apart they are pulled, with both still holding on and the difference shared between them', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -50), 20);
    const far = along(TOP, 1.5, -50);
    p.step(TOP, far, 40);
    expect(p.paddle.power).toBe(1);
    expect(p.paddle.spread).toBeCloseTo(LOWER_HAND_MAX, 6);
    expect(between(p.paddle.grip, TOP)).toBeCloseTo(between(p.low, far), 6);
    p.step(TOP, at(TOP.x + 0.02, TOP.y - 0.02), 40);
    expect(p.paddle.spread).toBeCloseTo(LOWER_HAND_MIN, 6);
    expect(p.jump).toBeLessThan(1);
  });

  it('and are dragged along the shaft only by hands much nearer or further apart, then stay at the new place', () => {
    const p = new Player().step(TOP, along(TOP, 0.4, -50), 20);
    p.step(TOP, along(TOP, 0.75, -50), 20);
    expect(p.paddle.spread).toBeCloseTo(0.75 - GRIP_PLAY, 6);
    p.step(TOP, along(TOP, 0.55, -50), 20);
    expect(p.paddle.spread).toBeCloseTo(0.75 - GRIP_PLAY, 6);
  });
});

describe('the paddle never flips in the hands', () => {
  it('carried across the boat with the blade a little above level', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -60), 20);
    for (let a = -60; a <= 30; a++) p.step(TOP, along(TOP, 0.6, a));
    p.step(TOP, along(TOP, 0.6, 30), 72);
    for (let a = 30; a >= -60; a--) p.step(TOP, along(TOP, 0.6, a));
    expect(p.hands.top).toBe('left');
    expect(p.jump).toBeLessThan(2);
  });

  it('when either hand lets go and takes hold again, higher or lower than the other', () => {
    for (const let_go of ['left', 'right'] as const) {
      for (const angle of [-60, -10, 5, 20, 30]) {
        const p = new Player().step(TOP, along(TOP, 0.6, -5), 60);
        const l = let_go === 'left' ? null : TOP;
        const r = let_go === 'right' ? null : along(TOP, 0.6, -5);
        p.step(l, r, 30);
        const before = { ...p.paddle.dir };
        p.step(TOP, along(TOP, 0.6, angle), 30);
        expect(p.hands.top, `${let_go} ${angle}`).toBe('left');
        expect(degrees(before, p.paddle.dir), `${let_go} ${angle}`).toBeLessThan(60);
        expect(p.jump, `${let_go} ${angle}`).toBeLessThan(25);
      }
    }
  });

  it('when both let go for a moment with the paddle nearly level', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -40), 60).step(TOP, along(TOP, 0.6, 8), 60);
    const before = { ...p.paddle.dir };
    p.step(null, null, 5)
      .step(null, along(TOP, 0.6, 8), 3)
      .step(TOP, along(TOP, 0.6, 8), 30);
    expect(degrees(before, p.paddle.dir)).toBeLessThan(5);
  });

  it('when the hands meet and pass each other along the shaft: they change places on it instead', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -50), 20);
    const before = { ...p.paddle.dir };
    for (let d = 0.6; d >= -0.6; d -= 0.02) p.step(TOP, along(TOP, d, -50));
    expect(p.hands.top).toBe('right');
    expect(degrees(before, p.paddle.dir)).toBeLessThan(1);
  });

  it('while a hand is out of the headset’s sight, or found again somewhere else', () => {
    const low = along(TOP, 0.6, -50);
    const p = new Player().step(TOP, low, 60);
    p.hands.unseen.right = true;
    p.step(TOP, null, 40);
    expect(p.paddle.power).toBe(1);
    p.step(at(TOP.x, TOP.y + 0.1), null, 40);
    expect(p.paddle.grip.y).toBeCloseTo(TOP.y + 0.1, 6);
    p.hands.unseen.left = true;
    p.step(null, null, 40);
    expect(p.paddle.held).toBe(true);
    expect(p.paddle.grip.y).toBeCloseTo(TOP.y + 0.1, 6);
    p.hands.unseen.left = p.hands.unseen.right = false;
    p.step(TOP, along(TOP, 0.62, 15), 40);
    expect(p.hands.top).toBe('left');
    expect(p.paddle.spread).toBeCloseTo(0.6, 6);
    expect(p.jump).toBeLessThan(25);
    // A jump of 40 cm between two frames is the headset's doing, so the paddle glides there and the boat feels nothing.
    const speed = Math.hypot(p.paddle.vel.x, p.paddle.vel.y, p.paddle.vel.z);
    p.step(TOP, along(TOP, 0.62, -30), 4);
    expect(Math.hypot(p.paddle.vel.x, p.paddle.vel.y, p.paddle.vel.z)).toBeCloseTo(speed, 6);
  });

  it('in ten minutes of wild waving, letting go and taking hold, but with the blade in the air', () => {
    const random = rng(7);
    const p = new Player();
    const [l, r, lTo, rTo] = [at(-0.2, 0.9, -1.8), at(0.3, 0.6, -1.8), at(-0.2, 0.9, -1.8), at(0.3, 0.6, -1.8)];
    let holdL = true;
    let holdR = true;
    let turned = 0;
    let worst = 0;
    for (let i = 0; i < 72 * 600; i++) {
      for (const [h, to] of [
        [l, lTo],
        [r, rTo],
      ]) {
        if (random() < 0.02) {
          to.x = random() * 1.4 - 0.7;
          to.y = 0.2 + random() * 1.1;
          to.z = -1.8 - random() * 0.6;
        }
        for (const k of ['x', 'y', 'z'] as const) h[k] += Math.max(-0.02, Math.min(0.02, to[k] - h[k]));
      }
      if (random() < 0.01) holdL = !holdL;
      if (random() < 0.01) holdR = !holdR;
      const held = p.paddle.held;
      const before = { ...p.paddle.dir };
      const changes = p.hands.changes;
      p.step(holdL ? l : null, holdR ? r : null);
      if (!held || !p.paddle.held) continue;
      if (p.hands.changes > changes) {
        turned++;
        expect(before.y).toBeGreaterThan(0.55);
        expect(p.paddle.dir.y).toBeLessThan(0.1);
      } else {
        worst = Math.max(worst, degrees(before, p.paddle.dir));
      }
      expect(Math.hypot(p.paddle.dir.x, p.paddle.dir.y, p.paddle.dir.z)).toBeCloseTo(1, 6);
    }
    expect(turned).toBeGreaterThan(5);
    expect(worst).toBeLessThan(40);
  });
});

describe('changing sides', () => {
  it('raising the lower hand well above the other turns the paddle once, when it has been up a moment', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -55), 30);
    for (let a = -55; a <= 60; a += 2) p.step(TOP, along(TOP, 0.6, a));
    p.step(TOP, along(TOP, 0.6, 60), 30);
    expect(p.hands.changes).toBe(1);
    expect(p.hands.top).toBe('right');
    expect(p.paddle.dir.y).toBeLessThan(-0.8);
    // The blade is now on the left, and stays the right way up from here.
    p.step(TOP, along(TOP, 0.6, 60), 200);
    expect(p.hands.changes).toBe(1);
    expect(p.paddle.grip.x + p.paddle.dir.x * (PADDLE_LENGTH - BLADE_LENGTH / 2)).toBeLessThan(-0.2);
  });

  it('letting go with one hand and taking hold beyond the T-grip slides the paddle through the other', () => {
    const p = new Player().step(TOP, along(TOP, 0.6, -55), 60).step(TOP, null, 40);
    const before = { ...p.paddle.dir };
    p.step(TOP, along(TOP, -0.5, -55), 40);
    expect(p.hands.top).toBe('right');
    expect(degrees(before, p.paddle.dir)).toBeLessThan(1);
    expect(between(p.low, TOP)).toBeLessThan(1e-6);
  });

  it('a stowed paddle goes to the higher hand, whichever squeezes first', () => {
    for (const first of ['left', 'right', 'both'] as const) {
      const p = new Player().step(TOP, along(TOP, 0.6, -50), 60).step(null, null, 10);
      const high = along(TOP, 0.5, 50);
      if (first === 'left') p.step(TOP, null, 8);
      if (first === 'right') p.step(null, high, 8);
      p.step(TOP, high, 30);
      expect(p.hands.top, first).toBe('right');
      expect(p.paddle.dir.y, first).toBeLessThan(-0.7);
    }
  });
});
