import { type BufferGeometry, Group, Mesh, MeshLambertMaterial } from '@iwsdk/core';
import { rng } from '../sim/random.js';
import { type BankKind, createWater, type Located, type River, ROCK_WIDE, rockHeight, shoreHeight } from '../sim/river.js';
import { MeshWriter } from './mesh-writer.js';
import { POLE_HIGH } from './river-props.js';

/**
 * A river's banks, rocks and trees, built from the same data that moves the
 * canoe (src/sim/river.ts): low-poly, vertex-coloured, one mesh for every
 * stretch of about fifty metres so what is out of view isn't drawn.
 * Deterministic for a given river and water level.
 */

const CHUNK = 50;
/** Across the bank from the water's edge, m: fine near the water, where it is looked at from close by. */
const STRIP = [-1.4, 0, 0.7, 1.8, 3.6, 6.5] as const;
/** The wider land is a grid, sunk under the strip where they meet. */
const CELL = 4.5;
const LAND_FROM = 5;
const LAND_TO = 74;

const COLORS = {
  sand: 0xc9b58a,
  pebble: 0x9d988c,
  wet: 0x6f6a5f,
  grass: 0x7fa650,
  grassLight: 0x97b85c,
  grassDark: 0x5f8a45,
  moss: 0x55793c,
  rock: 0x8d8a86,
  rockLight: 0xa7a39c,
  rockDark: 0x5c5a58,
  cliff: 0xa88a6c,
  cliffLight: 0xc2a27e,
  cliffDark: 0x7f6852,
  trunk: 0x6b4c33,
  pine: 0x35653f,
  pineLight: 0x47804a,
  leaf: 0x76a544,
  leafLight: 0x9cbf55,
  gold: 0xd6a63f,
  dead: 0x8b7560,
  tent: 0xe07b39,
  flag: 0x2f7fd0,
  white: 0xf2ede2,
  wood: 0x9a6b3f,
} as const;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Smooth value noise on the ground plane, -1 to 1. */
function noise(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  return mix(mix(hash(xi, zi), hash(xi + 1, zi), u), mix(hash(xi, zi + 1), hash(xi + 1, zi + 1), u), v);
}
function hash(x: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

/** The land's height above the medium-water surface, `d` m from the water's edge. */
export function landHeight(kind: BankKind, d: number, x: number, z: number): number {
  if (d <= 0) return shoreHeight(d);
  const bumps = noise(x * 0.11, z * 0.11) * 0.6 + noise(x * 0.031, z * 0.031);
  const beach = shoreHeight(d);
  if (kind === 'canyon') {
    // A little ledge of fallen stone, then the wall, then a rough top.
    const wall = clamp01((d - 2.2) / 5.5);
    return beach + wall * wall * (3 - 2 * wall) * (11 + 3.5 * bumps) + Math.max(0, d - 8) * 0.12 + Math.max(0, d - 2.2) * 0.1 * bumps;
  }
  const hills = kind === 'forest' ? 0.2 : 0.075;
  const far = Math.max(0, d - 2.2);
  return beach + far * hills + Math.min(1, far / 8) * bumps * (kind === 'forest' ? 1.5 : 0.7) + Math.max(0, d - 28) * 0.1;
}

/** Banks blend into each other over a few metres. */
function heightAt(river: River, s: number, d: number, x: number, z: number): number {
  const a = river.bankAt(s - 9);
  const b = river.bankAt(s);
  const c = river.bankAt(s + 9);
  const base = river.elev[Math.min(river.length, Math.max(0, Math.round(s)))] - river.rise;
  if (a === b && b === c) return base + landHeight(b, d, x, z);
  return base + (landHeight(a, d, x, z) + 2 * landHeight(b, d, x, z) + landHeight(c, d, x, z)) / 4;
}

function landColor(kind: BankKind, d: number, above: number, x: number, z: number, steep: number): number {
  const v = noise(x * 0.35, z * 0.35);
  if (above < 0.1) return COLORS.wet;
  if (d < 1.9 + v * 0.7) return kind === 'canyon' ? COLORS.rock : v > 0.1 ? COLORS.sand : COLORS.pebble;
  if (kind === 'canyon' && steep > 0.55) {
    // Bands of stone.
    const band = Math.sin(above * 1.7 + v * 1.2);
    return band > 0.45 ? COLORS.cliffLight : band < -0.35 ? COLORS.cliffDark : COLORS.cliff;
  }
  if (steep > 0.9) return COLORS.rock;
  return v > 0.35 ? COLORS.grassLight : v < -0.35 ? (kind === 'forest' ? COLORS.moss : COLORS.grassDark) : COLORS.grass;
}

export interface Scenery {
  group: Group;
  triangles: number;
  dispose(): void;
}

export function createRiverScenery(river: River): Scenery {
  const chunks = Math.ceil(river.length / CHUNK);
  const writers = Array.from({ length: chunks }, () => new MeshWriter());
  const writerAt = (s: number) => writers[Math.min(chunks - 1, Math.max(0, Math.floor(s / CHUNK)))];
  strips(river, writerAt);
  land(river, writerAt);
  rocks(river, writerAt);
  trees(river, writerAt);
  endWoods(river, writerAt);
  landmarks(river, writerAt);

  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const group = new Group();
  group.name = 'River Scenery';
  const geometries: BufferGeometry[] = [];
  let triangles = 0;
  writers.forEach((w, i) => {
    if (w.triangles === 0) return;
    triangles += w.triangles;
    const geometry = w.build();
    geometries.push(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = `Banks ${i + 1}`;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  });
  return {
    group,
    triangles,
    dispose() {
      for (const g of geometries) g.dispose();
      material.dispose();
    },
  };
}

type WriterAt = (s: number) => MeshWriter;
const p = { x: 0, z: 0 };

/** How far out from the plain cross-section a bank's corner strays, m. */
function wobble(s: number, side: -1 | 1, c: number): number {
  return c > 1 ? noise(s * 0.4 + c * 7, side * 9 + c) * 0.35 * Math.min(1, c / 3) : 0;
}

/** The banks beside the water, following it, and round both ends. */
function strips(river: River, writerAt: WriterAt): void {
  const step = 2;
  const rows = Math.ceil(river.length / step);
  for (const side of [-1, 1] as const) {
    strip(river, writerAt, rows, side > 0, (r, c, out) => {
      const s = Math.min(river.length, r * step);
      out.s = s;
      out.d = STRIP[c] + wobble(s, side, c);
      out.n = side * (river.halfAt(s) + out.d);
    });
  }
  for (const end of [-1, 1] as const) {
    const from = end < 0 ? 0 : river.length;
    const half = river.halfAt(from);
    const turns = Math.ceil((Math.PI * half) / step);
    strip(river, writerAt, turns, end > 0, (r, c, out) => {
      // From the right bank round to the left, meeting both corner for corner.
      const t = r / turns;
      const round = Math.sin(Math.PI * t);
      out.d = STRIP[c] + mix(wobble(from, 1, c), wobble(from, -1, c), t) + wobble(from + end * r * 3, 1, c) * round;
      out.s = from + end * round * (half + out.d);
      out.n = Math.cos(Math.PI * t) * (half + out.d);
    });
  }
}

/** A band of bank `rows` long: `place` gives each corner's station and offset, and how far it is from the water's edge. */
function strip(
  river: River,
  writerAt: WriterAt,
  rows: number,
  outToRight: boolean,
  place: (r: number, c: number, out: { s: number; n: number; d: number }) => void,
): void {
  const cols = STRIP.length;
  const xs = new Float32Array((rows + 1) * cols);
  const ys = new Float32Array((rows + 1) * cols);
  const zs = new Float32Array((rows + 1) * cols);
  const at = { s: 0, n: 0, d: 0 };
  // The banks stay where they are when the water rises: measured from the medium-water edge.
  const shift = river.bankShift;
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      place(r, c, at);
      river.toWorld(at.s, at.n, p);
      xs[k] = p.x;
      zs[k] = p.z;
      ys[k] = heightAt(river, at.s, at.d + shift, p.x, p.z);
    }
  }
  for (let r = 0; r < rows; r++) {
    place(r, 0, at);
    const s = Math.min(river.length, Math.max(0, at.s));
    const w = writerAt(s);
    const kind = river.bankAt(s);
    const level = river.elev[Math.round(s)];
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const quad = outToRight ? [a, a + 1, a + cols + 1, a + cols] : [a + 1, a, a + cols, a + cols + 1];
      const face = (i: number, j: number, k: number) => {
        const cy = (ys[i] + ys[j] + ys[k]) / 3;
        const cx = (xs[i] + xs[j] + xs[k]) / 3;
        const cz = (zs[i] + zs[j] + zs[k]) / 3;
        const d = (STRIP[c] + STRIP[c + 1]) / 2;
        const rise = Math.max(ys[i], ys[j], ys[k]) - Math.min(ys[i], ys[j], ys[k]);
        const hex = landColor(kind, d, cy - level, cx, cz, rise / (STRIP[c + 1] - STRIP[c]));
        w.tri(xs[i], ys[i], zs[i], xs[j], ys[j], zs[j], xs[k], ys[k], zs[k], hex, 0.95 + 0.1 * clamp01(hash(i, j)));
      };
      // Facing up, whichever bank it is.
      face(quad[0], quad[1], quad[2]);
      face(quad[0], quad[2], quad[3]);
    }
  }
}

