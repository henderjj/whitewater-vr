import { describe, expect, it } from 'vitest';
import { CanoeSim, MAX_SPIN, WATER_FULL } from '../src/sim/canoe-sim.js';
import { BOATS, SEAT_Z, type Seat, SEATS } from '../src/sim/canoe.js';
import { LOWER_HAND_MAX, PaddleHands, type Side } from '../src/sim/paddle.js';
import { ComputerPaddler } from '../src/sim/paddler-ai.js';
import { River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';
import { type ScriptKind, StrokeArm } from '../src/sim/stroke-script.js';

const DT = 1 / 72;

/** Paddle on the still lake with scripted hands for `seconds`. */
function paddle(strokes: Partial<Record<Seat, [ScriptKind, Side]>>, seconds: number, setup?: (sim: CanoeSim) => void): CanoeSim {
  const sim = new CanoeSim(new River(riverById('lake')));
  const at = { x: 0, z: 0 };
  sim.river.toWorld(30, 0, at);
  sim.reset(at.x, at.z, sim.river.headingAt(30));
  setup?.(sim);
  const arms = { bow: new StrokeArm('bow'), stern: new StrokeArm('stern') };
  const hands = { bow: new PaddleHands(), stern: new PaddleHands() };
  for (let t = 0; t < seconds; t += DT) {
    for (const seat of SEATS) {
      const stroke = strokes[seat];
      if (!stroke) continue;
      const arm = arms[seat];
      [arm.kind, arm.side] = stroke;
      arm.update(DT);
      const left = arm.topHand === 'left' ? arm.top : arm.low;
      hands[seat].update(sim.crew[seat].paddle, left, left === arm.top ? arm.low : arm.top, seat, DT);
    }
    sim.advance(DT, true);
  }
  return sim;
}
/** How far she has gone the way she first pointed. */
function ahead(sim: CanoeSim): number {
  const at = { x: 0, z: 0 };
  const h = sim.river.headingAt(30);
  sim.river.toWorld(30, 0, at);
  return (sim.x - at.x) * Math.sin(h) - (sim.z - at.z) * Math.cos(h);
}
const turned = (sim: CanoeSim): number => sim.heading - sim.river.headingAt(30);

describe('the paddle in the hands', () => {
  const p = (x: number, y: number, z: number) => ({ x, y, z });
  it('keeps its length when the hands drift apart', () => {
    const sim = new CanoeSim(new River(riverById('lake')));
    const out = sim.crew.bow.paddle;
    const hands = new PaddleHands();
    hands.update(out, p(0, 1.1, -1.6), p(0.4, 0.1, -1.8), 'bow', DT);
    expect(hands.spread).toBeLessThanOrEqual(LOWER_HAND_MAX);
    expect(Math.sqrt(out.dir.x ** 2 + out.dir.y ** 2 + out.dir.z ** 2)).toBeCloseTo(1, 5);
  });

  it('swaps the top hand when the other is raised, and not for a wobble', () => {
    const out = new CanoeSim(new River(riverById('lake'))).crew.bow.paddle;
    const hands = new PaddleHands();
    hands.update(out, p(-0.2, 1.1, -1.7), p(0.3, 0.7, -1.7), 'bow', DT);
    expect(hands.top).toBe('left');
    hands.update(out, p(-0.2, 0.9, -1.7), p(0.3, 0.95, -1.7), 'bow', DT);
    expect(hands.top).toBe('left');
    hands.update(out, p(-0.3, 0.7, -1.7), p(0.2, 1.1, -1.7), 'bow', DT);
    expect(hands.top).toBe('right');
  });

  it('is clipped to the gunwale when both hands let go, and weaker in one', () => {
    const out = new CanoeSim(new River(riverById('lake'))).crew.stern.paddle;
    const hands = new PaddleHands();
    hands.update(out, p(0, 1, 1), null, 'stern', DT);
    expect(out.held).toBe(true);
    expect(out.power).toBeLessThan(1);
    hands.update(out, null, null, 'stern', DT);
    expect(out.held).toBe(false);
  });
});

describe('strokes do what a canoeist expects', () => {
  it('two paddlers on opposite sides go forward, nearly straight', () => {
    const sim = paddle({ bow: ['forward', 'right'], stern: ['forward', 'left'] }, 12);
    expect(ahead(sim)).toBeGreaterThan(12);
    expect(sim.speed).toBeGreaterThan(1.4);
    expect(sim.speed).toBeLessThan(3.2);
    expect(Math.abs(turned(sim))).toBeLessThan(0.35);
  });

  it('back strokes go backwards', () => {
    expect(ahead(paddle({ bow: ['back', 'right'], stern: ['back', 'left'] }, 8))).toBeLessThan(-3);
  });

  it('two draws on opposite sides turn her on the spot, prys the other way', () => {
    const draws = paddle({ bow: ['draw', 'right'], stern: ['draw', 'left'] }, 6);
    const prys = paddle({ bow: ['pry', 'right'], stern: ['pry', 'left'] }, 6);
    expect(turned(draws)).toBeGreaterThan(0.6);
    expect(turned(prys)).toBeLessThan(-0.6);
    expect(Math.abs(ahead(draws))).toBeLessThan(2.5);
  });

  it('forward on one side turns her to the other', () => {
    expect(turned(paddle({ bow: ['forward', 'right'], stern: ['forward', 'right'] }, 5))).toBeLessThan(-0.1);
    expect(turned(paddle({ bow: ['forward', 'left'], stern: ['forward', 'left'] }, 5))).toBeGreaterThan(0.1);
  });

  it('a blade held still brakes', () => {
    const push = (sim: CanoeSim): void => {
      const h = sim.heading;
      sim.vx = Math.sin(h) * 2;
      sim.vz = -Math.cos(h) * 2;
    };
    const coast = paddle({}, 3, push);
    const brake = paddle({ bow: ['hold', 'right'], stern: ['hold', 'left'] }, 3, push);
    expect(brake.speed).toBeLessThan(coast.speed * 0.8);
  });

  it('is never turned faster than the comfortable limit for long', () => {
    const sim = paddle({ bow: ['draw', 'right'], stern: ['draw', 'left'] }, 10);
    expect(Math.abs(sim.spin)).toBeLessThan(MAX_SPIN * 1.1);
  });

  it('goes further in the quicker canoe', () => {
    const both = { bow: ['forward', 'right'], stern: ['forward', 'left'] } as const;
    const run = (id: 'steady' | 'swift'): number =>
      ahead(paddle({ bow: [...both.bow], stern: [...both.stern] }, 12, (sim) => void (sim.boat = BOATS[id])));
    expect(run('swift')).toBeGreaterThan(run('steady') * 1.05);
  });

  it('is the same at 72 and 36 frames a second, near enough', () => {
    const dist = (dt: number): number => {
      const sim = new CanoeSim(new River(riverById('lake')));
      const at = { x: 0, z: 0 };
      sim.river.toWorld(30, 0, at);
      sim.reset(at.x, at.z, sim.river.headingAt(30));
      const arm = new StrokeArm('bow');
      arm.kind = 'forward';
      const hands = new PaddleHands();
      for (let t = 0; t < 10; t += dt) {
        arm.update(dt);
        const left = arm.topHand === 'left' ? arm.top : arm.low;
        hands.update(sim.crew.bow.paddle, left, left === arm.top ? arm.low : arm.top, 'bow', dt);
        sim.advance(dt, true);
      }
      return Math.sqrt((sim.x - at.x) ** 2 + (sim.z - at.z) ** 2);
    };
    expect(dist(1 / 36) / dist(1 / 72)).toBeGreaterThan(0.85);
    expect(dist(1 / 36) / dist(1 / 72)).toBeLessThan(1.15);
  });
});

describe('balance and water', () => {
  it('leaning together hard and long tips her over; one paddler alone does not', () => {
    const lean = (bow: number, stern: number): boolean => {
      const sim = paddle({}, 0);
      sim.crew.bow.lean = bow;
      sim.crew.stern.lean = stern;
      for (let t = 0; t < 5; t += DT) {
        sim.advance(DT, true);
        if (sim.happened.capsized !== '') return true;
      }
      return false;
    };
    expect(lean(0.4, 0.4)).toBe(true);
    expect(lean(0.4, 0)).toBe(false);
    expect(lean(0.4, -0.4)).toBe(false);
  });

  it('a full canoe swamps, and only the host says so', () => {
    const sim = paddle({}, 0);
    sim.water = WATER_FULL;
    sim.advance(DT, false);
    expect(sim.happened.capsized).toBe('');
    sim.advance(DT, true);
    expect(sim.happened.capsized).toBe('swamped');
  });

  it('a pinned canoe comes free when both lean to the rock and shove, not when one does', () => {
    const river = new River(riverById('granite'));
    const free = (both: boolean): boolean => {
      const sim = new CanoeSim(river);
      const o = river.obstacles.findIndex((k) => !k.strainer);
      sim.reset(river.obstacles[o].x, river.obstacles[o].z - river.obstacles[o].r - 0.5, 1.57);
      sim.pinned = o;
      sim.pinSide = 1;
      const crew = both ? SEATS : (['bow'] as const);
      const arms = { bow: new StrokeArm('bow'), stern: new StrokeArm('stern') };
      const hands = { bow: new PaddleHands(), stern: new PaddleHands() };
      for (let t = 0; t < 8; t += DT) {
        for (const seat of crew) {
          const arm = arms[seat];
          arm.kind = 'pry';
          arm.side = 'right';
          sim.crew[seat].lean = 0.26;
          arm.update(DT, 0.26);
          const left = arm.topHand === 'left' ? arm.top : arm.low;
          hands[seat].update(sim.crew[seat].paddle, left, left === arm.top ? arm.low : arm.top, seat, DT);
        }
        sim.advance(DT, true);
        if (sim.happened.freed) return true;
      }
      return false;
    };
    expect(free(true)).toBe(true);
    expect(free(false)).toBe(false);
  });

  it('a swimmer is back aboard after a second or so of hauling', () => {
    const sim = paddle({}, 0);
    sim.overboard = 'bow';
    expect(sim.pullIn(true, 0.5)).toBe(false);
    expect(sim.pullIn(true, 0.9)).toBe(true);
    expect(sim.overboard).toBe(null);
  });
});

describe('the computer paddler', () => {
  /** The player (bow) makes `kind` on `side` for `seconds`, then rests. */
  function together(kind: ScriptKind, side: Side, seconds: number, rest = 0) {
    const sim = paddle({}, 0);
    const mate = new ComputerPaddler('stern');
    const arm = new StrokeArm('bow');
    const mine = new PaddleHands();
    const theirs = new PaddleHands();
    for (let t = 0; t < seconds + rest; t += DT) {
      arm.kind = t < seconds ? kind : 'rest';
      arm.side = side;
      arm.update(DT);
      const l = arm.topHand === 'left' ? arm.top : arm.low;
      mine.update(sim.crew.bow.paddle, l, l === arm.top ? arm.low : arm.top, 'bow', DT);
      mate.update(sim, DT);
      const a = mate.arm;
      const ml = a.topHand === 'left' ? a.top : a.low;
      theirs.update(sim.crew.stern.paddle, ml, ml === a.top ? a.low : a.top, 'stern', DT);
      sim.advance(DT, true);
    }
    return { sim, mate };
  }

  it('paddles on the other side with the player, and stops when they stop', () => {
    const going = together('forward', 'right', 8);
    expect(going.mate.arm.side).toBe('left');
    expect(going.mate.arm.kind).toBe('forward');
    expect(going.sim.speed).toBeGreaterThan(1);
    expect(together('forward', 'right', 6, 5).mate.arm.kind).toBe('rest');
  });

  it('brakes when the player keeps a blade still', () => {
    const { sim, mate } = together('forward', 'right', 6);
    expect(mate.arm.kind).toBe('forward');
    const arm = new StrokeArm('bow');
    arm.kind = 'hold';
    const mine = new PaddleHands();
    for (let t = 0; t < 1.2; t += DT) {
      arm.update(DT);
      const l = arm.topHand === 'left' ? arm.top : arm.low;
      mine.update(sim.crew.bow.paddle, l, l === arm.top ? arm.low : arm.top, 'bow', DT);
      mate.update(sim, DT);
      sim.advance(DT, true);
    }
    expect(mate.arm.kind).toBe('hold');
  });

  it('does nothing until the player does', () => {
    expect(together('rest', 'right', 5).mate.arm.kind).toBe('rest');
  });

  it('waits for the player again on a new run', () => {
    const { mate } = together('forward', 'right', 6, 6);
    const fresh = paddle({}, 0);
    for (let t = 0; t < 3; t += DT) {
      mate.update(fresh, DT);
      expect(mate.arm.kind).toBe('rest');
    }
  });

  it('bails a swamped canoe', () => {
    const { sim, mate } = together('rest', 'right', 0.1);
    sim.water = 90;
    mate.update(sim, DT);
    expect(mate.bailing).toBe(true);
    sim.water = 5;
    mate.update(sim, DT);
    expect(mate.bailing).toBe(false);
  });

  it('sits in the stern seat', () => {
    const { sim } = together('forward', 'right', 4);
    expect(Math.abs(sim.crew.stern.paddle.grip.z - SEAT_Z.stern)).toBeLessThan(1.2);
  });
});
