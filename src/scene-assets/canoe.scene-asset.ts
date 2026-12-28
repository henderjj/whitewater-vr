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
import { bailerHome, HANDLE_THICK, JUG_FOOT, JUG_FOOT_RADIUS, JUG_RIM, JUG_RIM_RADIUS, PEG_DROP, PEG_RADIUS } from '../sim/bailer.js';
import { gunwaleHeight, HALF_LENGTH, hullHalfWidth, SEAT_FRAME, SEAT_HEIGHT, SEAT_Z, SEATS, THWARTS } from '../sim/canoe.js';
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
  THWARTS.forEach(([z, r], i) => across(z, gunwaleHeight(z) - 0.02, r, i === 0 ? WOOD_DARK : WOOD));
  for (const seat of SEATS) {
    const z = SEAT_Z[seat] + SEAT_FRAME.back;
    for (const dz of [-0.15, 0.15]) across(z + dz, SEAT_HEIGHT - 0.012, 0.02, WOOD_DARK);
    const half = Math.min(hullHalfWidth(z - 0.15), hullHalfWidth(z + 0.15)) - 0.08;
    w.box(-half, SEAT_HEIGHT - 0.01, z - 0.15, half, SEAT_HEIGHT + 0.014, z + 0.15, CANE);
    // The peg the bailer hangs on, out from the hull and through under its handle.
    const home = bailerHome(seat, { x: 0, y: 0, z: 0 });
    const y = home.y - PEG_DROP;
    w.log(-(hullHalfWidth(home.z) - SKIN / 2), y, home.z, home.x + 0.035, y, home.z, PEG_RADIUS, PEG_RADIUS, 6, WOOD_DARK, true);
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
    w.log(-0.09, h1 + 0.03, z1 - end * 0.05, 0.09, h1 + 0.03, z1 - end * 0.05, 0.014, 0.014, 5, WOOD_DARK, true);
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

type Ring = [number, number, number][];

/** `sides` corners round the Y axis at height `y`, for MeshWriter.loft going up. */
function ringUp(y: number, r: number, sides: number): Ring {
  return Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    return [Math.cos(a) * r, y, -Math.sin(a) * r];
  });
}

/** Half the T-grip's length: it shows either side of the fist round it, m. */
const T_HALF = 0.066;

/** One paddle, in canoe paddle fashion: the origin is the T-grip, the shaft runs down -Y, the blade and the T are wide along X. */
export function createPaddleMesh(color: number): Mesh {
  const w = new MeshWriter();
  const neck = -(PADDLE_LENGTH - BLADE_LENGTH);
  w.log(0, -0.012, 0, 0, neck - 0.12, 0, 0.0145, 0.0135, 8, WOOD, true);
  // The T: a bar with rounded ends in the blade's colour, on a collar that swells up to meet it.
  const bar: readonly (readonly [number, number])[] = [
    [-T_HALF, 0.008],
    [-T_HALF + 0.007, 0.0155],
    [-0.03, 0.0165],
    [0, 0.0185],
    [0.03, 0.0165],
    [T_HALF - 0.007, 0.0155],
    [T_HALF, 0.008],
  ];
  w.loft(
    bar.map(([x, r]) => ringUp(0, r, 8).map(([a, , b]): [number, number, number] => [x, a, -b])),
    () => color,
  );
  w.loft([ringUp(-0.1, 0.0178, 8), ringUp(-0.045, 0.0185, 8), ringUp(-0.004, 0.0165, 8)], () => WOOD_DARK);
  // Tape where the lower hand goes.
  w.log(0, -0.5, 0, 0, -0.74, 0, 0.018, 0.018, 8, 0x33373b, true);
  // The blade: rounded, ridged down the middle, with an edge thick enough to see end on.
  const rows: readonly (readonly [number, number])[] = [
    [0, 0.016],
    [0.12, 0.072],
    [0.3, 0.1],
    [0.7, 0.104],
    [0.9, 0.086],
    [1, 0.042],
  ];
  const edge = 0.0025;
  const blade = rows.map(([t, h]): Ring => {
    const y = neck - t * BLADE_LENGTH;
    const d = 0.012 * (1 - t * 0.6);
    return [
      [h, y, -edge],
      [h, y, edge],
      [0, y, d],
      [-h, y, edge],
      [-h, y, -edge],
      [0, y, -d],
    ];
  });
  w.loft(blade, (i) => (i >= 3 ? CREAM : color));
  return meshOf(w.build(), 'Paddle');
}

/**
 * A cut-off jug on an arched handle. The origin is the handle's middle, where
 * the fist closes; the handle runs fore and aft, as a fist does, and the jug
 * hangs below, open upwards. The jug is one skin, down the outside, over the
 * rim and up the inside, so there is nothing to see through.
 */
export function createBailer(): Mesh {
  const jug = 0xf0c63c;
  const w = new MeshWriter();
  const sides = 12;
  const bands = [jug, shade(jug, 1.08), shade(jug, 0.72)];
  w.loft(
    [
      ringUp(-JUG_FOOT, JUG_FOOT_RADIUS, sides),
      ringUp(-JUG_RIM, JUG_RIM_RADIUS, sides),
      ringUp(-0.06, 0.078, sides),
      ringUp(-0.185, 0.061, sides),
    ],
    (i) => bands[i],
  );
  // The handle grows out of the wall on both sides.
  const arch: Ring[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI;
    const [y, z] = [-0.074 + Math.sin(a) * 0.074, Math.cos(a) * 0.08];
    arch.push(
      Array.from({ length: 6 }, (_, j): [number, number, number] => {
        const b = (j / 6) * Math.PI * 2;
        const out = Math.sin(b) * HANDLE_THICK;
        return [-Math.cos(b) * 0.011, y + Math.sin(a) * out, z + Math.cos(a) * out];
      }),
    );
  }
  w.loft(arch, () => shade(jug, 0.55));
  return meshOf(w.build(), 'Bailer');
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