/** The land beyond, to the hills. */
function land(river: River, writerAt: WriterAt): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i <= river.length; i++) {
    minX = Math.min(minX, river.x[i]);
    maxX = Math.max(maxX, river.x[i]);
    minZ = Math.min(minZ, river.z[i]);
    maxZ = Math.max(maxZ, river.z[i]);
  }
  minX -= LAND_TO + 45;
  minZ -= LAND_TO + 45;
  const nx = Math.ceil((maxX + LAND_TO + 45 - minX) / CELL);
  const nz = Math.ceil((maxZ + LAND_TO + 45 - minZ) / CELL);
  const y = new Float32Array((nx + 1) * (nz + 1));
  const dist = new Float32Array((nx + 1) * (nz + 1));
  const at = new Float32Array((nx + 1) * (nz + 1));
  const loc: Located = { s: 0, n: 0, i: 0 };
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const x = minX + i * CELL;
      const z = minZ + j * CELL;
      river.locate(x, z, -1, loc);
      // Past the ends the land closes in, so nobody looks out over nothing.
      const d = river.outBy(loc) - river.half[loc.i];
      dist[k] = d;
      at[k] = Math.min(river.length, Math.max(0, loc.s));
      const h = heightAt(river, at[k], Math.max(d, 2), x, z);
      const sunk = d < LAND_FROM + 1.5 ? 0.9 + Math.max(0, LAND_FROM - d) * 0.8 : 0;
      y[k] = h - sunk;
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const e = c + 1;
      // Whole cells under the strip aren't needed; ones that stick out are, sunk where they overlap it.
      if (Math.max(dist[a], dist[b], dist[c], dist[e]) < LAND_FROM || Math.min(dist[a], dist[b], dist[c], dist[e]) > LAND_TO) continue;
      const x = minX + i * CELL;
      const z = minZ + j * CELL;
      const w = writerAt(at[a]);
      const kind = river.bankAt(at[a]);
      const level = river.elev[Math.round(at[a])];
      const d = (dist[a] + dist[e]) / 2;
      const tri = (
        x0: number,
        k0: number,
        z0: number,
        x1: number,
        k1: number,
        z1: number,
        x2: number,
        k2: number,
        z2: number,
        shade: number,
      ) => {
        const cy = (y[k0] + y[k1] + y[k2]) / 3;
        const rise = Math.max(y[k0], y[k1], y[k2]) - Math.min(y[k0], y[k1], y[k2]);
        const hex = landColor(kind, Math.max(d, 4), cy - level, (x0 + x1 + x2) / 3, (z0 + z1 + z2) / 3, rise / CELL);
        w.tri(x0, y[k0], z0, x1, y[k1], z1, x2, y[k2], z2, hex, shade);
      };
      const s1 = 0.95 + 0.1 * clamp01(hash(i, j));
      tri(x, a, z, x, c, z + CELL, x + CELL, e, z + CELL, s1);
      tri(x, a, z, x + CELL, e, z + CELL, x + CELL, b, z, s1 * 0.985);
    }
  }
}

