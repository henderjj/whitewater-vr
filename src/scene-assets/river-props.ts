import { IcosahedronGeometry, InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, Group } from '@iwsdk/core';
import { rng } from '../sim/random.js';
import { MeshWriter } from './mesh-writer.js';

/** Small repeated things on the river, and what stands round it: gate poles, spray, hills and clouds. */

/** Gate poles hang this far above the water and reach this high, m. */
export const POLE_LOW = 0.28;
export const POLE_HIGH = 2.7;

/** The colour a gate's poles are tinted while it is ahead, cleared or missed (GATE_AHEAD, GATE_CLEAR, GATE_MISSED). */
export const GATE_TINTS = [0x1fa35c, 0xffc21f, 0x8a5a58] as const;

/**
 * Striped poles, two to a gate: the coloured bands, tinted by how the gate
 * went, and the white ones between them. On a lake they stand on floats.
 */
export function createGatePoles(count: number, floating: boolean): { bands: InstancedMesh; whites: InstancedMesh } {
  const colored = new MeshWriter();
  const white = new MeshWriter();
  const bands = 7;
  const step = (POLE_HIGH - POLE_LOW) / bands;
  for (let i = 0; i < bands; i++) {
    const y = POLE_LOW + i * step;
    (i % 2 ? white : colored).log(0, y, 0, 0, y + step, 0, 0.042, 0.042, 7, 0xffffff);
  }
  if (floating) {
    colored.cone(0, -0.12, 0, 0.3, 0.26, 9, 0xffffff, 1, 0.26);
    white.cone(0, 0.14, 0, 0.26, 0.2, 9, 0xffffff, 1, 0.05);
  }
  const make = (w: MeshWriter, name: string) => {
    const mesh = new InstancedMesh(w.build(), new MeshLambertMaterial({ vertexColors: true, flatShading: true }), Math.max(1, count));
    mesh.name = name;
    mesh.count = count;
    mesh.frustumCulled = false;
    return mesh;
  };
  return { bands: make(colored, 'Gates'), whites: make(white, 'Gates White') };
}

/** Drops of water thrown up by blades and rocks: solid little pieces, never sprites. */
export function createSprayDrops(count: number): InstancedMesh {
  const mesh = new InstancedMesh(new IcosahedronGeometry(0.02, 0), new MeshBasicMaterial({ color: 0xf3fbfd }), count);
  mesh.name = 'Spray';
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

/** Hills on the skyline and flat-bottomed clouds, far enough away to turn with the canoe but never get nearer. */
export function createSkyline(): Group {
  const group = new Group();
  group.name = 'Skyline';
  const random = rng(5);
  const w = new MeshWriter();
  const ring = (radius: number, low: number, high: number, count: number, hex: number, snow: number) => {
    const h = Array.from({ length: count }, () => low + random() * (high - low));
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = (i / count) * Math.PI * 2;
      const b = ((i + 1) / count) * Math.PI * 2;
      const m = (a + b) / 2;
      const p = (angle: number, r: number) => [Math.sin(angle) * r, Math.cos(angle) * r];
      const [ax, az] = p(a, radius);
      const [bx, bz] = p(b, radius);
      const [mx, mz] = p(m, radius * 0.93);
      const peak = Math.max(h[i], h[j]) * (0.95 + random() * 0.3);
      // Seen from the middle, so wound to face it: two slopes meeting at a ridge.
      w.tri(ax, -30, az, ax, h[i] * 0.55, az, mx, peak, mz, hex, 1.04);
      w.tri(ax, -30, az, mx, peak, mz, bx, -30, bz, hex, 0.98);
      w.tri(bx, -30, bz, mx, peak, mz, bx, h[j] * 0.55, bz, hex, 0.92);
      if (snow && peak > snow) {
        const t = 1 - (peak - snow) / (peak + 30);
        const at = (x: number, y: number, z: number) => [mx + (x - mx) * (1 - t), peak + (y - peak) * (1 - t), mz + (z - mz) * (1 - t)];
        const l = at(ax, h[i] * 0.2, az);
        const r = at(bx, h[j] * 0.2, bz);
        const k = 0.985;
        w.tri(l[0] * k, l[1], l[2] * k, mx * k, peak * 1.004, mz * k, r[0] * k, r[1], r[2] * k, 0xf4f7fb);
      }
    }
  };
  ring(820, 90, 190, 26, 0x9db4c9, 165);
  ring(640, 45, 105, 30, 0x86a5ab, 0);
  ring(480, 18, 52, 36, 0x7d9f86, 0);
  const hills = new Mesh(w.build(), new MeshBasicMaterial({ vertexColors: true, fog: false }));
  hills.name = 'Hills';
  const c = new MeshWriter();
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + random() * 0.4;
    const r = 560 + random() * 180;
    const y = 190 + random() * 130;
    const size = 24 + random() * 26;
    for (let k = 0; k < 4; k++) {
      const off = (k - 1.5) * size * 0.9;
      const s = size * (k === 1 || k === 2 ? 1 : 0.62);
      c.blob(
        Math.sin(a) * r + Math.cos(a) * off,
        y + (k % 2) * size * 0.12,
        Math.cos(a) * r - Math.sin(a) * off,
        s,
        s * 0.42,
        s,
        0.1,
        random,
        (h) => (h > 0.1 ? 0xffffff : h > -0.4 ? 0xeef3f8 : 0xd3dfea),
      );
    }
  }
  const clouds = new Mesh(c.build(), new MeshBasicMaterial({ vertexColors: true, fog: false }));
  clouds.name = 'Clouds';
  group.add(hills, clouds);
  return group;
}
