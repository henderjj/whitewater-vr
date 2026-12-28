import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  TorusGeometry,
} from '@iwsdk/core';
import { gunwaleHeight, HALF_LENGTH, hullHalfWidth, SEAT_HEIGHT, SEAT_Z, SEATS } from '../sim/canoe.js';
import { BLADE_LENGTH, PADDLE_LENGTH } from '../sim/paddle.js';
import { mergeParts, type Part, shade } from './lowpoly.js';
import { MeshWriter } from './mesh-writer.js';
import { LID_ORDER } from './water.js';

/**
 * The canoe and everything loose in it: hull, paddle, bailer, packs, and the
 * lid that keeps the river out. Canoe space (src/sim/canoe.ts): floor at
 * y = 0, bow to -Z.
 */

const WOOD = 0xb98a54;
const WOOD_DARK = 0x8a6238;
const INSIDE = 0xcdb48a;
const RIB = 0xb0946a;
const CREAM = 0xeee4cf;
const CANE = 0xd8c79c;

/** Stations along the hull and points from keel to gunwale. */
const STATIONS = 26;
const RING = 6;
const SKIN = 0.028;

const lit = () => new MeshLambertMaterial({ vertexColors: true, flatShading: true });

function meshOf(geometry: BufferGeometry, name: string): Mesh {
  const mesh = new Mesh(geometry, lit());
  mesh.name = name;
  return mesh;
}

/** Closer together towards the ends, where the shape turns fastest. */
function stationZ(i: number): number {
  return HALF_LENGTH * Math.sin(((i / STATIONS) * 2 - 1) * (Math.PI / 2));
}

/** The bottom of the hull at `z`: flat, a little rocker, then the stem sweeping up. */
function keel(z: number): number {
  const k = Math.min(1, Math.abs(z) / HALF_LENGTH);
  const stem = Math.max(0, (k - 0.9) / 0.1);
  return 0.09 * k ** 4 + stem * stem * 0.3;
}

/** A point on the hull: `j` from the keel (0) to the gunwale (RING). `inset` is how far inside the outer skin. */
function hullPoint(i: number, j: number, inset: number): [number, number, number] {
  const z = stationZ(i);
  const a = (j / RING) * (Math.PI / 2);
  const w = Math.max(0, hullHalfWidth(z) - inset);
  const low = keel(z) - SKIN + inset;
  const top = gunwaleHeight(z);
  return [w * Math.sin(a) ** 0.62, low + (top - low) * (1 - Math.cos(a)) ** 1.35, z];
}

