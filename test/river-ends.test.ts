import { type BufferGeometry, type Mesh, type Object3D, ShaderMaterial } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { createRiverScenery } from '../src/scene-assets/river-scenery.js';
import { createWaterSurface } from '../src/scene-assets/water.js';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { SEATS } from '../src/sim/canoe.js';
import { PaddleHands } from '../src/sim/paddle.js';
import { StrokeArm } from '../src/sim/stroke-script.js';
import { createWater, River, WATER_LEVELS } from '../src/sim/river.js';
import { RIVERS } from '../src/sim/rivers.js';

/** Every triangle's corners on the flat, by the 4 m square they reach into. */
function floorPlan(groups: Object3D[]): (x: number, z: number) => boolean {
  const cells = new Map<string, number[][]>();
  for (const group of groups) {
    group.traverse((o) => {
      const geometry = (o as Mesh).geometry as BufferGeometry | undefined;
      if (!geometry) return;
      const pos = geometry.getAttribute('position');
      const { index } = geometry;
      const count = index ? index.count : pos.count;
      for (let i = 0; i < count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
        const t = [pos.getX(a), pos.getZ(a), pos.getX(b), pos.getZ(b), pos.getX(c), pos.getZ(c)];
        // Only faces seen from above.
        if ((t[2] - t[0]) * (t[5] - t[1]) - (t[3] - t[1]) * (t[4] - t[0]) >= 0) continue;
        for (let x = Math.floor(Math.min(t[0], t[2], t[4]) / 4); x <= Math.floor(Math.max(t[0], t[2], t[4]) / 4); x++) {
          for (let z = Math.floor(Math.min(t[1], t[3], t[5]) / 4); z <= Math.floor(Math.max(t[1], t[3], t[5]) / 4); z++) {
            const key = `${x},${z}`;
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key)!.push(t);
          }
        }
      }
    });
  }
  return (x, z) =>
    (cells.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []).some((t) => {
      const side = (i: number, j: number) => (t[j] - t[i]) * (z - t[i + 1]) - (t[j + 1] - t[i + 1]) * (x - t[i]);
      return side(0, 2) <= 1e-4 && side(2, 4) <= 1e-4 && side(4, 0) <= 1e-4;
    });
}

describe.each(RIVERS.map((r) => [r.id, r] as const))('the ends of %s', (_id, spec) => {
  it('have water or land everywhere round them, never a gap', () => {
    for (const level of spec.lake ? (['medium'] as const) : WATER_LEVELS) {
      const river = new River(spec, level);
      const covered = floorPlan([createRiverScenery(river).group, createWaterSurface(river, new ShaderMaterial()).group]);
      const wet = floorPlan([createWaterSurface(river, new ShaderMaterial()).group]);
      const at = { x: 0, z: 0 };
      const gaps: string[] = [];
      for (const [end, down] of [
        [0, -1],
        [river.length, 1],
      ]) {
        const half = river.halfAt(end);
        for (let along = -20; along <= half + 45; along += 1.37) {
          for (let n = -half - 45; n <= half + 45; n += 1.37) {
            // Round, as the land is: it stops 74 m from the water.
            if (Math.sqrt(along * along + n * n) > half + 60) continue;
            river.toWorld(end + down * along, n, at);
            if (!covered(at.x, at.z)) gaps.push(`${level} ${(end + down * along).toFixed(0)},${n.toFixed(0)}`);
          }
        }
        // Water right up to the shore the canoe is stopped by.
        for (let a = 0; a <= Math.PI; a += 0.2) {
          for (const r of [0.05, half * 0.5, half]) {
            river.toWorld(end + down * Math.sin(a) * r, Math.cos(a) * r, at);
            expect(wet(at.x, at.z), `${level} water ${r.toFixed(1)} m from the end at ${end}`).toBe(true);
          }
        }
      }
      expect(gaps.slice(0, 5)).toEqual([]);
    }
  });

  it('have still water, which has settled by the last of it', () => {
    const w = createWater();
    for (const level of WATER_LEVELS) {
      const river = new River(spec, level);
      for (const s of [-5, 0, river.length, river.length + 5]) {
        for (let n = -6; n <= 6; n += 2) {
          river.sampleAt(s, n, w);
          expect(Math.abs(w.vx) + Math.abs(w.vz)).toBeLessThan(0.05);
        }
      }
    }
  });

  it.each(WATER_LEVELS)('keep the canoe on the water, drifting or paddled hard at them (%s water)', (level) => {
    const river = new River(spec, level);
    for (const [from, turn, work] of [
      [spec.finish, 0, false],
      [spec.finish, 0, true],
      [spec.finish, 0.5, true],
      [spec.finish, -0.9, true],
      [spec.start, Math.PI, true],
    ] as const) {
      const sim = new CanoeSim(river);
      const at = { x: 0, z: 0 };
      river.toWorld(from, 0, at);
      sim.reset(at.x, at.z, river.headingAt(from) + turn);
      // Over the line as fast as anyone comes.
      sim.vx = Math.sin(sim.heading) * 3.5;
      sim.vz = -Math.cos(sim.heading) * 3.5;
      const hands = { bow: new PaddleHands(), stern: new PaddleHands() };
      const arms = { bow: new StrokeArm('bow'), stern: new StrokeArm('stern') };
      arms.bow.kind = arms.stern.kind = 'forward';
      arms.stern.side = 'left';
      const dt = 1 / 60;
      let far = -Infinity;
      for (let t = 0; t < 90; t += dt) {
        if (work) {
          for (const seat of SEATS) {
            const a = arms[seat];
            a.update(dt);
            const left = a.topHand === 'left' ? a.top : a.low;
            hands[seat].update(sim.crew[seat].paddle, left, left === a.top ? a.low : a.top, seat, dt);
          }
        }
        sim.advance(dt, false);
        const beyond = Math.max(0, -sim.s, sim.s - river.length);
        far = Math.max(far, Math.sqrt(sim.n * sim.n + beyond * beyond) - river.halfAt(sim.s));
      }
      // Her middle never crosses the water's edge: only an end of her rides up on it.
      expect(far, `${from} ${turn} ${work}`).toBeLessThan(0);
      if (!work) expect(sim.speed).toBeLessThan(0.1);
    }
  });
});