function rocks(river: River, writerAt: WriterAt): void {
  const random = rng(river.spec.id.length * 977 + river.length);
  const water = createWater();
  for (const f of river.spec.features) {
    if (f.kind === 'rock') {
      river.toWorld(f.s, f.n, p);
      const level = river.elev[Math.min(river.length, Math.round(f.s))];
      const top = level - river.rise + f.top;
      const height = rockHeight(f.r);
      const dry = level + 0.13;
      const color = (h: number, y: number) =>
        y < dry ? COLORS.rockDark : h > 0.72 && f.top > 0.75 ? COLORS.moss : h > 0.3 ? COLORS.rockLight : COLORS.rock;
      writerAt(f.s).blob(p.x, top - height, p.z, f.r * ROCK_WIDE, height, f.r * ROCK_WIDE, 0.09, random, color, true);
      // A smaller stone or two leaning on it.
      if (f.top > 0.3) {
        for (let k = 0; k < 2; k++) {
          const a = random() * Math.PI * 2;
          const r = f.r * (0.3 + random() * 0.2);
          writerAt(f.s).blob(
            p.x + Math.cos(a) * f.r * 0.82,
            level + r * 0.1,
            p.z + Math.sin(a) * f.r * 0.82,
            r,
            r * 0.8,
            r,
            0.18,
            random,
            color,
          );
        }
      }
    } else if (f.kind === 'strainer') {
      strainer(river, writerAt(f.s), f, random);
    }
  }
  // Stones along the water's edge, more in the canyons.
  for (let s = 4; s < river.length - 2; s += 1.6) {
    for (const side of [-1, 1] as const) {
      const kind = river.bankAt(s);
      if (random() > (kind === 'canyon' ? 0.75 : kind === 'forest' ? 0.42 : 0.24)) continue;
      const out = -0.15 + random() * (kind === 'canyon' ? 2.6 : 3.4);
      const n = side * (river.halfAt(s) + out);
      const r = (0.18 + random() * random() * (kind === 'canyon' ? 1.1 : 0.7)) * (out < 0.3 ? 0.7 : 1);
      river.toWorld(s, n, p);
      river.sampleAt(s, side * river.halfAt(s), water);
      const y = heightAt(river, s, out + river.rise / 1.1, p.x, p.z);
      const tone = kind === 'canyon' && random() > 0.5 ? COLORS.cliff : COLORS.rock;
      const wet = river.elev[Math.round(s)] + 0.08;
      writerAt(s).blob(p.x, y + r * 0.2, p.z, r * 1.15, r * 0.75, r, 0.2, random, (h, wy) =>
        wy < wet ? COLORS.rockDark : h > 0.4 ? COLORS.rockLight : tone,
      );
    }
  }
}

