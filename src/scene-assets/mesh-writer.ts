import { BufferAttribute, BufferGeometry, Color } from '@iwsdk/core';

/**
 * Writes flat-shaded, vertex-coloured triangles straight into arrays. The
 * river's scenery is tens of thousands of triangles built when a river is
 * chosen, on the headset; `mergeParts` (lowpoly.ts) makes a geometry for
 * each part and would take seconds over it.
 */
export class MeshWriter {
  private pos = new Float32Array(9 * 1024);
  private col = new Float32Array(9 * 1024);
  private at = 0;
  private readonly color = new Color();

  get triangles(): number {
    return this.at / 9;
  }

  private grow(): void {
    const pos = new Float32Array(this.pos.length * 2);
    const col = new Float32Array(this.col.length * 2);
    pos.set(this.pos);
    col.set(this.col);
    this.pos = pos;
    this.col = col;
  }

  /** One triangle, anticlockwise from outside, in one colour. */
  tri(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    hex: number,
    shade = 1,
  ): void {
    if (this.at + 9 > this.pos.length) this.grow();
    const p = this.pos;
    const i = this.at;
    p[i] = ax;
    p[i + 1] = ay;
    p[i + 2] = az;
    p[i + 3] = bx;
    p[i + 4] = by;
    p[i + 5] = bz;
    p[i + 6] = cx;
    p[i + 7] = cy;
    p[i + 8] = cz;
    this.color.setHex(hex);
    for (let k = 0; k < 9; k += 3) {
      this.col[i + k] = Math.min(1, this.color.r * shade);
      this.col[i + k + 1] = Math.min(1, this.color.g * shade);
      this.col[i + k + 2] = Math.min(1, this.color.b * shade);
    }
    this.at += 9;
  }