function hullGeometry(color: number): BufferGeometry {
  const w = new MeshWriter();
  const quad = (a: number[], b: number[], c: number[], d: number[], flip: boolean, hex: number, k: number) => {
    const [p, q] = flip ? [d, b] : [b, d];
    w.tri(a[0], a[1], a[2], p[0], p[1], p[2], c[0], c[1], c[2], hex, k);
    w.tri(a[0], a[1], a[2], c[0], c[1], c[2], q[0], q[1], q[2], hex, k);
  };
  for (let i = 0; i < STATIONS; i++) {
    for (let j = 0; j < RING; j++) {
      for (const side of [1, -1]) {
        const m = (p: [number, number, number]) => [p[0] * side, p[1], p[2]];
        const outer = [hullPoint(i, j, 0), hullPoint(i, j + 1, 0), hullPoint(i + 1, j + 1, 0), hullPoint(i + 1, j, 0)].map(m);
        // A cream band under the gunwale.
        const hex = j === RING - 1 ? CREAM : color;
        quad(outer[0], outer[1], outer[2], outer[3], side < 0, hex, 0.94 + (j / RING) * 0.12);
        const inner = [hullPoint(i, j, SKIN), hullPoint(i, j + 1, SKIN), hullPoint(i + 1, j + 1, SKIN), hullPoint(i + 1, j, SKIN)].map(m);
        // Ribs show as every other strip.
        quad(inner[0], inner[1], inner[2], inner[3], side > 0, i % 2 ? RIB : INSIDE, 0.9 + (j / RING) * 0.14);
      }
    }
  }
  // Gunwales, thwarts and seats.
  for (let i = 0; i < STATIONS; i++) {
    for (const side of [1, -1]) {
      const a = hullPoint(i, RING, SKIN / 2);
      const b = hullPoint(i + 1, RING, SKIN / 2);
      // Each piece runs on into the next, so no gap opens on the outside of the curve.
      const [dx, dy, dz] = [(b[0] - a[0]) * side, b[1] - a[1], b[2] - a[2]];
      const k = 0.02 / (Math.hypot(dx, dy, dz) || 1);
      w.log(a[0] * side - dx * k, a[1] - dy * k, a[2] - dz * k, b[0] * side + dx * k, b[1] + dy * k, b[2] + dz * k, 0.023, 0.023, 6, WOOD);
    }
  }
  const across = (z: number, y: number, r: number, hex: number) => {
    const half = hullHalfWidth(z) - 0.02;
    w.log(-half, y, z, half, y, z, r, r, 6, hex);
  };
  across(0.02, gunwaleHeight(0) - 0.02, 0.026, WOOD_DARK);
  across(-0.62, gunwaleHeight(0.62) - 0.02, 0.022, WOOD);
  across(0.72, gunwaleHeight(0.72) - 0.02, 0.022, WOOD);
  for (const seat of SEATS) {
    const z = SEAT_Z[seat] + 0.09;
    for (const dz of [-0.15, 0.15]) across(z + dz, SEAT_HEIGHT - 0.012, 0.02, WOOD_DARK);
    const half = Math.min(hullHalfWidth(z - 0.15), hullHalfWidth(z + 0.15)) - 0.08;
    w.box(-half, SEAT_HEIGHT - 0.01, z - 0.15, half, SEAT_HEIGHT + 0.014, z + 0.15, CANE);
  }
  // Little decks at both ends, with a carrying handle.
  for (const end of [1, -1]) {
    const z0 = end * (HALF_LENGTH - 0.03);
    const z1 = end * (HALF_LENGTH - 0.42);
    const h0 = gunwaleHeight(z0) + 0.018;
    const h1 = gunwaleHeight(z1) + 0.018;
    const half = hullHalfWidth(z1) - 0.01;
    if (end > 0) w.tri(0, h0, z0, half, h1, z1, -half, h1, z1, WOOD);
    else w.tri(0, h0, z0, -half, h1, z1, half, h1, z1, WOOD);
    w.log(-0.09, h1 + 0.03, z1 - end * 0.05, 0.09, h1 + 0.03, z1 - end * 0.05, 0.014, 0.014, 5, WOOD_DARK);
  }
  return w.build();
}

export function createCanoe(color: number): Mesh {
  return meshOf(hullGeometry(color), 'Canoe');
}

export function setCanoeColor(canoe: Mesh, color: number): void {
  canoe.geometry.dispose();
  canoe.geometry = hullGeometry(color);
}

/** The inside outline as a flat sheet at height `y(z)`, facing up. */
function sheet(y: (z: number) => number, inset: number, hex: number): BufferGeometry {
  const w = new MeshWriter();
  for (let i = 0; i < STATIONS; i++) {
    const z0 = stationZ(i);
    const z1 = stationZ(i + 1);
    const a = Math.max(0, hullHalfWidth(z0) - inset);
    const b = Math.max(0, hullHalfWidth(z1) - inset);
    w.tri(-a, y(z0), z0, -b, y(z1), z1, b, y(z1), z1, hex);
    w.tri(-a, y(z0), z0, b, y(z1), z1, a, y(z0), z0, hex);
  }
  return w.build();
}

/**
 * Writes depth only, across the top of the hull, after everything solid and
 * before the river: the river, drawn last, then never shows inside the
 * canoe, though its surface passes straight through.
 */
export function createHullLid(): Mesh {
  const mesh = new Mesh(
    sheet((z) => gunwaleHeight(z) - 0.012, 0.012, 0),
    new MeshBasicMaterial({ colorWrite: false, side: DoubleSide }),
  );
  mesh.name = 'Hull Lid';
  mesh.renderOrder = LID_ORDER;
  return mesh;
}

/** Water aboard: a sheet the systems raise (y) and widen (scale) as it comes in. */
export function createBilge(): Mesh {
  const mesh = new Mesh(
    sheet(() => 0, 0.05, 0xffffff),
    new MeshLambertMaterial({ color: 0x4f9aa6 }),
  );
  mesh.name = 'Water Aboard';
  mesh.visible = false;
  return mesh;
}

