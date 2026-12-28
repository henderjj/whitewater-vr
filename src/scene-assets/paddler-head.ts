import type { BufferGeometry } from '@iwsdk/core';
import { shade } from './lowpoly.js';
import { crewShade, curve, paintCrew, type Point, Sculpt } from './sculpt.js';

/**
 * A paddler's head at life size: a sculpted face, ears, short hair and a
 * whitewater helmet with vents and a chin strap (docs/graphics.md). The
 * origin is between the eyes with the face towards -Z.
 *
 * Measured in millimetres here, with `f` for how far forward of the eyes
 * something is (-Z). The proportions are an average adult's: 23 cm from chin
 * to crown with the eyes half way, 15 cm wide, 19 cm deep, pupils 63 mm
 * apart, the nose's base 47 mm and the mouth 68 mm below the eyes.
 */

const SKIN = 0xd9a27e;
const LIP = 0xb8705f;
const HAIR = 0x4a3426;
const EYE_WHITE = 0xe9e4dc;
const IRIS = 0x4f6f7d;
const PUPIL = 0x14161a;
const STRAP = 0x24282d;
const LINING = 0x1d2024;

const mm = (x: number, y: number, f: number): Point => [x / 1000, y / 1000, -f / 1000];
const bump = (d: number, width: number): number => Math.exp(-(d * d) / (width * width));

/** The widest part of the head, over the ears, is this far behind the eyes. */
const SIDE = -88;

/** The front of the face down its middle, without the nose. */
const front = curve([
  [-121, -26],
  [-114, 2],
  [-106, 13],
  [-98, 15],
  [-88, 10],
  [-78, 14],
  [-68, 14],
  [-56, 15],
  [-46, 13],
  [-20, 9],
  [0, 9],
  [12, 14],
  [24, 18],
  [45, 15],
  [62, 6],
  [78, -10],
]);
/** Half the head's width. */
const width = curve([
  [-121, 38],
  [-114, 43],
  [-104, 51],
  [-90, 58],
  [-70, 62],
  [-45, 65],
  [-20, 69],
  [10, 73],
  [40, 74],
  [78, 60],
]);
/** The back of the head, running into the neck. */
const back = curve([
  [-121, -146],
  [-90, -148],
  [-60, -160],
  [-30, -176],
  [10, -186],
  [45, -180],
  [78, -160],
]);
/** How far the jaw's line climbs from the chin to the ear. */
const climb = curve([
  [-121, 46],
  [-114, 44],
  [-100, 30],
  [-80, 12],
  [-60, 0],
]);

/** Heights of the rows of the head, and which of them are the lips'. */
const ROWS = [76, 60, 46, 35, 27, 20, 13, 7, 0, -7, -14, -22, -30, -37, -43, -48, -54, -61, -68, -76, -83, -90, -98, -106, -114, -121];
const MOUTH = ROWS.indexOf(-68);
/** The columns from the middle of the face to the middle of the back, as angles. */
const COLUMNS = [0, 0.09, 0.17, 0.26, 0.36, 0.47, 0.59, 0.72, 0.87, 1.04, 1.25, 1.5, 1.8, 2.15, 2.6, Math.PI];

/** How far the features stand out from the plain head at (x, y); x is half the face's. */
function features(x: number, y: number): number {
  let out = 0;
  // The nose: a ridge that widens and rises to the tip, with a wing each side.
  const ridge = curve([
    [-51, 0],
    [-46, 11],
    [-41, 20],
    [-35, 23],
    [-26, 18],
    [-12, 11],
    [2, 5],
    [14, 1],
    [20, 0],
  ])(y);
  const half = curve([
    [-48, 13],
    [-38, 13],
    [-20, 11],
    [0, 9],
  ])(y);
  out += ridge * Math.max(0, 1 - Math.pow(x / half, 1.7));
  out += 9 * bump(x - 13, 5) * bump(y + 41, 7);
  // Sockets under the brow, cheekbones, the hollow below them.
  out -= 13 * bump(x - 32, 17) * bump(y - 1, 13);
  out += 4 * bump(x - 28, 24) * bump(y - 21, 8);
  out += 6 * bump(x - 45, 17) * bump(y + 27, 15);
  out -= 3.5 * bump(x - 47, 14) * bump(y + 62, 16);
  // The folds from the nose to the mouth's corners, lips, the dent under them, and the chin.
  out -= 2 * bump(x - 25, 6) * bump(y + 55, 12);
  out += 5 * bump(x, 21) * bump(y + 62, 6);
  out += 6 * bump(x, 18) * bump(y + 75, 6);
  out -= 2.5 * bump(x, 26) * bump(y + 68, 3.2);
  out += 4 * bump(x, 17) * bump(y + 104, 10);
  return out;
}

