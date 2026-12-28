import type { BufferGeometry } from '@iwsdk/core';
import { shade } from './lowpoly.js';
import { crewShade, curve, limb, paintCrew, type Point, type Ring, Sculpt } from './sculpt.js';

/**
 * A seated paddler below the head: a long-sleeved wet suit, a whitewater
 * life jacket in the crew colour over it, and neoprene boots
 * (docs/graphics.md). Metres. The torso stands on the hips at the origin and
 * faces -Z.
 */

const SUIT = 0x39424c;
/** Stretch panels at the sides, knees and elbows. */
const SUIT_PANEL = 0x515c68;
const SKIN = 0xd9a27e;
const WEBBING = 0x23272c;
const BUCKLE = 0x5a626b;
const REFLECTIVE = 0xd5dadc;
const RUBBER = 0x23262a;
const BOOT = 0x31373e;

/** Hips to the base of the neck. */
export const TORSO_LENGTH = 0.5;

interface Section {
  wide: number;
  front: number;
  back: number;
}
const section = (key: (row: (typeof BODY)[number]) => number) => curve(BODY.map((row) => [row[0], key(row)]));
/** The body under the wet suit: height, half width, and how far it goes forward and back. */
const BODY = [
  [-0.07, 0.12, 0.075, 0.1],
  [-0.045, 0.16, 0.115, 0.13],
  [0.03, 0.163, 0.118, 0.125],
  [0.13, 0.145, 0.108, 0.1],
  [0.24, 0.153, 0.114, 0.102],
  [0.34, 0.168, 0.12, 0.112],
  [0.4, 0.172, 0.108, 0.112],
  [0.44, 0.162, 0.086, 0.104],
  [0.468, 0.125, 0.064, 0.09],
  [0.492, 0.078, 0.05, 0.076],
  [0.51, 0.061, 0.043, 0.07],
] as const;
const wideAt = section((r) => r[1]);
const frontAt = section((r) => r[2]);
const backAt = section((r) => r[3]);

function sectionAt(y: number): Section {
  return { wide: wideAt(y), front: frontAt(y), back: backAt(y) };
}

/** A point `off` outside the body at height `y`, `a` round from the front (towards +X). */
function bodyPoint(y: number, a: number, off = 0): Point {
  const { wide, front, back } = sectionAt(y);
  const s = Math.sin(a);
  const c = Math.cos(a);
  const x = Math.sign(s) * Math.pow(Math.abs(s), 0.86) * (wide + off);
  const z = -Math.sign(c) * Math.pow(Math.abs(c), 0.86) * ((c > 0 ? front : back) + off);
  return [x, y, z];
}

/** How a foam panel's thickness runs from edge to edge: buried, a rounded shoulder, slightly domed. */
const PUFF: readonly (readonly [at: number, high: number])[] = [
  [0, -0.15],
  [0, 0.62],
  [0.09, 0.96],
  [0.35, 1.05],
  [0.65, 1.05],
  [0.91, 0.96],
  [1, 0.62],
  [1, -0.15],
];

interface PanelSpec {
  /** Its bottom and top, m. */
  y: readonly [number, number];
  /** Its edges round the body, rad from the front, by height. */
  from: (y: number) => number;
  to: (y: number) => number;
  thick: number;
  /** What it lies on: this far outside the body. */
  over?: number;
  color: number;
}

function panel(sculpt: Sculpt, { y, from, to, thick, over = 0, color }: PanelSpec): void {
  const rows = PUFF.map(([v, hv]) => {
    const height = y[0] + (y[1] - y[0]) * v;
    return PUFF.map(([u, hu]) => {
      const a = from(height) + (to(height) - from(height)) * u;
      return bodyPoint(height, a, over + thick * Math.min(hu, hv));
    });
  });
  sculpt.grid(rows, color);
}