function strainer(river: River, w: MeshWriter, f: { s: number; side: -1 | 1; reach: number }, random: () => number): void {
  const half = river.halfAt(f.s);
  const level = river.elev[Math.round(f.s)];
  const root = { x: 0, z: 0 };
  const tip = { x: 0, z: 0 };
  river.toWorld(f.s - 0.9, f.side * (half + 2.8), root);
  river.toWorld(f.s + f.reach * 0.25, f.side * (half - f.reach), tip);
  w.log(root.x, level + 1.15, root.z, tip.x, level + 0.12, tip.z, 0.36, 0.16, 7, COLORS.dead, true);
  // The root plate, and bare branches up and down into the water.
  w.blob(root.x, level + 1.2, root.z, 0.75, 0.95, 0.75, 0.3, random, () => COLORS.trunk);
  for (let k = 0; k < 11; k++) {
    const t = 0.28 + (k / 11) * 0.7;
    const x = root.x + (tip.x - root.x) * t;
    const z = root.z + (tip.z - root.z) * t;
    const y = level + 1.15 + (0.12 - 1.15) * t;
    const a = random() * Math.PI * 2;
    const l = 0.7 + random() * 0.9;
    const up = k % 3 === 0 ? -0.6 : 0.55 + random() * 0.6;
    w.log(x, y, z, x + Math.cos(a) * l * 0.7, y + up * l, z + Math.sin(a) * l * 0.7, 0.07, 0.015, 4, COLORS.dead);
    if (k > 6)
      w.blob(
        x + Math.cos(a) * l * 0.7,
        y + Math.max(0.2, up * l),
        z + Math.sin(a) * l * 0.7,
        0.3,
        0.2,
        0.3,
        0.3,
        random,
        () => COLORS.gold,
      );
  }
}