/** A point of the head's surface, for row height `y` and column angle `a` from the face's middle. */
function headPoint(y: number, a: number): Point {
  const w = width(y);
  const s = Math.sin(a);
  const c = Math.cos(a);
  const x = w * Math.pow(Math.abs(s), 0.88);
  let f = c >= 0 ? SIDE + (front(y) - SIDE) * Math.pow(c, 0.8) : SIDE + (back(y) - SIDE) * Math.pow(-c, 0.9);
  if (c > 0) f += features(x, y);
  return [x, y + climb(y) * Math.min(1, Math.max(0, (front(y) - f) / 85)), f];
}

/** The front of the face at (x, y), for laying things on it. */
function faceAt(x: number, y: number): number {
  const s = Math.pow(Math.min(1, Math.abs(x) / width(y)), 1 / 0.88);
  return SIDE + (front(y) - SIDE) * Math.pow(Math.sqrt(1 - s * s), 0.8) + features(Math.abs(x), y);
}

/** Warm cheeks and nose, a day's beard, and shadow in the sockets and under the jaw. */
function complexion([x, y, z]: Point, color: number): Point {
  if (color !== SKIN) return [1, 1, 1];
  const [side, up, f] = [Math.abs(x) * 1000, y * 1000, -z * 1000];
  const blush = 0.75 * bump(side - 42, 17) * bump(up + 28, 16) + 0.6 * bump(side, 12) * bump(up + 38, 10);
  const beard = Math.min(1, Math.max(0, (-46 - up) / 14)) * Math.min(1, Math.max(0, (f + 75) / 20));
  const shadow = 0.3 * bump(side - 30, 16) * bump(up - 3, 12) + (f < -5 ? 0.35 * Math.min(1, Math.max(0, (-96 - up) / 20)) : 0);
  const k = 1 - shadow;
  return [k * (1 - 0.16 * beard), k * (1 - 0.2 * blush - 0.17 * beard), k * (1 - 0.24 * blush - 0.13 * beard)];
}

function sculptFace(sculpt: Sculpt): void {
  const turns = [...COLUMNS, ...COLUMNS.slice(1, -1).reverse()];
  const mirror = COLUMNS.length;
  const rows = ROWS.map((y, r) =>
    turns.map((a, c): Point => {
      let row = y;
      const across = width(y) * Math.pow(Math.sin(a), 0.88);
      if (Math.abs(r - MOUTH) === 1 && a < 1) {
        // The lips' edges close on the mouth's corners, 25 mm out.
        const open = across < 25 ? Math.max(0.12, 1 - Math.pow(across / 26, 2)) : Math.min(1, 0.12 + (across - 25) / 14);
        row = -68 + (y + 68) * open;
        // The dip in the middle of the upper lip.
        if (y > -68 && c === 0) row -= 1.2;
      }
      const [x, h, f] = headPoint(row, a);
      return mm(c < mirror ? x : -x, h, f);
    }),
  );
  const last = COLUMNS.length - 1;
  sculpt.grid(
    rows,
    (r, c) => {
      const column = c < last ? c : 2 * last - 1 - c;
      const y = (ROWS[r] + ROWS[r + 1]) / 2;
      const across = width(y) * Math.pow(Math.sin((COLUMNS[column] + COLUMNS[column + 1]) / 2), 0.88);
      if ((r === MOUTH - 1 || r === MOUTH) && across < 25 && column < 7) return r === MOUTH ? LIP : shade(LIP, 0.86);
      // Hair behind and above the ears, down to the nape, with a sideburn in front of them.
      if (column >= 11 && y > -62) return HAIR;
      if (column === 10 && y > -18) return HAIR;
      return SKIN;
    },
    { closed: true, capStart: true, tint: complexion },
  );
}

