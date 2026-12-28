import { describe, expect, it } from 'vitest';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { BOATS, otherSeat, type Seat, SEATS } from '../src/sim/canoe.js';
import { wrapAngle } from '../src/sim/mate-aim.js';
import { PaddleHands, type Side } from '../src/sim/paddle.js';
import { ComputerPaddler } from '../src/sim/paddler-ai.js';
import { River, WATER_LEVELS } from '../src/sim/river.js';
import { riverById, RIVERS } from '../src/sim/rivers.js';
import { StrokeArm } from '../src/sim/stroke-script.js';

const DT = 1 / 60;
/** Turned further than this from downstream, she has been spun, rad. */
const SPUN = 1.4;

/**
 * A player and the computer paddler line up early for a gate: from station
 * `from`, `n` off the centre, they steer to get level with it within about
 * `within` m, as people do, rather than straight at it. Were they spun round?
 */
function spunLiningUp(river: River, gate: number, from: number, n: number, within: number, seat: Seat, side: Side): boolean {
  const g = river.spec.gates[gate];
  const sim = new CanoeSim(river);
  sim.boat = BOATS.steady;
  const at = { x: 0, z: 0 };
  river.toWorld(from, n, at);
  sim.reset(at.x, at.z, river.headingAt(from));
  sim.vx = sim.here.vx * 1.4;
  sim.vz = sim.here.vz * 1.4;
  const me = new StrokeArm(seat);
  me.side = side;
  me.period = 1.6;
  me.kind = 'forward';
  const mate = new ComputerPaddler(otherSeat(seat));
  mate.aim.hold(sim.heading);
  const hands = { bow: new PaddleHands(), stern: new PaddleHands() };
  const out = (side === 'right' ? 1 : -1) * (seat === 'bow' ? 1 : -1);
  for (let t = 0; t < 30 && sim.s < g.s; t += DT) {
    const want = river.headingAt(sim.s) + Math.atan2(g.n - sim.n, Math.max(1.5, Math.min(within, g.s - sim.s)));
    mate.guide.yaw = wrapAngle(want - sim.heading);
    const off = mate.guide.yaw - sim.spin * 0.5;
    if (!me.pulling) me.kind = Math.abs(off) <= 0.3 ? 'forward' : off * out > 0 ? 'draw' : 'pry';
    me.update(DT);
    mate.update(sim, DT);
    for (const s of SEATS) {
      const a = s === seat ? me : mate.arm;
      const left = a.topHand === 'left' ? a.top : a.low;
      hands[s].update(sim.crew[s].paddle, left, left === a.top ? a.low : a.top, s, DT);
    }
    sim.advance(DT, true);
    if (sim.overboard) sim.pullIn(true, DT);
    if (Math.abs(wrapAngle(sim.heading - river.headingAt(sim.s))) > SPUN) return true;
  }
  return false;
}

describe('lining up for a gate', () => {
  it.each(WATER_LEVELS)('does not spin her round before the fifth gate on Granite Creek, %s water', (level) => {
    const river = new River(riverById('granite'), level);
    let spun = 0;
    let all = 0;
    // From just past the fallen tree.
    for (const n of [-3, -2, -1, -0.5, 0]) {
      for (const within of [3, 5, 8]) {
        for (const seat of SEATS) {
          for (const side of ['left', 'right'] as const) {
            all++;
            if (spunLiningUp(river, 4, 190, n, within, seat, side)) spun++;
          }
        }
      }
    }
    expect(spun / all).toBeLessThan(0.06);
  });

  it('never leads through an eddy that ends just before the gate', () => {
    for (const spec of RIVERS) {
      const river = new River(spec);
      for (const g of spec.gates) {
        for (const f of spec.features) {
          if (f.kind !== 'eddy') continue;
          const end = f.s + f.length;
          if (end > g.s || end < g.s - 18) continue;
          const edge = river.halfAt(end) - f.out;
          expect(g.n * f.side, `${spec.id}: the gate at ${g.s} and the eddy at ${f.s}`).toBeLessThan(edge);
        }
      }
    }
  });
});