function trees(river: River, writerAt: WriterAt): void {
  const random = rng(river.length * 31 + river.spec.id.charCodeAt(0));
  const loc: Located = { s: 0, n: 0, i: 0 };
  // The lake's shore is long: spread the same woods along it.
  const perMetre = river.spec.lake ? 3.6 : 2.5;
  const count = Math.round(river.length * perMetre);
  // One tree to a patch of ground: two grown into each other flicker where their sides meet.
  const taken = new Set<string>();
  for (let k = 0; k < count; k++) {
    const s = random() * river.length;
    const side = random() < 0.5 ? -1 : 1;
    const kind = river.bankAt(s);
    const u = random();
    if (kind === 'meadow' && u > 0.55) continue;
    const d = kind === 'canyon' ? 9.5 + random() * 34 : 3.4 + random() * random() * 48;
    river.toWorld(s, side * (river.halfAt(s) + d), p);
    // On the inside of a bend another stretch may be nearer: keep trees off the water.
    river.locate(p.x, p.z, -1, loc);
    const clear = Math.abs(loc.n) - river.half[loc.i];
    if (clear < 3) continue;
    const patch = `${Math.floor(p.x / 1.4)},${Math.floor(p.z / 1.4)}`;
    if (taken.has(patch)) continue;
    taken.add(patch);
    const y = heightAt(river, loc.s, clear, p.x, p.z) - 0.25 - (clear > LAND_FROM && clear < LAND_FROM + 2 ? 0.3 : 0);
    const w = writerAt(loc.s);
    const size = 0.75 + random() * 0.65;
    const turn = random() * 3;
    if (kind !== 'meadow' && u < 0.78) pine(w, p.x, y, p.z, size * (clear > 25 ? 1.25 : 1), turn, clear > 22, random);
    else if (kind === 'meadow' && clear < 9 && u < 0.3) willow(w, p.x, y, p.z, size, random);
    else broadleaf(w, p.x, y, p.z, size, random);
  }
  // Bushes and tufts by the water, where the eye goes.
  for (let s = 3; s < river.length; s += 1.9) {
    for (const side of [-1, 1] as const) {
      const kind = river.bankAt(s);
      if (random() > (kind === 'canyon' ? 0.2 : 0.62)) continue;
      const d = 2 + random() * 3;
      river.toWorld(s + random(), side * (river.halfAt(s) + d), p);
      const y = heightAt(river, s, d, p.x, p.z);
      const w = writerAt(s);
      if (random() < 0.45) {
        const r = 0.35 + random() * 0.5;
        w.blob(p.x, y + r * 0.4, p.z, r * 1.2, r * 0.8, r * 1.1, 0.2, random, (h) => (h > 0.2 ? COLORS.leaf : COLORS.grassDark));
      } else {
        for (let g = 0; g < 4; g++) {
          const a = random() * 6.3;
          const r = random() * 0.4;
          w.cone(
            p.x + Math.cos(a) * r,
            y - 0.05,
            p.z + Math.sin(a) * r,
            0.05,
            0.45 + random() * 0.4,
            3,
            g % 2 ? COLORS.grassLight : COLORS.leafLight,
            1,
            0,
            a,
          );
        }
      }
    }
  }
}