/** A slice of a ball round an eye, from pole to pole (nose side to ear side), between two angles up from straight ahead. */
function lid(sculpt: Sculpt, m: number, radius: number, from: number, to: number, color: number): void {
  const across = 8;
  const rows = Array.from({ length: 5 }, (_, i) => {
    // The first row tucks the lid's edge in against the eye.
    const a = from + ((to - from) * Math.max(0, i - 1)) / 3;
    const r = i === 0 ? radius - 1.6 : radius;
    return Array.from({ length: across + 1 }, (_unused, k): Point => {
      const b = (k / across - 0.5) * Math.PI * 0.98;
      return eyePoint(m, Math.sin(b) * r, Math.sin(a) * Math.cos(b) * r, Math.cos(a) * Math.cos(b) * r);
    });
  });
  sculpt.grid(rows, color);
}

const EYE: Point = [31.5, -0.5, -9.5];
const EYE_RADIUS = 11.6;
/** The outer corner of an eye sits a little higher than the inner one. */
const CANT = 0.08;

function eyePoint(m: number, x: number, y: number, f: number): Point {
  // The face curves away, so the lids turn out with it.
  const out = 0.16;
  const x1 = x * Math.cos(out) + f * Math.sin(out);
  const f1 = -x * Math.sin(out) + f * Math.cos(out);
  return mm(m * (EYE[0] + x1), EYE[1] + y + x1 * CANT, EYE[2] + f1);
}

function sculptEye(sculpt: Sculpt, m: number): void {
  const sides = 12;
  // Rings out from the middle of the pupil: pupil, iris, white.
  const rings = [0, 2.1, 5.9, 8.6, 11.2];
  const rows = rings.map((r) =>
    Array.from({ length: sides }, (_, k): Point => {
      const a = (k / sides) * Math.PI * 2;
      const f = Math.sqrt(EYE_RADIUS * EYE_RADIUS - r * r);
      return mm(m * EYE[0] + Math.cos(a) * r, EYE[1] + Math.sin(a) * r, EYE[2] + f);
    }),
  );
  sculpt.grid(rows, (r) => (r === 0 ? PUPIL : r === 1 ? IRIS : EYE_WHITE), { closed: true });
  lid(sculpt, m, EYE_RADIUS + 1.5, 0.33, 1.35, shade(SKIN, 0.8));
  lid(sculpt, m, EYE_RADIUS + 0.9, -0.38, -1.05, shade(SKIN, 0.86));
  // Lashes: a dark line along the upper lid's edge.
  lid(sculpt, m, EYE_RADIUS + 1.9, 0.29, 0.38, 0x3a2a22);

  // The eyebrow, thick by the nose and thinning outwards.
  const brow = [12, 18, 25, 32, 39, 46, 51].map((x, i) => {
    const y = [17, 19.5, 21.5, 22.5, 22, 19.5, 16.5][i];
    const half = [2.2, 3.4, 3.6, 3.3, 2.7, 1.9, 0.8][i];
    const lift = [0, 3.4, 3.6, 3.6, 3.5, 3.2, 0][i];
    return [
      mm(m * x, y - half - 0.8, faceAt(x, y - half) - 1.5),
      mm(m * x, y - half * 0.4, faceAt(x, y) + lift),
      mm(m * x, y + half * 0.5, faceAt(x, y + half * 0.5) + lift),
      mm(m * x, y + half + 0.8, faceAt(x, y + half) - 1.5),
    ];
  });
  sculpt.grid(brow, HAIR);
}

