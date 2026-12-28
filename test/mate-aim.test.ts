import { describe, expect, it } from 'vitest';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { otherSeat, type Seat, SEATS } from '../src/sim/canoe.js';
import { createGuidance, LOOK_REST, MateAim, wrapAngle } from '../src/sim/mate-aim.js';
import { PaddleHands, type Side } from '../src/sim/paddle.js';
import { BAIL_RATE, ComputerPaddler, planLine } from '../src/sim/paddler-ai.js';
import { River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';
import { Run } from '../src/sim/run.js';
import { StrokeArm } from '../src/sim/stroke-script.js';

const DT = 1 / 72;
const deg = (d: number): number => (d * Math.PI) / 180;

describe('where the player wants to go', () => {
  /** Look `yaw(t)` degrees off the bow for `seconds` from a canoe that doesn't turn, and give the aim in degrees. */
  function look(yaw: (t: number) => number, seconds: number, pitch = 0): number {
    const aim = new MateAim();
    const g = createGuidance();
    g.pitch = deg(pitch);
    for (let t = 0; t < seconds; t += DT) {
      g.yaw = deg(yaw(t));
      aim.update(g, 0, DT);
    }
    return (aim.heading * 180) / Math.PI;
  }

  it('is where they look once the look has rested there', () => {
    expect(look(() => 30, LOOK_REST - 0.1)).toBe(0);
    expect(look(() => 30, LOOK_REST + 0.2)).toBeCloseTo(30, 0);
  });

  it('is not changed by glances, by a sweep of the view, or by a head a little askew', () => {
    expect(look((t) => (t % 3 < 0.5 ? 50 : 0), 12)).toBe(0);
    expect(look((t) => 60 * Math.sin(t * 4), 12)).toBeCloseTo(0, 5);
    expect(look(() => 4, 5)).toBe(0);
  });

  it('is not over a shoulder, nor down at the paddle', () => {
    expect(look(() => 100, 4)).toBe(0);
    expect(look(() => 40, 4, -65)).toBe(0);
  });

  it('stays on a spot looked at while she comes round to it', () => {
    const aim = new MateAim();
    const g = createGuidance();
    for (let t = 0; t < 4; t += DT) {
      const heading = deg(Math.min(40, 12 * t));
      g.yaw = deg(40) - heading;
      aim.update(g, heading, DT);
    }
    expect(aim.heading).toBeCloseTo(deg(40), 1);
  });

  it('is where a thumbstick says, whatever they look at, and straight on when it is let go', () => {
    const aim = new MateAim();
    const g = createGuidance();
    g.yaw = deg(40);
    g.stick = -1;
    for (let t = 0; t < 2; t += DT) aim.update(g, 1, DT);
    expect(aim.called).toBe(true);
    expect(aim.heading).toBeLessThan(0.7);
    g.stick = 0.2;
    aim.update(g, 1, DT);
    expect(aim.called).toBe(false);
    expect(aim.heading).toBe(1);
  });

  it('is by thumbstick alone if they chose that', () => {
    const aim = new MateAim();
    const g = createGuidance();
    g.by = 'stick';
    g.yaw = deg(40);
    for (let t = 0; t < 3; t += DT) aim.update(g, 0, DT);
    expect(aim.heading).toBe(0);
  });
});

/** A player who only ever makes forward strokes, with the computer paddler in the other seat. */
class Pair {
  readonly mate: ComputerPaddler;
  readonly arm: StrokeArm;
  /** The player's strength. */
  power = 1;
  private readonly hands = { bow: new PaddleHands(), stern: new PaddleHands() };

  constructor(
    readonly sim: CanoeSim,
    readonly seat: Seat,
  ) {
    this.mate = new ComputerPaddler(otherSeat(seat));
    this.arm = new StrokeArm(seat);
    this.arm.kind = 'forward';
  }

  step(dt = DT): void {
    const { sim, mate, arm, seat } = this;
    arm.update(dt);
    this.hold(seat, arm, dt);
    sim.crew[seat].paddle.power *= this.power;
    mate.update(sim, dt);
    this.hold(mate.seat, mate.arm, dt);
    sim.crew[mate.seat].lean = mate.lean;
    sim.advance(dt, true);
  }

  private hold(seat: Seat, arm: StrokeArm, dt: number): void {
    const left = arm.topHand === 'left' ? arm.top : arm.low;
    this.hands[seat].update(this.sim.crew[seat].paddle, left, left === arm.top ? arm.low : arm.top, seat, dt);
  }
}

function onLake(seat: Seat, side: Side): Pair {
  const sim = new CanoeSim(new River(riverById('lake')));
  const at = { x: 0, z: 0 };
  sim.river.toWorld(20, 0, at);
  sim.reset(at.x, at.z, sim.river.headingAt(20));
  const pair = new Pair(sim, seat);
  pair.arm.side = side;
  return pair;
}

describe('the computer paddler, steering', () => {
  for (const seat of SEATS) {
    for (const side of ['left', 'right'] as const) {
      it(`keeps her straight however the player in the ${seat} pulls on the ${side}`, () => {
        for (const [power, skew, period] of [
          [1, 0, 1.7],
          [0.4, 0, 1.7],
          [1, 0.4, 1.2],
          [0.7, -0.6, 2.3],
        ]) {
          const pair = onLake(seat, side);
          const from = pair.sim.heading;
          pair.power = power;
          pair.arm.skew = skew;
          pair.arm.period = period;
          pair.mate.guide.yaw = 0;
          for (let t = 0; t < 20; t += DT) pair.step();
          // Without it, the hardest of these turned her 95 degrees in the same time.
          expect(Math.abs(wrapAngle(pair.sim.heading - from))).toBeLessThan(deg(10));
          expect(pair.sim.speed).toBeGreaterThan(1);
        }
      });

      it(`brings her round to where the player in the ${seat} looks, paddling on the ${side}`, () => {
        for (const to of [-45, 45]) {
          const pair = onLake(seat, side);
          const target = pair.sim.heading + deg(to);
          for (let t = 0; t < 18; t += DT) {
            pair.mate.guide.yaw = wrapAngle(target - pair.sim.heading);
            pair.step();
          }
          expect(Math.abs(wrapAngle(target - pair.sim.heading))).toBeLessThan(deg(12));
          expect(pair.sim.speed).toBeGreaterThan(1);
        }
      });
    }
  }

  it('turns her for a thumbstick while the player rests, and stops when it is let go', () => {
    for (const seat of SEATS) {
      for (const stick of [-1, 1]) {
        const pair = onLake(seat, 'right');
        const from = pair.sim.heading;
        pair.arm.kind = 'rest';
        pair.mate.guide.stick = stick;
        for (let t = 0; t < 8; t += DT) pair.step();
        expect((pair.sim.heading - from) * stick).toBeGreaterThan(deg(15));
        pair.mate.guide.stick = 0;
        pair.step();
        expect(pair.mate.arm.kind).toBe('rest');
      }
    }
  });

  it('leaves the turning to the player while they draw', () => {
    const pair = onLake('bow', 'right');
    pair.mate.guide.yaw = deg(-40);
    pair.arm.kind = 'draw';
    const from = pair.sim.heading;
    for (let t = 0; t < 6; t += DT) pair.step();
    expect(pair.mate.arm.kind).toBe('draw');
    expect(pair.sim.heading - from).toBeGreaterThan(0.5);
  });

  // The proof that looking is enough: forward strokes, looking down a good line, and what anybody does when a rock has hold of her.
  for (const id of ['willow', 'granite']) {
    for (const seat of SEATS) {
      it(`lets a player in the ${seat} take ${riverById(id).name} by looking where to go`, () => {
        const river = new River(riverById(id));
        const sim = new CanoeSim(river);
        const run = new Run(river);
        run.place(sim);
        const pair = new Pair(sim, seat);
        const line = planLine(river);
        const at = { x: 0, z: 0 };
        const dt = 1 / 60;
        let stuck = 0;
        let t = 0;
        for (; run.phase !== 'finished' && t < 900; t += dt) {
          const ahead = Math.min(river.length, Math.max(0, sim.s + 6 + sim.speed * 1.5));
          river.toWorld(ahead, line[Math.round(ahead)], at);
          pair.mate.guide.yaw = wrapAngle(Math.atan2(at.x - sim.x, sim.z - at.z) - sim.heading);
          if (run.phase === 'capsized') {
            run.update(sim, dt);
            continue;
          }
          // Nose against a rock: back off it, as anybody would.
          if (stuck > 0) stuck += dt;
          else if (sim.speed < 0.25 && t > 6) stuck = dt;
          if (stuck > 6) stuck = 0;
          // Spun right round by a rock, where looks no longer count: draw her back.
          const { yaw } = pair.mate.guide;
          const away = stuck <= 2 && Math.abs(yaw) > deg(75);
          pair.arm.kind = stuck > 2 ? 'back' : away ? 'draw' : 'forward';
          pair.arm.side = !away || yaw > 0 === (seat === 'bow') ? 'right' : 'left';
          // And sit up straight as she leans.
          sim.crew[seat].lean = Math.max(-0.2, Math.min(0.2, -sim.roll * 1.5));
          pair.step(dt);
          if (sim.overboard) sim.pullIn(true, dt);
          if (pair.mate.bailing) sim.water -= BAIL_RATE * dt;
          run.update(sim, dt);
        }
        const r = run.result();
        expect(run.phase).toBe('finished');
        expect(r.capsizes).toBe(0);
        expect(r.medal).not.toBe('none');
      });
    }
  }
});