/** A webbing side strap at height `y`, from the front panel's edge round to the back's, `off(a)` outside the body. */
function belt(sculpt: Sculpt, m: number, y: number, off: (a: number) => number): void {
  const [from, to, steps] = [0.98, 2.14, 8];
  const rows = [
    [-0.011, -0.006],
    [-0.011, 0.0035],
    [0.011, 0.0035],
    [0.011, -0.006],
  ].map(([v, out]) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / steps;
      return bodyPoint(y + v, a * m, off(a) + out);
    }),
  );
  sculpt.grid(rows, WEBBING);
}

const level = (a: number) => () => a;
/** The foam's thickness, front and back. */
const FOAM = 0.04;
const FOAM_BACK = 0.034;

/** The life jacket: foam panels front and back, shoulder straps, belt, side straps, zip and pocket. */
function sculptJacket(sculpt: Sculpt): void {
  const coat = crewShade();
  const accent = crewShade(0.62);
  // The armholes cut into the upper panels.
  const chestEdge = curve([
    [0.24, 1.12],
    [0.31, 0.98],
    [0.37, 0.76],
    [0.425, 0.66],
  ]);
  const backEdge = curve([
    [0.24, 1.98],
    [0.32, 2.12],
    [0.38, 2.38],
    [0.44, 2.5],
  ]);
  for (const m of [-1, 1]) {
    const side = (f: (y: number) => number) => (y: number) => f(y) * m;
    panel(sculpt, { y: [0.085, 0.228], from: side(level(0.07)), to: side(level(1.16)), thick: FOAM, color: coat });
    panel(sculpt, { y: [0.234, 0.425], from: side(level(0.07)), to: side(chestEdge), thick: FOAM, color: coat });
    // A zipped pocket on the lower front, with its flap, and a reflective patch on the chest.
    panel(sculpt, { y: [0.1, 0.19], from: side(level(0.2)), to: side(level(0.92)), thick: 0.016, over: FOAM, color: accent });
    panel(sculpt, { y: [0.182, 0.212], from: side(level(0.18)), to: side(level(0.95)), thick: 0.021, over: FOAM, color: WEBBING });
    panel(sculpt, { y: [0.352, 0.37], from: side(level(0.2)), to: side(level(0.6)), thick: 0.007, over: FOAM, color: REFLECTIVE });
    // Shoulder straps, padded, from the chest over to the back.
    shoulderStrap(sculpt, m, coat, accent);
    // Side straps, pulled in across the gap under the arm.
    for (const y of [0.125, 0.2, 0.272]) {
      const across = curve([
        [1.0, FOAM + 0.001],
        [1.18, FOAM - 0.006],
        [1.4, 0.012],
        [1.75, 0.012],
        [1.98, FOAM_BACK - 0.006],
        [2.16, FOAM_BACK + 0.001],
      ]);
      belt(sculpt, m, y, across);
      const at = bodyPoint(y, 1.06 * m, FOAM + 0.006);
      sculpt.block(at, [0.028, 0.03, 0.012], BUCKLE, 0, -1.0 * m);
    }
  }
  panel(sculpt, { y: [0.1, 0.228], from: level(1.96), to: level(Math.PI * 2 - 1.96), thick: FOAM_BACK, color: coat });
  panel(sculpt, { y: [0.234, 0.44], from: backEdge, to: (y) => Math.PI * 2 - backEdge(y), thick: FOAM_BACK, color: coat });
  panel(sculpt, { y: [0.345, 0.367], from: level(2.75), to: level(Math.PI * 2 - 2.75), thick: 0.007, over: FOAM_BACK, color: REFLECTIVE });
  // The zip between the front panels, and its pull.
  panel(sculpt, { y: [0.09, 0.418], from: level(-0.1), to: level(0.1), thick: 0.024, color: WEBBING });
  sculpt.block(bodyPoint(0.395, 0, 0.029), [0.008, 0.026, 0.006], REFLECTIVE);
  // The waist belt's buckle, in front.
  sculpt.block(bodyPoint(0.125, 0, 0.034), [0.05, 0.032, 0.016], BUCKLE);
}