/** Trees, stones and bushes round both ends, so the river closes in on something. */
function endWoods(river: River, writerAt: WriterAt): void {
  const random = rng(river.length * 57 + river.spec.id.charCodeAt(1));
  const loc: Located = { s: 0, n: 0, i: 0 };
  const taken = new Set<string>();
  for (const end of [-1, 1] as const) {
    const from = end < 0 ? 0 : river.length;
    const half = river.halfAt(from);
    const kind = river.bankAt(from);
    const w = writerAt(from);
    // `d` m out from the water's edge, somewhere round the half circle; false where something else is.
    const place = (d: number): boolean => {
      const a = random() * Math.PI;
      river.toWorld(from + end * Math.sin(a) * (half + d), Math.cos(a) * (half + d), p);
      river.locate(p.x, p.z, -1, loc);
      const patch = `${Math.floor(p.x / 1.4)},${Math.floor(p.z / 1.4)}`;
      if (Math.abs(loc.s - from) > half + 60 || river.outBy(loc) - river.half[loc.i] < d - 0.5 || taken.has(patch)) return false;
      taken.add(patch);
      return true;
    };
    for (let k = 0; k < 55; k++) {
      const d = 6.8 + random() * random() * 44;
      if (!place(d)) continue;
      const y = heightAt(river, from, d, p.x, p.z) - 0.25 - (d < LAND_FROM + 2 ? 0.3 : 0);
      const size = 0.75 + random() * 0.65;
      if (kind !== 'meadow' && random() < 0.78) pine(w, p.x, y, p.z, size * (d > 25 ? 1.25 : 1), random() * 3, d > 22, random);
      else broadleaf(w, p.x, y, p.z, size, random);
    }
    for (let k = 0; k < Math.min(24, half * 1.6); k++) {
      const stone = random() < 0.5;
      const d = stone ? random() * 2.4 : 2.2 + random() * 2.6;
      if (!place(d)) continue;
      const y = heightAt(river, from, d + river.bankShift, p.x, p.z);
      const r = (stone ? 0.2 : 0.35) + random() * 0.45;
      if (stone) w.blob(p.x, y + r * 0.2, p.z, r * 1.15, r * 0.75, r, 0.2, random, (h) => (h > 0.4 ? COLORS.rockLight : COLORS.rock));
      else w.blob(p.x, y + r * 0.4, p.z, r * 1.2, r * 0.8, r * 1.1, 0.2, random, (h) => (h > 0.2 ? COLORS.leaf : COLORS.grassDark));
    }
  }
}

function pine(w: MeshWriter, x: number, y: number, z: number, size: number, turn: number, far: boolean, random: () => number): void {
  const h = 6.8 * size;
  const tone = random() > 0.45 ? COLORS.pine : COLORS.pineLight;
  w.cone(x, y, z, 0.17 * size, h * 0.35, 4, COLORS.trunk, 1, 0.12 * size, turn);
  const tiers = far ? 2 : 3;
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers;
    w.cone(
      x,
      y + h * (0.17 + k * 0.62),
      z,
      (1.55 - k * 1.05) * size,
      h * (far ? 0.52 : 0.4),
      far ? 5 : 6,
      tone,
      0.86 + k * 0.32,
      0,
      turn + t,
    );
  }
}

function broadleaf(w: MeshWriter, x: number, y: number, z: number, size: number, random: () => number): void {
  const h = 3.1 * size;
  const autumn = random() > 0.86;
  const low = autumn ? 0xb98533 : COLORS.grassDark;
  const high = autumn ? COLORS.gold : random() > 0.5 ? COLORS.leaf : COLORS.leafLight;
  w.cone(x, y, z, 0.2 * size, h, 5, COLORS.trunk, 1, 0.1 * size, x * 7);
  const color = (k: number) => (k > -0.1 ? high : low);
  w.blob(x, y + h * 1.15, z, 1.5 * size, 1.25 * size, 1.5 * size, 0.16, random, color);
  w.blob(x + 0.8 * size, y + h * 0.95, z + 0.4 * size, 0.95 * size, 0.8 * size, 0.95 * size, 0.18, random, color);
}

/** Drooping, by the water: the river they name. */
function willow(w: MeshWriter, x: number, y: number, z: number, size: number, random: () => number): void {
  const h = 2.9 * size;
  w.cone(x, y, z, 0.26 * size, h, 5, COLORS.trunk, 1, 0.14 * size, x * 7);
  w.blob(x, y + h * 1.2, z, 1.9 * size, 1.05 * size, 1.9 * size, 0.12, random, (k) => (k > 0 ? COLORS.leafLight : COLORS.leaf));
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + random() * 0.4;
    const r = (1.35 + random() * 0.4) * size;
    const l = (1.5 + random() * 1.1) * size;
    // Hanging curtains: narrow cones, point down.
    w.cone(x + Math.cos(a) * r, y + h * 1.2, z + Math.sin(a) * r, 0.3 * size, -l, 4, i % 2 ? COLORS.leaf : COLORS.leafLight, 0.96);
  }
}

