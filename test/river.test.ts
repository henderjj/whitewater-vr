import { describe, expect, it } from 'vitest';
import { createWater, River, WATER_LEVELS, type WaterLevel } from '../src/sim/river.js';
import { riverById, RIVERS } from '../src/sim/rivers.js';

const levels = (lake?: boolean): readonly WaterLevel[] => (lake ? ['medium'] : WATER_LEVELS);

describe.each(RIVERS.map((r) => [r.id, r] as const))('the river data for %s', (_id, spec) => {
  it('has a start, gates, bags and a take-out in order, all on the water', () => {
    const river = new River(spec);
    expect(spec.start).toBeGreaterThan(0);
    expect(spec.finish).toBeLessThan(river.length);
    let last = spec.start;
    for (const g of spec.gates) {
      expect(g.s).toBeGreaterThan(last);
      last = g.s;
      expect(Math.abs(g.n) + g.width / 2).toBeLessThan(river.halfAt(g.s) + 0.5);
    }
    expect(last).toBeLessThan(spec.finish);
    for (const p of spec.packs) {
      expect(p.s).toBeGreaterThan(spec.start);
      expect(p.s).toBeLessThan(spec.finish);
      expect(Math.abs(p.n)).toBeLessThan(river.halfAt(p.s));
    }
    expect(spec.medals.gold).toBeLessThan(spec.medals.silver);
    expect(spec.medals.silver).toBeLessThan(spec.medals.bronze);
  });

  it('never crosses itself: every point on the centre line is nearest its own station', () => {
    const river = new River(spec);
    for (let s = 0; s <= river.length; s += 5) {
      const at = { x: 0, z: 0 };
      river.toWorld(s, 0, at);
      river.locate(at.x, at.z, -1, river.loc);
      expect(Math.abs(river.loc.s - s)).toBeLessThan(1.5);
    }
  });

  it('runs downhill and answers with sound numbers everywhere', () => {
    for (const level of levels(spec.lake)) {
      const river = new River(spec, level);
      const w = createWater();
      for (let i = 1; i <= river.length; i++) expect(river.elev[i]).toBeLessThanOrEqual(river.elev[i - 1] + 1e-6);
      for (let s = 0; s <= river.length; s += 2) {
        for (let n = -12; n <= 12; n += 1.5) {
          river.sampleAt(s, n, w);
          for (const v of Object.values(w)) expect(Number.isFinite(v)).toBe(true);
          expect(Math.sqrt(w.vx * w.vx + w.vz * w.vz)).toBeLessThan(8);
        }
      }
    }
  });
});

describe('reading the water', () => {
  it('runs faster at high water and slower in comfort mode', () => {
    const spec = riverById('willow');
    const speed = (level: WaterLevel, pace = 1): number => {
      const w = createWater();
      new River(spec, level, pace).sampleAt(40, 0, w);
      return Math.sqrt(w.vx * w.vx + w.vz * w.vz);
    };
    expect(speed('high')).toBeGreaterThan(speed('medium'));
    expect(speed('medium')).toBeGreaterThan(speed('low'));
    expect(speed('medium', 0.7)).toBeCloseTo(speed('medium') * 0.7, 1);
  });

  it('has eddies whose water does not run downstream, each one a checkpoint', () => {
    for (const spec of RIVERS.filter((r) => !r.lake)) {
      const river = new River(spec);
      const w = createWater();
      expect(river.checkpoints.length).toBeGreaterThan(0);
      for (const c of river.checkpoints) {
        river.sampleAt(c.s, c.n, w);
        const i = Math.round(c.s);
        expect(w.vx * river.tx[i] + w.vz * river.tz[i], `${spec.id} at ${c.s}`).toBeLessThan(0.35);
      }
    }
  });

  it('drowns rocks at high water and bares them at low', () => {
    const count = (level: WaterLevel): number => new River(riverById('granite'), level).obstacles.length;
    expect(count('low')).toBeGreaterThanOrEqual(count('high'));
  });

  it('keeps the lake still', () => {
    const river = new River(riverById('lake'));
    const w = createWater();
    river.sampleAt(30, 0, w);
    expect(Math.abs(w.vx) + Math.abs(w.vz)).toBeLessThan(0.05);
  });
});
