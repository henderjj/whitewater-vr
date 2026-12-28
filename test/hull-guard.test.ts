import { type BufferGeometry, Matrix4, Mesh, Quaternion, Raycaster, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { createAvatarLegs } from '../src/scene-assets/avatar.scene-asset.js';
import { createBailer, createCanoe } from '../src/scene-assets/canoe.scene-asset.js';
import { BailerGuard, bailerHome, HELD_BACK, JUG_FOOT } from '../src/sim/bailer.js';
import { GUNWALE_HEIGHT, gunwaleHeight, hullHalfWidth, SEAT_Z, SEATS, WATERLINE } from '../src/sim/canoe.js';
import { bladeInBoat, sideAt, TIP_MOST } from '../src/sim/hull-guard.js';
import { Blade, createPaddle, PADDLE_LENGTH, PaddleHands, type PaddleState } from '../src/sim/paddle.js';

const DT = 1 / 72;
const TURN = new Quaternion();
type P = { x: number; y: number; z: number };
const Z = SEAT_Z.bow - 0.4;

/** Real hands on a paddle whose tip is meant to be at `tip`, from a top hand at `top`. */
function hold(hands: PaddleHands, p: PaddleState, top: P, tip: P, dt = DT): void {
  const d = new Vector3(tip.x - top.x, tip.y - top.y, tip.z - top.z).normalize();
  const low = { x: top.x + d.x * 0.6, y: top.y + d.y * 0.6, z: top.z + d.z * 0.6 };
  hands.update(p, top, low, 'bow', dt, TURN, TURN);
}
const at = (p: PaddleState, a: number): P => ({ x: p.grip.x + p.dir.x * a, y: p.grip.y + p.dir.y * a, z: p.grip.z + p.dir.z * a });

/** How far the shaft goes into the hull's side anywhere, m: 0 when it only touches. */
function through(p: PaddleState): number {
  let worst = 0;
  let last = 0;
  for (let a = 0; a <= PADDLE_LENGTH; a += 0.01) {
    const q = at(p, a);
    const wall = sideAt(q.y, q.z);
    const out = wall > 0 ? Math.abs(q.x) - wall : q.y > 0 ? 9 : last;
    if (wall > 0) worst = Math.max(worst, 0.014 - Math.abs(out));
    last = out;
  }
  return worst;
}

describe("the paddle and the canoe's side", () => {
  it('a blade pulled in against the hull stays outside it, resting on the gunwale', () => {
    for (const side of [-1, 1]) {
      const hands = new PaddleHands();
      const p = createPaddle('bow');
      const top = { x: 0.3 * side, y: 0.95, z: Z };
      for (let i = 0; i < 40; i++) hold(hands, p, top, { x: 0.75 * side, y: 0.7 - i * 0.026, z: Z });
      expect(through(p)).toBe(0);
      expect(hands.guard.touching).toBe(false);
      for (let i = 0; i < 40; i++) hold(hands, p, top, { x: (0.75 - i * 0.008) * side, y: -0.33, z: Z });
      expect(hands.guard.touching).toBe(true);
      expect(through(p)).toBe(0);
      expect(at(p, PADDLE_LENGTH).x * side).toBeGreaterThan(sideAt(0.1, Z) - 0.1);
      expect(bladeInBoat(p)).toBe(false);
    }
  });

  it('never tips it far from the hands, moves it in steps no bigger than a stroke, and leaves the T-grip in the hand', () => {
    const hands = new PaddleHands();
    const p = createPaddle('bow');
    const top = { x: 0.25, y: 0.95, z: Z };
    let last: P | null = null;
    // Out over the side, down, then dragged right across the boat, and back.
    for (let i = 0; i < 400; i++) {
      const x = i < 60 ? 0.8 : i < 230 ? 0.8 - (i - 60) * 0.009 : -0.73 + (i - 230) * 0.009;
      const y = i < 60 ? 0.6 - i * 0.015 : -0.3;
      hold(hands, p, top, { x, y, z: Z });
      const meant = new Vector3(x - top.x, y - top.y, 0).normalize();
      expect(meant.angleTo(new Vector3(p.dir.x, p.dir.y, p.dir.z))).toBeLessThan(TIP_MOST + 0.03);
      expect(p.grip.x).toBeCloseTo(top.x, 9);
      const tip = at(p, PADDLE_LENGTH);
      if (last) expect(Math.hypot(tip.x - last.x, tip.y - last.y)).toBeLessThan(0.12);
      last = tip;
    }
  });

  it('goes through once the hands plainly have, and is free on the other side', () => {
    const hands = new PaddleHands();
    const p = createPaddle('bow');
    const top = { x: 0.1, y: 0.95, z: Z };
    for (let i = 0; i < 30; i++) hold(hands, p, top, { x: 0.8, y: 0.6 - i * 0.03, z: Z });
    expect(hands.guard.where).toBe('right');
    for (let i = 0; i < 90; i++) hold(hands, p, top, { x: 0.8 - i * 0.0085, y: -0.3, z: Z });
    expect(hands.guard.where).toBe('in');
    for (let i = 0; i < 40; i++) hold(hands, p, top, { x: 0.05, y: -0.3, z: Z });
    expect(at(p, PADDLE_LENGTH).x).toBeCloseTo(0.05, 1);
  });

  it('puts a sloppy stroke that comes down just inside the gunwale into the water', () => {
    const hands = new PaddleHands();
    const p = createPaddle('bow');
    const half = hullHalfWidth(Z);
    for (let i = 0; i < 60; i++) {
      const y = Math.max(-0.3, 0.6 - i * 0.03);
      hold(hands, p, { x: 0.2, y: 0.95, z: Z }, { x: half - 0.08 + (0.6 - y) * 0.25, y, z: Z });
    }
    expect(hands.guard.where).toBe('right');
    expect(bladeInBoat(p)).toBe(false);
  });

  it('leaves a paddle held clear alone, and one lifted over to change sides', () => {
    const hands = new PaddleHands();
    const p = createPaddle('bow');
    for (let i = 0; i < 100; i++) {
      hold(hands, p, { x: 0, y: 0.8, z: SEAT_Z.bow - 0.3 }, { x: 0.8 - i * 0.016, y: 0.6, z: SEAT_Z.bow - 1.2 });
      expect(hands.guard.touching).toBe(false);
      expect(hands.guard.where).toBe('clear');
    }
  });

  it('a blade down in the boat has no water to push on', () => {
    const p = createPaddle('bow');
    p.held = true;
    p.power = 1;
    Object.assign(p.grip, { x: 0, y: 0.95, z: Z });
    Object.assign(p.dir, { x: 0.05, y: -0.99, z: 0 });
    p.vel.z = 1;
    const blade = new Blade();
    blade.update(p, 'bow', 0, 0, DT, WATERLINE);
    expect(blade.under).toBe(0);
    Object.assign(p.grip, { x: 0.65 });
    blade.update(p, 'bow', 0, 0, DT, WATERLINE);
    expect(blade.kind).toBe('forward');
    expect(blade.fz).toBeLessThan(-50);
  });
});

/** Edges of one mesh that go through faces of another. */
function crossings(edges: BufferGeometry, faces: Mesh, place: Matrix4): number {
  const pos = (edges.index ? edges.toNonIndexed() : edges).getAttribute('position');
  const ray = new Raycaster();
  const v = [new Vector3(), new Vector3(), new Vector3()];
  const d = new Vector3();
  let n = 0;
  for (let i = 0; i < pos.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k).applyMatrix4(place);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [v[k], v[(k + 1) % 3]];
      const l = a.distanceTo(b);
      if (l < 1e-6) continue;
      // Each edge is met from both ends by the two faces that share it, so faces seen from either side count.
      ray.set(a, d.subVectors(b, a).divideScalar(l));
      ray.far = l;
      n += ray.intersectObject(faces, false).length;
    }
  }
  return n;
}