function shoulderStrap(sculpt: Sculpt, m: number, coat: number, accent: number): void {
  // Down the middle of the strap: sideways, up, back; and which way is out.
  const path: [Point, Point][] = [
    [
      [0.082, 0.395, -0.118],
      [0, 0.1, -1],
    ],
    [
      [0.084, 0.43, -0.112],
      [0, 0.35, -0.9],
    ],
    [
      [0.088, 0.468, -0.082],
      [0.05, 0.75, -0.6],
    ],
    [
      [0.092, 0.492, -0.036],
      [0.12, 1, -0.2],
    ],
    [
      [0.093, 0.496, 0.016],
      [0.12, 1, 0.12],
    ],
    [
      [0.09, 0.481, 0.066],
      [0.05, 0.8, 0.55],
    ],
    [
      [0.086, 0.448, 0.106],
      [0, 0.4, 0.9],
    ],
    [
      [0.084, 0.41, 0.122],
      [0, 0.1, 1],
    ],
  ];
  const rows = path.map(([p, n], i): Point[] => {
    const half = i === 0 || i === path.length - 1 ? 0.024 : 0.027;
    const l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    return [
      [-half, -0.013],
      [-half, 0.005],
      [-half + 0.008, 0.012],
      [half - 0.008, 0.012],
      [half, 0.005],
      [half, -0.013],
    ].map(([w, o]): Point => [m * (p[0] + w + (n[0] / l) * o), p[1] + (n[1] / l) * o - w * 0.28, p[2] + (n[2] / l) * o]);
  });
  sculpt.grid(rows, (r) => (r === 1 ? accent : coat), { closed: true, capStart: true, capEnd: true });
}

/** The torso: wet suit, neck and life jacket, up to the neck's base at `TORSO_LENGTH`. */
export function torsoGeometry(coat: number): BufferGeometry {
  const sculpt = new Sculpt();
  const sides = 20;
  const around = Array.from({ length: sides }, (_, i) => ((i + 0.5) / sides) * Math.PI * 2);
  sculpt.grid(
    BODY.map(([y]) => around.map((a) => bodyPoint(y, a))),
    // The sides are stretch panels: columns 3 to 5 and 13 to 15 of the 20.
    (_r, c) => ((c >= 3 && c <= 5) || (c >= 13 && c <= 15) ? SUIT_PANEL : SUIT),
    { closed: true, capStart: true },
  );
  // The collar, then the neck leaning forward into the jaw.
  const neck: Ring[] = [
    { at: [0, 0.495, 0.016], wide: 0.066, deep: 0.063 },
    { at: [0, 0.53, 0.013], wide: 0.063, deep: 0.063 },
    { at: [0, 0.533, 0.013], wide: 0.057, deep: 0.057 },
    { at: [0, 0.56, 0.01], wide: 0.054, deep: 0.055 },
    { at: [0, 0.62, 0.012], wide: 0.054, deep: 0.056 },
  ];
  sculpt.grid(limb(neck, 14), (r) => (r === 0 ? SUIT_PANEL : r === 1 ? SUIT : shade(SKIN, 0.86)), { closed: true });
  sculptJacket(sculpt);
  return paintCrew(sculpt.build(), coat);
}

/** Legs on a seat: thighs forward from `hip` high and `back` behind the eyes, shins down, boots braced on the floor. */
export function legsGeometry(hip: number, back: number): BufferGeometry {
  const sculpt = new Sculpt();
  for (const m of [-1, 1]) {
    const ring = (x: number, y: number, z: number, wide: number, deep: number): Ring => ({ at: [x * m, y, z], wide, deep });
    const rings = [
      ring(0.085, hip - 0.004, back + 0.07, 0.03, 0.03),
      ring(0.086, hip - 0.002, back + 0.055, 0.066, 0.062),
      ring(0.088, hip, back, 0.084, 0.079),
      ring(0.1, hip + 0.012, back - 0.12, 0.081, 0.077),
      ring(0.122, 0.366, -0.18, 0.071, 0.07),
      ring(0.14, 0.392, -0.295, 0.059, 0.061),
      ring(0.146, 0.396, -0.34, 0.056, 0.061),
      ring(0.147, 0.376, -0.382, 0.055, 0.061),
      ring(0.143, 0.33, -0.405, 0.052, 0.055),
      ring(0.136, 0.268, -0.424, 0.054, 0.058),
      ring(0.124, 0.198, -0.452, 0.046, 0.05),
      ring(0.112, 0.138, -0.48, 0.036, 0.038),
      ring(0.106, 0.105, -0.494, 0.036, 0.037),
    ];
    const sides = 12;
    sculpt.grid(
      limb(rings, sides),
      (r, c) => {
        // The columns from 6 to 11 are the top of the thigh and the front of the shin.
        const top = c >= 6;
        if (r >= 5 && r <= 8 && c >= 7 && c <= 10) return RUBBER;
        if (r >= 11) return BOOT;
        return !top || c === 6 || c === 11 ? SUIT_PANEL : SUIT;
      },
      { closed: true, capStart: true },
    );
    sculptBoot(sculpt, m);
  }
  return sculpt.build();
}

