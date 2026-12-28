import { describe, expect, it } from 'vitest';
import { CanoeSim, SHOVE_MOST } from '../src/sim/canoe-sim.js';
import { SEAT_Z, WATERLINE } from '../src/sim/canoe.js';
import { type PaddleState, PADDLE_LENGTH } from '../src/sim/paddle.js';
import { ComputerPaddler } from '../src/sim/paddler-ai.js';
import { obstacleReach, River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';
import { Lessons, tipFor } from '../src/sim/tips.js';

const DT = 1 / 72;

/** On the lake, `gap` m from the middle of the canoe to the right bank, still. */
function besideBank(gap: number): CanoeSim {
  const sim = new CanoeSim(new River(riverById('lake')));
  const at = { x: 0, z: 0 };
  sim.river.toWorld(40, sim.river.halfAt(40) - gap, at);
  sim.reset(at.x, at.z, sim.river.headingAt(40));
  return sim;
}

/** Point a paddle so its tip is at a place, from hands over the boat, its blade moving at `vx` across the canoe. */
function setTip(p: PaddleState, x: number, y: number, z: number, vx: number, power = 1): void {
  p.held = true;
  p.power = power;
  const rise = 0.9 - y;
  const out = Math.sqrt(PADDLE_LENGTH ** 2 - rise ** 2);
  p.dir.x = (Math.sign(x) * out) / PADDLE_LENGTH;
  p.dir.y = -rise / PADDLE_LENGTH;
  p.dir.z = 0;
  p.grip.x = x - p.dir.x * PADDLE_LENGTH;
  p.grip.y = 0.9;
  p.grip.z = z;
  p.vel.x = vx;
  p.vel.y = p.vel.z = 0;
}

/** The bow reaches for the bank and pushes out at 0.6 m/s for `seconds`; how far off she has come 1 s after. */
function push(gap: number, power = 1, dt = DT, seconds = 0.7): { off: number; turned: number; speed: number; most: number } {
  const sim = besideBank(gap);
  const { bow } = sim.crew;
  const heading = sim.heading;
  let speed = 0;
  let most = 0;
  for (let t = 0; t < seconds; t += dt) {
    setTip(bow.paddle, 0.75 + 0.6 * t, WATERLINE - 0.1, SEAT_Z.bow - 0.3, 0.6, power);
    sim.advance(dt, true);
    speed = Math.max(speed, sim.speed);
    most = Math.max(most, bow.blade.shove);
  }
  bow.paddle.held = false;
  for (let t = 0; t < 1; t += dt) sim.advance(dt, true);
  return { off: sim.river.halfAt(sim.s) - gap - sim.n, turned: sim.heading - heading, speed, most };
}

describe('shoving off a bank', () => {
  it('moves her off it and swings that end away', () => {
    const { off, turned, speed, most } = push(0.8);
    expect(off).toBeGreaterThan(0.1);
    expect(turned).toBeLessThan(-0.08);
    expect(speed).toBeLessThan(1.5);
    expect(most).toBeGreaterThan(120);
    expect(most).toBeLessThanOrEqual(SHOVE_MOST);
  });

  it('is a dry push too: more than the same stroke in open water gives', () => {
    expect(push(0.8).off).toBeGreaterThan(push(6).off * 1.5);
  });

  it('does less with one hand, and much the same at 36 frames a second', () => {
    expect(push(0.8, 0.4).off).toBeLessThan(push(0.8).off * 0.9);
    expect(push(0.8, 0.4).most).toBeLessThanOrEqual(SHOVE_MOST * 0.4);
    const slow = push(0.8, 1, 1 / 36).off;
    expect(slow / push(0.8).off).toBeGreaterThan(0.75);
    expect(slow / push(0.8).off).toBeLessThan(1.3);
  });

  it('works whichever way the blade faces', () => {
    const sim = besideBank(0.8);
    const { paddle, blade } = sim.crew.bow;
    paddle.angled = true;
    // Edge-on to a push straight out.
    Object.assign(paddle.wide, { x: 1, y: 0, z: 0 });
    let most = 0;
    for (let t = 0; t < 0.7; t += DT) {
      setTip(paddle, 0.75 + 0.6 * t, WATERLINE - 0.1, SEAT_Z.bow - 0.3, 0.6);
      sim.advance(DT, true);
      if (blade.shove > most) {
        most = blade.shove;
        expect(blade.bite === 1 || blade.strength < 0.3).toBe(true);
      }
    }
    expect(most).toBeGreaterThan(120);
  });

  it('does nothing for a blade only lowered on to it, or pulled away', () => {
    for (const vx of [0, -0.6]) {
      const sim = besideBank(0.8);
      for (let t = 0; t < 0.5; t += DT) {
        setTip(sim.crew.bow.paddle, 1 + vx * t * 0.5, WATERLINE - 0.1, SEAT_Z.bow, vx);
        sim.advance(DT, true);
        expect(sim.crew.bow.blade.shove).toBe(0);
      }
    }
  });

  it('knocks once as the blade meets it, and says how far in the hands are', () => {
    const sim = besideBank(0.8);
    const { paddle, blade } = sim.crew.bow;
    let knocks = 0;
    for (let i = 0; i < 20; i++) {
      setTip(paddle, 0.9, WATERLINE + (i < 5 ? 0.6 : -0.1), SEAT_Z.bow, 0);
      sim.advance(DT, true);
      if (blade.struck) knocks++;
    }
    expect(knocks).toBe(1);
    expect(blade.into).toBeGreaterThan(0.05);
  });
});

describe('shoving off a rock', () => {
  const river = new River(riverById('granite'));
  const rock = river.obstacles.find((o) => !o.strainer && o.top > 0.5)!;

  /** Alongside the rock, which is `gap` m clear of her side on the right. */
  function beside(gap: number): CanoeSim {
    const sim = new CanoeSim(river);
    sim.reset(rock.x - rock.r - 0.45 - gap, rock.z + SEAT_Z.bow * -1, 0);
    return sim;
  }

  it('fends her off when she is carried on to a blade held out', () => {
    const drift = (held: boolean): number => {
      const sim = beside(0.35);
      sim.vx = 1.5;
      const from = sim.x;
      let closest = 0;
      for (let t = 0; t < 1; t += DT) {
        if (held) setTip(sim.crew.bow.paddle, 0.8, WATERLINE - 0.2, SEAT_Z.bow, 0);
        sim.advance(DT, false);
        closest = Math.max(closest, sim.x - from);
      }
      return closest;
    };
    expect(drift(true)).toBeLessThan(drift(false) - 0.05);
  });

  it('is as wide as it is drawn, and a paddle over its top misses it', () => {
    expect(obstacleReach(rock, rock.top + 0.01)).toBe(0);
    expect(obstacleReach(rock, rock.top - 0.1)).toBeLessThan(obstacleReach(rock, -0.3));
  });
});

describe('the crew beside something solid', () => {
  it('the computer paddler shoves its own end off when she is stuck there', () => {
    const sim = besideBank(0.75);
    const mate = new ComputerPaddler('stern');
    const { blade } = sim.crew.bow;
    blade.strokes = 1;
    mate.update(sim, DT);
    blade.strokes = 2;
    mate.update(sim, DT);
    expect(mate.arm.kind).toBe('pry');
    expect(mate.arm.side).toBe('right');
  });

  it('it helps when the player shoves off', () => {
    const sim = besideBank(8);
    const mate = new ComputerPaddler('stern');
    const { blade } = sim.crew.bow;
    blade.sinceShove = 0;
    blade.awayX = -1;
    blade.awayZ = 0;
    mate.update(sim, DT);
    expect([mate.arm.kind, mate.arm.side]).toEqual(['draw', 'left']);
    blade.awayX = 0;
    blade.awayZ = 1;
    mate.update(sim, DT);
    expect(mate.arm.kind).toBe('back');
  });

  it('a tip says how', () => {
    const say = (gap: number, keys = false): string =>
      tipFor(
        { sim: besideBank(gap), mine: 'bow', phase: 'running', moored: false, lake: false, keys, solo: true, mate: 'look' },
        new Lessons(),
      );
    expect(say(0.8)).toContain('on your right');
    expect(say(0.8, true)).toContain('hold C');
    expect(say(5)).toBe('');
  });
});