describe('the bailer', () => {
  it('hangs clear of the canoe and of the paddler', () => {
    const canoe = createCanoe(0xb23a2c);
    const hull = canoe instanceof Mesh ? canoe : (canoe as Mesh);
    const jug = createBailer();
    const legs = createAvatarLegs();
    for (const seat of SEATS) {
      const home = bailerHome(seat, { x: 0, y: 0, z: 0 });
      const place = new Matrix4().makeTranslation(home.x, home.y, home.z);
      expect(crossings(jug.geometry, hull, place), `${seat} jug through the canoe`).toBe(0);
      const back = place.clone().invert();
      expect(crossings(hull.geometry, jug, back), `canoe through the ${seat} jug`).toBe(0);
      const sit = new Matrix4().makeTranslation(0, 0, SEAT_Z[seat]);
      expect(crossings(legs.geometry, jug, back.clone().multiply(sit)), `${seat} legs through the jug`).toBe(0);
    }
  });

  const UP = { x: 0, y: 1, z: 0 };
  const half = hullHalfWidth(Z);
  function carry(path: P[], up = UP): { guard: BailerGuard; hand: P } {
    const guard = new BailerGuard();
    guard.take(path[0]);
    let hand = path[0];
    for (let i = 0; i < 10; i++) guard.update(hand, up, DT);
    for (let k = 1; k < path.length; k++) {
      for (let i = 1; i <= 60; i++) {
        const t = i / 60;
        const [a, b] = [path[k - 1], path[k]];
        hand = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
        guard.update(hand, up, DT);
        const off = Math.hypot(hand.x - guard.at.x, hand.y - guard.at.y, hand.z - guard.at.z);
        expect(off).toBeLessThan(HELD_BACK + 0.06);
      }
    }
    return { guard, hand };
  }

  it('stops at the side, from inside and from outside', () => {
    const inside = carry([
      { x: -0.05, y: 0.3, z: Z },
      { x: -half + 0.02, y: 0.3, z: Z },
    ]).guard;
    expect(inside.touching).toBe(true);
    expect(inside.at.x).toBeGreaterThan(-half + 0.08);
    const outside = carry([
      { x: -half - 0.3, y: 0.35, z: Z },
      { x: -half - 0.02, y: 0.35, z: Z },
    ]).guard;
    expect(outside.touching).toBe(true);
    expect(outside.at.x).toBeLessThan(-half - 0.06);
  });

  it('stands on the floor and the seat rather than in them', () => {
    const floor = carry([
      { x: 0, y: 0.4, z: Z },
      { x: 0, y: 0.1, z: Z },
    ]).guard;
    expect(floor.at.y).toBeGreaterThan(JUG_FOOT);
    const seat = carry([
      { x: 0, y: 0.6, z: SEAT_Z.bow + 0.09 },
      { x: 0, y: 0.35, z: SEAT_Z.bow + 0.09 },
    ]).guard;
    expect(seat.touching).toBe(true);
    expect(seat.at.y).toBeGreaterThan(0.42);
  });

  it('is lifted over the side freely, and comes through to a hand that has gone past', () => {
    const over = carry([
      { x: -0.1, y: 0.3, z: Z },
      { x: -0.1, y: gunwaleHeight(Z) + 0.3, z: Z },
      { x: -0.85, y: gunwaleHeight(Z) + 0.3, z: Z },
    ]);
    expect(over.guard.touching).toBe(false);
    expect(over.guard.at.x).toBeCloseTo(over.hand.x, 3);
    const past = carry([
      { x: -0.1, y: GUNWALE_HEIGHT - 0.1, z: Z },
      { x: -0.85, y: GUNWALE_HEIGHT - 0.1, z: Z },
      { x: -0.9, y: GUNWALE_HEIGHT - 0.1, z: Z },
    ]);
    expect(past.guard.at.x).toBeCloseTo(past.hand.x, 2);
  });
});