/** What people have put there: the start, a flag at each eddy worth resting in, and the camp at the take-out. */
function landmarks(river: River, writerAt: WriterAt): void {
  for (const c of river.checkpoints) {
    const side = c.n >= 0 ? 1 : -1;
    const n = side * (river.halfAt(c.s) + 1.5);
    river.toWorld(c.s, n, p);
    const y = heightAt(river, c.s, 1.5, p.x, p.z) - 0.2;
    const w = writerAt(c.s);
    w.cone(p.x, y, p.z, 0.05, 2.5, 5, COLORS.white, 1, 0.04);
    const i = Math.min(river.length, Math.round(c.s));
    flag(w, p.x, y + 2.42, p.z, -river.tx[i], -river.tz[i], COLORS.flag);
  }
  if (!river.spec.lake) for (const g of river.spec.gates) gateWire(river, writerAt(g.s), g);
  banner(river, writerAt(river.spec.start + 3), river.spec.start + 3, COLORS.flag);
  banner(river, writerAt(river.spec.finish), river.spec.finish, COLORS.tent);
  camp(river, writerAt(river.spec.finish + 6), river.spec.finish + 7);
}

/** The line a gate's poles hang from, bank to bank. */
function gateWire(river: River, w: MeshWriter, g: { s: number; n: number; width: number }): void {
  const half = river.halfAt(g.s) + 1.2;
  const level = river.elev[Math.round(g.s)];
  const ends = [-half, g.n - g.width / 2 - 0.12, g.n + g.width / 2 + 0.12, half].map((n) => {
    river.toWorld(g.s, n, p);
    return { x: p.x, z: p.z };
  });
  const y = level + POLE_HIGH;
  const [a, b, c, d] = ends;
  for (const e of [a, d]) w.cone(e.x, level - 0.7, e.z, 0.075, POLE_HIGH + 1.25, 5, COLORS.wood, 1, 0.055);
  w.log(a.x, y + 0.45, a.z, b.x, y, b.z, 0.012, 0.012, 3, COLORS.rockDark);
  w.log(b.x, y, b.z, c.x, y, c.z, 0.03, 0.03, 5, COLORS.white, true);
  w.log(c.x, y, c.z, d.x, y + 0.45, d.z, 0.012, 0.012, 3, COLORS.rockDark);
}

function flag(w: MeshWriter, x: number, y: number, z: number, dx: number, dz: number, hex: number): void {
  const l = 0.75;
  // Both faces, a hand's breadth of thickness between them so they never flicker.
  const ox = -dz * 0.012;
  const oz = dx * 0.012;
  w.tri(x + ox, y, z + oz, x + ox, y - 0.5, z + oz, x + dx * l + ox, y - 0.25, z + dz * l + oz, hex);
  w.tri(x - ox, y, z - oz, x + dx * l - ox, y - 0.25, z + dz * l - oz, x - ox, y - 0.5, z - oz, hex, 0.9);
}

/** Bunting across the river between two tall poles. */
function banner(river: River, w: MeshWriter, s: number, hex: number): void {
  const a = { x: 0, z: 0 };
  const b = { x: 0, z: 0 };
  const lake = river.spec.lake === true;
  const half = lake ? 7 : river.halfAt(s) + 1.1;
  river.toWorld(s, -half, a);
  river.toWorld(s, half, b);
  const level = river.elev[Math.min(river.length, Math.round(s))];
  const top = level + 4.1;
  for (const e of [a, b]) w.cone(e.x, level - 0.6, e.z, 0.09, 4.9, 6, COLORS.wood, 1, 0.07);
  const count = 13;
  const dx = (b.x - a.x) / count;
  const dz = (b.z - a.z) / count;
  const l = Math.hypot(dx, dz);
  const nx = (-dz / l) * 0.012;
  const nz = (dx / l) * 0.012;
  const sag = (t: number) => top - Math.sin(Math.PI * t) * 0.75;
  for (let i = 0; i < count; i++) {
    const t0 = i / count;
    const t1 = (i + 1) / count;
    const x0 = a.x + dx * i;
    const z0 = a.z + dz * i;
    w.log(x0, sag(t0), z0, x0 + dx, sag(t1), z0 + dz, 0.015, 0.015, 3, COLORS.white);
    const color = i % 2 ? hex : COLORS.white;
    const y = Math.min(sag(t0), sag(t1)) - 0.02;
    const [xa, za] = [x0 + dx * 0.15, z0 + dz * 0.15];
    const [xb, zb] = [x0 + dx * 0.85, z0 + dz * 0.85];
    const [xc, zc] = [x0 + dx * 0.5, z0 + dz * 0.5];
    w.tri(xa + nx, y, za + nz, xc + nx, y - 0.55, zc + nz, xb + nx, y, zb + nz, color);
    w.tri(xa - nx, y, za - nz, xb - nx, y, zb - nz, xc - nx, y - 0.55, zc - nz, color);
  }
}