/** An ear: a dished oval leaning back, with a rim. */
function sculptEar(sculpt: Sculpt, m: number): void {
  const sides = 12;
  // Each ring: its size against the ear's, and how far it stands out from the head.
  const rings: [number, number][] = [
    [0.72, 0],
    [0.95, 12],
    [1, 17],
    [0.84, 18.5],
    [0.66, 13],
    [0.3, 9],
  ];
  const rows = rings.map(([k, out]) =>
    Array.from({ length: sides }, (_, i): Point => {
      const a = (i / sides) * Math.PI * 2;
      const up = Math.sin(a);
      // Rounder above, drawn in to the lobe below.
      const f = Math.cos(a) * k * (up > 0 ? 17 : 17 + up * 6);
      const y = up * k * 31;
      // The back edge stands further off the head than the front.
      return mm(m * (62 + out * (0.55 - 0.45 * Math.cos(a))), -19 + y, -93 + f - y * 0.22);
    }),
  );
  sculpt.grid(rows, (r) => shade(SKIN, r >= 4 ? 0.74 : r === 3 ? 0.86 : 0.97), { closed: true, capEnd: true });
}

/** The helmet's middle, and its half sizes to the side, up, forward and back. */
const SHELL = { y: 26, f: -84, side: 97, up: 111, front: 119, back: 121 };
/** The rim's height round the head: over the brow, up over the ears, down to the nape. */
const rim = curve([
  [0, 37],
  [0.5, 36],
  [0.95, 27],
  [1.35, 16],
  [1.75, 14],
  [2.15, -12],
  [2.6, -30],
  [Math.PI, -32],
]);
const SHELL_COLUMNS = 32;

/** A point of the helmet, `t` of the way from the rim to the crown at angle `a` from the front, `off` out from its shell. */
function shellPoint(a: number, t: number, off: number): Point {
  const turned = a > Math.PI ? 2 * Math.PI - a : a;
  const low = Math.asin(Math.max(-0.6, (rim(turned) - SHELL.y) / SHELL.up));
  const e = low + (Math.PI / 2 - low) * t;
  // Squarer than a ball, as helmets are.
  const level = Math.pow(Math.max(0, Math.cos(e)), 0.82);
  const c = Math.cos(a);
  return mm(
    Math.sin(a) * level * (SHELL.side + off),
    SHELL.y + Math.sin(e) * (SHELL.up + off),
    SHELL.f + c * level * ((c > 0 ? SHELL.front : SHELL.back) + off),
  );
}

function sculptHelmet(sculpt: Sculpt): void {
  const trim = crewShade(0.55);
  // From inside the rim, round its rolled edge, up over the shell.
  const profile: [t: number, off: number][] = [
    [0.06, -20],
    [-0.01, -17],
    [-0.035, -2],
    [-0.02, 2.5],
    [0.055, 3.2],
    [0.065, 0],
    [0.2, 0],
    [0.36, 0],
    [0.52, 0],
    [0.68, 0],
    [0.84, 0],
    [0.95, 0],
    [1, 0],
  ];
  const angles = Array.from({ length: SHELL_COLUMNS }, (_, c) => (c / SHELL_COLUMNS) * Math.PI * 2);
  const rows = profile.map(([t, off]) => angles.map((a) => shellPoint(a, t, off)));
  /** Vents: pairs of slots over the forehead, the sides and the back, one row up from the next. */
  const vent = (r: number, c: number): boolean => {
    const k = c < SHELL_COLUMNS / 2 ? c : SHELL_COLUMNS - 1 - c;
    if (r === 7) return k === 1 || k === 4 || k === 7 || k === 11 || k === 14;
    return r === 9 && (k === 2 || k === 6 || k === 9 || k === 13);
  };
  const open: [number, number][] = [];
  sculpt.grid(
    rows,
    (r, c) => {
      if (vent(r, c)) open.push([r, c]);
      return r < 2 ? LINING : r < 5 ? trim : crewShade();
    },
    { closed: true },
  );
  for (const [r, c] of open) {
    const a0 = angles[c];
    const a1 = a0 + (Math.PI * 2) / SHELL_COLUMNS;
    const [t0, t1] = [profile[r][0], profile[r + 1][0]];
    // A dark slot, a hair proud of the shell so the two never flicker.
    const ring = (inset: number, off: number): Point[] => {
      const [da, dt] = [(a1 - a0) * inset, (t1 - t0) * inset];
      return [
        shellPoint(a0 + da, t0 + dt, off),
        shellPoint((a0 + a1) / 2, t0 + dt * 0.7, off),
        shellPoint(a1 - da, t0 + dt, off),
        shellPoint(a1 - da, t1 - dt, off),
        shellPoint((a0 + a1) / 2, t1 - dt * 0.7, off),
        shellPoint(a0 + da, t1 - dt, off),
      ];
    };
    sculpt.grid([ring(0.02, -1), ring(0.07, 3.4), ring(0.16, 3.6)], LINING, { closed: true, capEnd: true });
  }
  // A short peak over the brow.
  const peak = [0, 1, 2, 3].map((i) =>
    Array.from({ length: 9 }, (_, k): Point => {
      const a = (k / 8 - 0.5) * 1.5;
      const [x, y, z] = shellPoint(a < 0 ? a + Math.PI * 2 : a, 0.02, 0);
      const out = [-4, 19, 19, -4][i] * Math.sqrt(Math.max(0, 1 - Math.pow(k / 4 - 1, 2) * 0.9)) - (i % 3 ? 0 : 1);
      return [x, y + [5.5, -1, -4, -3][i] / 1000, z - out / 1000];
    }),
  );
  sculpt.grid(peak, trim);
}

