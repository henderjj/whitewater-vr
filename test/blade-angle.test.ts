import { describe, expect, it } from 'vitest';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { SEAT_Z } from '../src/sim/canoe.js';
import { Blade, createPaddle, PaddleHands, type PaddleState, squareness } from '../src/sim/paddle.js';
import { River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';
import { type ScriptKind, StrokeArm } from '../src/sim/stroke-script.js';

const DT = 1 / 72;
const rad = (degrees: number): number => (degrees * Math.PI) / 180;

/** Turn the blade about its shaft: `degrees` from lying straight across the canoe. */
function face(p: PaddleState, degrees: number): void {
  const { dir, wide } = p;
  // Across the canoe and square to the shaft, then a quarter turn on from it.
  const l = Math.sqrt(1 - dir.x * dir.x);
  const a = { x: (1 - dir.x * dir.x) / l, y: (-dir.x * dir.y) / l, z: (-dir.x * dir.z) / l };
  const b = { x: dir.y * a.z - dir.z * a.y, y: dir.z * a.x - dir.x * a.z, z: dir.x * a.y - dir.y * a.x };
  const c = Math.cos(rad(degrees));
  const s = Math.sin(rad(degrees));
  wide.x = a.x * c + b.x * s;
  wide.y = a.y * c + b.y * s;
  wide.z = a.z * c + b.z * s;
}

/** An upright paddle in the water beside the bow paddler, turned by `degrees`. */
function upright(degrees: number, vx = 0, vz = 0): PaddleState {
  const p = createPaddle('bow');
  p.held = true;
  p.power = 1;
  p.angled = true;
  Object.assign(p.grip, { x: 0.6, y: 1, z: SEAT_Z.bow - 0.4 });
  Object.assign(p.dir, { x: 0, y: -1, z: 0 });
  Object.assign(p.vel, { x: vx, y: 0, z: vz });
  face(p, degrees);
  return p;
}

describe('how squarely the blade meets the water', () => {
  it('is full anywhere near square, falls as it turns, and leaves almost nothing edge-on', () => {
    const at = (degrees: number): number => squareness(upright(degrees), 0, 1);
    for (const d of [0, 15, 30, -30, 180]) expect(at(d), `${d}`).toBe(1);
    expect(at(45)).toBeGreaterThan(0.8);
    expect(at(60)).toBeLessThan(0.7);
    expect(at(75)).toBeLessThan(at(60));
    expect(at(90)).toBeCloseTo(0.05, 5);
  });

  it('goes by the turn about the shaft, not by how the shaft slants', () => {
    const p = upright(0);
    for (const slant of [-50, -25, 25, 50]) {
      Object.assign(p.dir, { x: 0.2, y: -Math.cos(rad(slant)), z: Math.sin(rad(slant)) });
      const l = Math.sqrt(p.dir.x ** 2 + p.dir.y ** 2 + p.dir.z ** 2);
      Object.assign(p.dir, { x: p.dir.x / l, y: p.dir.y / l, z: p.dir.z / l });
      face(p, 0);
      expect(squareness(p, 0, 1)).toBe(1);
      face(p, 90);
      expect(squareness(p, 0, 1)).toBeLessThan(0.35);
    }
  });

  it('never counts when it is turned off, or with no water moving past', () => {
    const p = upright(90);
    expect(squareness(p, 0, 0)).toBe(1);
    p.angled = false;
    expect(squareness(p, 0, 1)).toBe(1);
  });
});

describe('the push of a turned blade', () => {
  const push = (p: PaddleState, slipX = 0, slipZ = 0): Blade => {
    const blade = new Blade();
    blade.update(p, 'bow', slipX, slipZ, DT);
    return blade;
  };

  it('a forward stroke wants its face across the canoe, a draw along it', () => {
    expect(push(upright(0, 0, 1)).fz).toBeLessThan(-100);
    expect(push(upright(90, 0, 1)).fz).toBeGreaterThan(-10);
    expect(push(upright(90, -1, 0)).fx).toBeGreaterThan(100);
    expect(push(upright(0, -1, 0)).fx).toBeLessThan(10);
  });

  it('a blade held still brakes face on, and slices edge-on', () => {
    expect(push(upright(0), 0, -2).fz).toBeGreaterThan(80);
    expect(push(upright(90), 0, -2).fz).toBeLessThan(10);
  });

  it('a rudder steers on its edge, and does nothing lying flat', () => {
    const trailing = (degrees: number): number => {
      const p = upright(0);
      Object.assign(p.grip, { x: 0.3, y: 0.66, z: SEAT_Z.bow - 0.12 });
      const [x, y, z] = [0.5, -0.8, 0.8];
      const l = Math.sqrt(x * x + y * y + z * z);
      Object.assign(p.dir, { x: x / l, y: y / l, z: z / l });
      face(p, degrees);
      const blade = push(p, 0, -2);
      expect(blade.kind).toBe('rudder');
      return Math.abs(blade.fx);
    };
    expect(trailing(90)).toBeGreaterThan(40);
    expect(trailing(0)).toBeLessThan(trailing(90) * 0.4);
  });
});

/** Paddle alone from the bow for ten seconds with the blade turned `degrees`; how fast she goes. */
function cruise(kind: ScriptKind, degrees: number, angled: boolean): number {
  const sim = new CanoeSim(new River(riverById('lake')));
  const at = { x: 0, z: 0 };
  sim.river.toWorld(30, 0, at);
  sim.reset(at.x, at.z, sim.river.headingAt(30));
  const arm = new StrokeArm('bow');
  arm.kind = kind;
  const hands = new PaddleHands();
  const p = sim.crew.bow.paddle;
  for (let t = 0; t < 10; t += DT) {
    arm.update(DT);
    const left = arm.topHand === 'left' ? arm.top : arm.low;
    hands.update(p, left, left === arm.top ? arm.low : arm.top, 'bow', DT);
    p.angled = angled;
    face(p, degrees);
    sim.advance(DT, true);
  }
  return sim.speed;
}

describe('a whole stroke', () => {
  it('held roughly square loses next to nothing, and edge-on goes almost nowhere', () => {
    const easy = cruise('forward', 90, false);
    expect(cruise('forward', 0, true)).toBeGreaterThan(easy * 0.95);
    expect(cruise('forward', 20, true)).toBeGreaterThan(easy * 0.9);
    expect(cruise('forward', 90, true)).toBeLessThan(easy * 0.5);
  });
});