/** One paddle, in canoe paddle fashion: the origin is the T-grip, the shaft runs down -Y, the blade is wide along X. */
export function createPaddleMesh(color: number): Mesh {
  const w = new MeshWriter();
  const neck = -(PADDLE_LENGTH - BLADE_LENGTH);
  w.log(0, -0.01, 0, 0, neck - 0.12, 0, 0.0145, 0.0135, 7, WOOD);
  w.log(-0.052, 0, 0, 0.052, 0, 0, 0.017, 0.017, 7, WOOD_DARK);
  // Tape where the lower hand goes.
  w.log(0, -0.5, 0, 0, -0.74, 0, 0.018, 0.018, 7, 0x33373b);
  // The blade: rounded, ridged down the middle.
  const rows: readonly (readonly [number, number])[] = [
    [0, 0.016],
    [0.12, 0.072],
    [0.3, 0.1],
    [0.7, 0.104],
    [0.9, 0.086],
    [1, 0.042],
  ];
  for (let i = 0; i < rows.length - 1; i++) {
    const [t0, h0] = rows[i];
    const [t1, h1] = rows[i + 1];
    const y0 = neck - t0 * BLADE_LENGTH;
    const y1 = neck - t1 * BLADE_LENGTH;
    const d0 = 0.012 * (1 - t0 * 0.6);
    const d1 = 0.012 * (1 - t1 * 0.6);
    const hex = i >= 3 ? CREAM : color;
    for (const f of [1, -1]) {
      for (const s of [1, -1]) {
        const e0 = [s * h0, y0, 0];
        const e1 = [s * h1, y1, 0];
        const m0 = [0, y0, f * d0];
        const m1 = [0, y1, f * d1];
        const [p, q] = f * s > 0 ? [e1, e0] : [e0, e1];
        const [r, t] = f * s > 0 ? [m1, e1] : [e1, m1];
        w.tri(m0[0], m0[1], m0[2], p[0], p[1], p[2], q[0], q[1], q[2], hex);
        w.tri(m0[0], m0[1], m0[2], r[0], r[1], r[2], t[0], t[1], t[2], hex);
      }
    }
  }
  return meshOf(w.build(), 'Paddle');
}

/** A cut-off jug. The origin is its handle's middle; the jug hangs below, open upwards. */
export function createBailer(): Mesh {
  const jug = 0xf0c63c;
  const parts: Part[] = [
    { geometry: new CylinderGeometry(0.085, 0.07, 0.15, 9, 1, true), color: jug, position: [0, -0.1, 0] },
    { geometry: new CylinderGeometry(0.078, 0.064, 0.146, 9, 1, true).scale(-1, 1, 1), color: shade(jug, 0.8), position: [0, -0.1, 0] },
    { geometry: new CylinderGeometry(0.07, 0.07, 0.01, 9), color: jug, position: [0, -0.172, 0] },
    { geometry: new TorusGeometry(0.052, 0.012, 5, 8, Math.PI), color: shade(jug, 0.9), position: [0, -0.05, 0] },
  ];
  return meshOf(mergeParts(parts), 'Bailer');
}

/** A dry bag, afloat or lashed in the canoe. */
export function createPack(): Mesh {
  const parts: Part[] = [
    { geometry: new CylinderGeometry(0.15, 0.17, 0.4, 8), color: 0xe8662e, position: [0, 0.16, 0] },
    { geometry: new CylinderGeometry(0.177, 0.177, 0.05, 8), color: 0x2f3438, position: [0, 0.1, 0] },
    { geometry: new CylinderGeometry(0.09, 0.15, 0.06, 8), color: 0xc9531f, position: [0, 0.39, 0] },
    { geometry: new BoxGeometry(0.2, 0.05, 0.05), color: 0x2f3438, position: [0, 0.44, 0] },
    { geometry: new TorusGeometry(0.07, 0.013, 4, 8, Math.PI), color: 0xf2ede2, position: [0, 0.46, 0] },
  ];
  return meshOf(mergeParts(parts), 'Dry Bag');
}

/** The ghost of the best run: a pale canoe. */
export function createGhostCanoe(): Mesh {
  const mesh = new Mesh(
    hullGeometry(0xffffff),
    new MeshBasicMaterial({ color: 0xcfeaff, transparent: true, opacity: 0.38, depthWrite: false }),
  );
  mesh.name = 'Ghost Canoe';
  // After the river, which it floats on.
  mesh.renderOrder = 8;
  mesh.visible = false;
  return mesh;
}