  /** An open cone (or a tapered tube, with `topR`), `sides` round, standing on (x, y, z). */
  cone(x: number, y: number, z: number, r: number, h: number, sides: number, hex: number, shade = 1, topR = 0, turn = 0): void {
    for (let i = 0; i < sides; i++) {
      const a = turn + (i / sides) * Math.PI * 2;
      const b = turn + ((i + 1) / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      // Shade the sides a little differently so the facets read in flat light.
      const k = shade * (0.94 + 0.12 * ((i * 7) % 3) * 0.5);
      this.tri(x + cb * r, y, z + sb * r, x + ca * r, y, z + sa * r, x + ca * topR, y + h, z + sa * topR, hex, k);
      if (topR > 0) this.tri(x + cb * r, y, z + sb * r, x + ca * topR, y + h, z + sa * topR, x + cb * topR, y + h, z + sb * topR, hex, k);
    }
  }

  /** A lumpy ball: an icosahedron, each corner pushed about by `random`; `color` picks by height (-1 to 1). */
  blob(
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    rough: number,
    random: () => number,
    color: (height: number, worldY: number) => number,
    fine = false,
  ): void {
    const verts = fine ? FINE_VERTS : ICO_VERTS;
    const faces = fine ? FINE_FACES : ICO_FACES;
    const n = verts.length / 3;
    const v = BLOB;
    for (let i = 0; i < n; i++) {
      const k = 1 + (random() - 0.5) * 2 * rough;
      v[i * 3] = x + verts[i * 3] * rx * k;
      v[i * 3 + 1] = y + verts[i * 3 + 1] * ry * k;
      v[i * 3 + 2] = z + verts[i * 3 + 2] * rz * k;
    }
    for (let f = 0; f < faces.length; f += 3) {
      const a = faces[f] * 3;
      const b = faces[f + 1] * 3;
      const c = faces[f + 2] * 3;
      const h = (verts[a + 1] + verts[b + 1] + verts[c + 1]) / 3;
      const wy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3;
      this.tri(v[a], v[a + 1], v[a + 2], v[b], v[b + 1], v[b + 2], v[c], v[c + 1], v[c + 2], color(h, wy), 0.93 + random() * 0.14);
    }
  }

  /** A box between two corners. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, hex: number): void {
    const q = (a: number[], b: number[], c: number[], d: number[], s: number) => {
      this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], hex, s);
      this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], hex, s);
    };
    q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 1);
    q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 1);
    q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 1);
    q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1);
    q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 1);
  }

  /** A rough log from a to b; `caps` closes its ends, for one whose ends can be seen. */
  log(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ra: number,
    rb: number,
    sides: number,
    hex: number,
    caps = false,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    // Two directions square to it.
    let ux = -dz / l;
    let uz = dx / l;
    const flat = Math.sqrt(ux * ux + uz * uz);
    if (flat < 0.05) {
      ux = 1;
      uz = 0;
    } else {
      ux /= flat;
      uz /= flat;
    }
    const wx = (dy / l) * uz;
    const wy = (dz / l) * ux - (dx / l) * uz;
    const wz = -(dy / l) * ux;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const b = ((i + 1) / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      const px = ux * ca + wx * sa;
      const py = wy * sa;
      const pz = uz * ca + wz * sa;
      const qx = ux * cb + wx * sb;
      const qy = wy * sb;
      const qz = uz * cb + wz * sb;
      const k = 0.92 + 0.08 * (i % 3);
      const [x0, y0, z0] = [ax + px * ra, ay + py * ra, az + pz * ra];
      const [x1, y1, z1] = [ax + qx * ra, ay + qy * ra, az + qz * ra];
      const [x2, y2, z2] = [bx + qx * rb, by + qy * rb, bz + qz * rb];
      const [x3, y3, z3] = [bx + px * rb, by + py * rb, bz + pz * rb];
      this.tri(x0, y0, z0, x1, y1, z1, x2, y2, z2, hex, k);
      this.tri(x0, y0, z0, x2, y2, z2, x3, y3, z3, hex, k);
      if (caps) {
        this.tri(ax, ay, az, x1, y1, z1, x0, y0, z0, hex, 0.95);
        this.tri(bx, by, bz, x3, y3, z3, x2, y2, z2, hex, 0.95);
      }
    }
  }

  /**
   * A closed skin over a row of rings, each with the same number of corners,
   * going round anticlockwise as seen by someone the rings are coming
   * towards. `hex` colours the band after each ring; the first and last
   * rings are filled in.
   */
  loft(rings: readonly (readonly (readonly [number, number, number])[])[], hex: (band: number) => number, shade = 1): void {
    const n = rings[0].length;
    const last = rings.length - 1;
    for (let i = 0; i < last; i++) {
      for (let j = 0; j < n; j++) {
        const a = rings[i][j];
        const b = rings[i][(j + 1) % n];
        const c = rings[i + 1][(j + 1) % n];
        const d = rings[i + 1][j];
        const k = shade * (0.96 + 0.04 * (j % 3));
        this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], hex(i), k);
        this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], hex(i), k);
      }
    }
    for (const [ring, flip, color] of [
      [rings[0], true, hex(0)],
      [rings[last], false, hex(last - 1)],
    ] as const) {
      const [x, y, z] = [0, 1, 2].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / n);
      for (let j = 0; j < n; j++) {
        const p = ring[flip ? (j + 1) % n : j];
        const q = ring[flip ? j : (j + 1) % n];
        this.tri(x, y, z, p[0], p[1], p[2], q[0], q[1], q[2], color, shade);
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos.slice(0, this.at), 3));
    g.setAttribute('color', new BufferAttribute(this.col.slice(0, this.at), 3));
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_VERTS = unit([
  -1,
  PHI,
  0,
  1,
  PHI,
  0,
  -1,
  -PHI,
  0,
  1,
  -PHI,
  0,
  0,
  -1,
  PHI,
  0,
  1,
  PHI,
  0,
  -1,
  -PHI,
  0,
  1,
  -PHI,
  PHI,
  0,
  -1,
  PHI,
  0,
  1,
  -PHI,
  0,
  -1,
  -PHI,
  0,
  1,
]);
const ICO_FACES = [
  0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3,
  8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
];
const [FINE_VERTS, FINE_FACES] = split(ICO_VERTS, ICO_FACES);
const BLOB = new Float32Array(FINE_VERTS.length);

function unit(v: number[]): number[] {
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i], v[i + 1], v[i + 2]);
    v[i] /= l;
    v[i + 1] /= l;
    v[i + 2] /= l;
  }
  return v;
}

/** Each triangle into four, on the sphere. */
function split(verts: number[], faces: number[]): [number[], number[]] {
  const v = verts.slice();
  const out: number[] = [];
  const mids = new Map<string, number>();
  const mid = (a: number, b: number): number => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let i = mids.get(key);
    if (i === undefined) {
      i = v.length / 3;
      const m = unit([v[a * 3] + v[b * 3], v[a * 3 + 1] + v[b * 3 + 1], v[a * 3 + 2] + v[b * 3 + 2]]);
      v.push(...m);
      mids.set(key, i);
    }
    return i;
  };
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [faces[f], faces[f + 1], faces[f + 2]];
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    out.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }
  return [v, out];
}
