import { describe, expect, it } from 'vitest';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { BOATS, SEATS } from '../src/sim/canoe.js';
import { PaddleHands } from '../src/sim/paddle.js';
import { BAIL_RATE, Pilot } from '../src/sim/paddler-ai.js';
import { River, WATER_LEVELS } from '../src/sim/river.js';
import { riverById, RIVERS } from '../src/sim/rivers.js';
import {
  CAPSIZE_PENALTY,
  CAPSIZE_SECONDS,
  clockText,
  GATE_CLEAR,
  GATE_MISSED,
  GATE_PENALTY,
  GhostTrack,
  ghostAt,
  PACK_ABOARD,
  PACK_LOST,
  Run,
} from '../src/sim/run.js';

function setUp(id = 'willow') {
  const river = new River(riverById(id));
  const sim = new CanoeSim(river);
  const run = new Run(river);
  run.place(sim);
  return { river, sim, run };
}
/** Set her down at a station and offset, still. */
function put(river: River, sim: CanoeSim, s: number, n: number): void {
  const at = { x: 0, z: 0 };
  river.toWorld(s, n, at);
  sim.reset(at.x, at.z, river.headingAt(s));
}

describe('the rules of a run', () => {
  it('start the clock once she is under way', () => {
    const { river, sim, run } = setUp();
    run.update(sim, 1);
    expect(run.phase).toBe('ready');
    expect(run.clock).toBe(0);
    put(river, sim, river.spec.start + 4, 0);
    run.update(sim, 0.5);
    run.update(sim, 0.5);
    expect(run.phase).toBe('running');
    expect(run.clock).toBeGreaterThan(0);
  });

  it('count a gate gone through as clear and one gone round as missed', () => {
    const { river, sim, run } = setUp();
    const [a, b] = river.spec.gates;
    put(river, sim, a.s - 1, a.n);
    run.update(sim, 0.1);
    put(river, sim, a.s + 1, a.n);
    run.update(sim, 0.1);
    expect(run.gates[0]).toBe(GATE_CLEAR);
    const wide = b.n + (b.n > 0 ? -1 : 1) * (b.width / 2 + 0.8);
    put(river, sim, b.s - 1, wide);
    run.update(sim, 0.1);
    put(river, sim, b.s + 1, wide);
    run.update(sim, 0.1);
    expect(run.gates[1]).toBe(GATE_MISSED);
  });

  it('go dark on a capsize, cost 15 s and a bag, and put her back at the last eddy', () => {
    const { river, sim, run } = setUp();
    const c = river.checkpoints[0];
    put(river, sim, c.s, c.n);
    run.update(sim, 0.1);
    expect(run.checkpoint).toBe(0);
    run.takePack(0);
    run.takePack(1);
    expect(run.packsAboard).toBe(2);
    put(river, sim, c.s + 30, 0);
    sim.happened.capsized = 'tipped';
    run.update(sim, 0.1);
    expect(run.phase).toBe('capsized');
    sim.happened.capsized = '';
    for (let t = 0; t < CAPSIZE_SECONDS; t += 0.1) run.update(sim, 0.1);
    expect(run.phase).toBe('running');
    expect(Math.abs(sim.s - c.s)).toBeLessThan(6);
    expect(run.packs[1]).toBe(PACK_LOST);
    expect(run.packs[0]).toBe(PACK_ABOARD);
    expect(run.result().total).toBeCloseTo(run.clock + CAPSIZE_PENALTY + GATE_PENALTY * river.spec.gates.length, 5);
  });

  it('finish at the take-out, once', () => {
    const { river, sim, run } = setUp();
    put(river, sim, river.spec.start + 5, 0);
    run.update(sim, 0.1);
    put(river, sim, river.spec.finish + 1, 0);
    run.update(sim, 0.1);
    expect(run.phase).toBe('finished');
    const { clock } = run;
    run.update(sim, 5);
    expect(run.clock).toBe(clock);
  });

  it('write times as a clock does', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(75.9)).toBe('1:15');
  });
});

describe('the ghost', () => {
  it('plays the recorded path back at the same pace, even across a stall', () => {
    const { sim } = setUp();
    const track = new GhostTrack();
    for (let t = 0; t < 10; t += t > 4 && t < 4.1 ? 1.5 : 0.05) {
      sim.x = t * 2;
      track.record(t, sim);
    }
    const at = { x: 0, z: 0, heading: 0 };
    expect(ghostAt(track.points, 3, at)).toBe(true);
    expect(at.x).toBeCloseTo(6, 0);
    expect(ghostAt(track.points, 8, at)).toBe(true);
    expect(at.x).toBeCloseTo(16, 0);
    expect(ghostAt(track.points, 60, at)).toBe(false);
  });
});

/** Two scripted paddlers take every river at every water level in both canoes: if they can, players can. */
describe('every river can be run', () => {
  for (const spec of RIVERS) {
    for (const level of spec.lake ? (['medium'] as const) : WATER_LEVELS) {
      for (const boat of ['steady', 'swift'] as const) {
        it(`${spec.name}, ${level} water, in the ${BOATS[boat].name}`, () => {
          const river = new River(spec, level);
          const sim = new CanoeSim(river);
          sim.boat = BOATS[boat];
          const run = new Run(river);
          run.place(sim);
          const pilot = new Pilot(river);
          const hands = { bow: new PaddleHands(), stern: new PaddleHands() };
          const dt = 1 / 60;
          for (let t = 0; run.phase !== 'finished' && t < 900; t += dt) {
            pilot.update(sim, dt);
            for (const seat of SEATS) {
              const a = pilot.arms[seat];
              const left = a.topHand === 'left' ? a.top : a.low;
              hands[seat].update(sim.crew[seat].paddle, left, left === a.top ? a.low : a.top, seat, dt);
              sim.crew[seat].lean = pilot.leans[seat];
            }
            if (run.phase !== 'capsized') sim.advance(dt, true);
            if (sim.overboard) sim.pullIn(true, dt);
            if (sim.water > 50) sim.water -= BAIL_RATE * dt;
            run.update(sim, dt);
          }
          const r = run.result();
          expect(run.phase).toBe('finished');
          expect(r.capsizes).toBe(0);
          expect(r.gates).toBe(r.gatesTotal);
          expect(['gold', 'silver', 'bronze']).toContain(r.medal);
        });
      }
    }
  }
});