/** Two tents, a fire and a landing stage at the take-out. */
function camp(river: River, w: MeshWriter, s: number): void {
  const side = 1;
  const half = river.halfAt(s);
  const place = (ds: number, d: number) => {
    river.toWorld(s + ds, side * (half + d), p);
    return heightAt(river, s + ds, d, p.x, p.z);
  };
  const tent = (ds: number, d: number, hex: number) => {
    const y = place(ds, d) - 0.15;
    const { x, z } = p;
    const i = Math.min(river.length, Math.round(s));
    const [fx, fz] = [river.tx[i] * 1.5, river.tz[i] * 1.5];
    const [rx, rz] = [-river.tz[i] * 1.2, river.tx[i] * 1.2];
    const ridge = y + 1.7;
    const c = [
      [x - fx - rx, z - fz - rz],
      [x + fx - rx, z + fz - rz],
      [x + fx + rx, z + fz + rz],
      [x - fx + rx, z - fz + rz],
    ];
    const quad = (a: number[], b: number[], shade: number) => {
      const [e0, e1] = [
        [x + fx * Math.sign((b[0] - x) * fx + (b[1] - z) * fz), z + fz * Math.sign((b[0] - x) * fx + (b[1] - z) * fz)],
        [x + fx * Math.sign((a[0] - x) * fx + (a[1] - z) * fz), z + fz * Math.sign((a[0] - x) * fx + (a[1] - z) * fz)],
      ];
      w.tri(a[0], y, a[1], b[0], y, b[1], e0[0], ridge, e0[1], hex, shade);
      w.tri(a[0], y, a[1], e0[0], ridge, e0[1], e1[0], ridge, e1[1], hex, shade);
    };
    quad(c[1], c[0], 1);
    quad(c[3], c[2], 0.9);
    w.tri(c[0][0], y, c[0][1], c[3][0], y, c[3][1], x - fx, ridge, z - fz, hex, 0.75);
    w.tri(c[2][0], y, c[2][1], c[1][0], y, c[1][1], x + fx, ridge, z + fz, hex, 0.75);
  };
  tent(-2, 6.5, COLORS.tent);
  tent(4, 7.5, 0x3f8f8a);
  const y = place(1, 4);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    w.cone(p.x + Math.cos(a) * 0.5, y - 0.05, p.z + Math.sin(a) * 0.5, 0.17, 0.2, 5, COLORS.rockDark, 1, 0.1);
  }
  w.cone(p.x, y, p.z, 0.3, 0.55, 5, 0xf08a2c);
  w.cone(p.x + 0.05, y, p.z, 0.17, 0.75, 4, 0xffd25a);
  // The landing stage: planks out over the slack water.
  const level = river.elev[Math.min(river.length, Math.round(s))];
  const i = Math.min(river.length, Math.round(s + 1));
  const [ox, oz] = [-river.tz[i], river.tx[i]];
  river.toWorld(s + 1, side * (half - 2.2), p);
  for (let k = 0; k < 9; k++) {
    const q = { x: p.x + ox * k * 0.42, z: p.z + oz * k * 0.42 };
    const [ax, az] = [river.tx[i] * 0.8, river.tz[i] * 0.8];
    w.log(q.x - ax, level + 0.28, q.z - az, q.x + ax, level + 0.28, q.z + az, 0.15, 0.15, 5, k % 2 ? COLORS.wood : 0xb5824f, true);
  }
  for (const e of [-0.7, 0.7]) w.cone(p.x + river.tx[i] * e, level - 0.8, p.z + river.tz[i] * e, 0.09, 1.6, 6, COLORS.trunk, 1, 0.08);
}