/** A neoprene boot with a rubber sole, heel under the ankle, braced toes up. */
function sculptBoot(sculpt: Sculpt, m: number): void {
  // Along the foot: how far forward of the heel, half width, height, and where its top leans in to.
  const slices = [
    [0, 0.018, 0.05],
    [0.012, 0.031, 0.085],
    [0.05, 0.036, 0.108],
    [0.09, 0.037, 0.1],
    [0.135, 0.042, 0.074],
    [0.18, 0.046, 0.055],
    [0.215, 0.042, 0.044],
    [0.24, 0.028, 0.034],
    [0.248, 0.012, 0.026],
  ];
  const rows = slices.map(([f, half, high]) => {
    const z = -0.455 - f;
    const x = (0.102 - f * 0.05) * m;
    // The hull sweeps up towards the bow, so the heel is a little off the middle's floor and the toes higher.
    const base = 0.024 + 0.05 * Math.pow(f / 0.248, 2);
    return [
      [half * 0.8, 0],
      [half * 1.06, 0.004],
      [half * 1.06, 0.016],
      [half * 0.98, 0.02],
      [half * 0.9, high * 0.62],
      [half * 0.45, high * 0.96],
      [-half * 0.45, high * 0.96],
      [-half * 0.9, high * 0.62],
      [-half * 0.98, 0.02],
      [-half * 1.06, 0.016],
      [-half * 1.06, 0.004],
      [-half * 0.8, 0],
    ].map(([dx, dy]): Point => [x + dx, base + dy, z]);
  });
  sculpt.grid(rows, (r, c) => (c <= 2 || c >= 8 ? RUBBER : r === 3 && c >= 3 && c <= 7 ? SUIT_PANEL : BOOT), {
    closed: true,
    capStart: true,
    capEnd: true,
  });
}

/** Along an arm: how far (1 its whole length) and how thick, m. Rounded past both ends, so a bent joint stays full. */
type ArmShape = readonly (readonly [number, number])[];
export const UPPER_ARM_SHAPE: ArmShape = [
  [-0.19, 0.02],
  [-0.14, 0.046],
  [-0.02, 0.066],
  [0.14, 0.067],
  [0.36, 0.057],
  [0.6, 0.053],
  [0.85, 0.046],
  [1, 0.045],
  [1.1, 0.036],
  [1.15, 0.016],
];
export const FOREARM_SHAPE: ArmShape = [
  [-0.15, 0.016],
  [-0.1, 0.036],
  [0, 0.0455],
  [0.18, 0.0475],
  [0.42, 0.043],
  [0.75, 0.033],
  [0.95, 0.029],
  [1.04, 0.027],
];

/** A wet suit sleeve one metre long along +Z, to be scaled to an arm's length. */
export function sleeveGeometry(shape: ArmShape, joint: readonly [number, number]): BufferGeometry {
  const sculpt = new Sculpt();
  const rows = shape.map(([z, r]) =>
    Array.from({ length: 12 }, (_, k): Point => {
      const a = (k / 12) * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r, z];
    }),
  );
  sculpt.grid(rows, (r) => (r >= joint[0] && r <= joint[1] ? SUIT_PANEL : SUIT), { closed: true, capStart: true, capEnd: true });
  return sculpt.build();
}