/** A flat webbing strap through `path` (mm), `wide` across, facing away from the head's middle. */
function strap(sculpt: Sculpt, path: readonly Point[], wide: number, color: number): void {
  const rows = path.map((p, i): Point[] => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const out = norm([p[0], (p[1] + 40) * 0.4, p[2] + 70]);
    const s = norm([t[1] * out[2] - t[2] * out[1], t[2] * out[0] - t[0] * out[2], t[0] * out[1] - t[1] * out[0]]);
    const n = norm([s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]]);
    const k = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? -1 : 1;
    const h = wide / 2;
    return [
      [-h, -1.5],
      [-h + 1, 3.4],
      [h - 1, 3.4],
      [h, -1.5],
    ].map(([w, o]) => mm(p[0] + s[0] * w + n[0] * o * k, p[1] + s[1] * w + n[1] * o * k, p[2] + s[2] * w + n[2] * o * k));
  });
  sculpt.grid(rows, color, { closed: true });
}

function norm(v: Point): Point {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** A point on the head's side at height `y`, `f` forward of the eyes, for the straps. */
function sideAt(y: number, f: number): Point {
  // Look for the column whose surface is at that depth.
  let best = headPoint(y, 1);
  for (let a = 0.4; a < 2.2; a += 0.02) {
    const p = headPoint(y, a);
    if (Math.abs(p[2] - f) < Math.abs(best[2] - f)) best = p;
  }
  return best;
}

function sculptStraps(sculpt: Sculpt): void {
  for (const m of [-1, 1]) {
    const flip = (p: Point): Point => [p[0] * m, p[1], p[2]];
    const join = sideAt(-62, -70);
    // In front of the ear and behind it, meeting below it, then under the chin.
    strap(
      sculpt,
      [[80, 26, -62], sideAt(4, -63), sideAt(-20, -65), sideAt(-44, -67), join].map((p) => flip(p as Point)),
      13,
      STRAP,
    );
    strap(
      sculpt,
      [[82, 10, -124], sideAt(-22, -122), sideAt(-46, -108), join].map((p) => flip(p as Point)),
      13,
      STRAP,
    );
    strap(
      sculpt,
      [join, [47, -88, -52], [34, -108, -32], [16, -121, -20], [-1, -124, -17]].map((p) => flip(p as Point)),
      14,
      STRAP,
    );
  }
  // The buckle, on the left of the jaw.
  sculpt.block(mm(-40, -101, -40), [0.011, 0.024, 0.018], 0x4b5158, 0.55, 0.5);
}

/** The head and helmet in crew colour `color`. */
export function headGeometry(color: number): BufferGeometry {
  const sculpt = new Sculpt();
  sculptFace(sculpt);
  for (const m of [-1, 1]) {
    sculptEye(sculpt, m);
    sculptEar(sculpt, m);
  }
  sculptHelmet(sculpt);
  sculptStraps(sculpt);
  return paintCrew(sculpt.build(), color);
}
