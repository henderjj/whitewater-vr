import { BufferAttribute, BufferGeometry, Color } from '@iwsdk/core';
import { cornerKey } from './lowpoly.js';

/**
 * For bodies: low-poly surfaces sculpted as grids of points (a limb, a face,
 * a foam panel) rather than put together from boxes and balls. Everything
 * written to one `Sculpt` ends up in one non-indexed, vertex-coloured
 * geometry. Normals are smoothed across gentle bends and left sharp at
 * creases, so skin and neoprene look round without more triangles.
 * Deterministic, like the rest of the asset helpers.
 */

export type Point = readonly [number, number, number];

/** A colour per grid cell, by row and column. */
export type CellColor = number | ((row: number, column: number) => number);

export interface GridOptions {
  /** Join the last column to the first (a tube). */
  closed?: boolean;
  /** Close the first or last row with a fan to its middle. */
  capStart?: boolean;
  capEnd?: boolean;
  /** The bone every corner follows, for a skinned mesh. */
  bone?: number;
  /** Shade a corner: what to multiply its cell's colour by, red, green and blue. For soft changes across a surface. */
  tint?: (corner: Point, color: number) => Point;
}

/** Numbers past the last hex colour stand for the crew colour, in thousandths. */
const CREW = 0x1000000;

/** The crew colour at `factor` of its brightness, as a colour to sculpt with. `paintCrew` fills it in. */
export function crewShade(factor = 1): number {
  return CREW + Math.round(factor * 1000);
}

/** Give the parts of a sculpted geometry made in `crewShade` a colour (hex). Cheap enough to do in the headset. */
export function paintCrew(geometry: BufferGeometry, hex: number): BufferGeometry {
  const shades = geometry.userData.crewShades as Float32Array;
  const color = geometry.getAttribute('color') as BufferAttribute;
  const c = new Color(hex);
  for (let i = 0; i < shades.length; i++) {
    if (shades[i] > 0) color.setXYZ(i, c.r * shades[i], c.g * shades[i], c.b * shades[i]);
  }
  color.needsUpdate = true;
  return geometry;
}

const PLAIN: Point = [1, 1, 1];

export class Sculpt {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly bones: number[] = [];
  private readonly crewShades: number[] = [];
  private readonly tmp = new Color();

  get triangles(): number {
    return this.positions.length / 9;
  }

  tri(a: Point, b: Point, c: Point, color: number, bone = 0, tint?: GridOptions['tint']): void {
    this.positions.push(...a, ...b, ...c);
    const crew = color >= CREW ? (color - CREW) / 1000 : 0;
    this.tmp.setHex(crew > 0 ? 0xffffff : color);
    for (const corner of [a, b, c]) {
      const [r, g, bl] = tint?.(corner, color) ?? PLAIN;
      this.colors.push(this.tmp.r * r, this.tmp.g * g, this.tmp.b * bl);
      this.bones.push(bone);
      this.crewShades.push(crew);
    }
  }

  /**
   * A sheet of points, row by row. Which side is out is worked out from its
   * shape: away from its middle, so a sheet should bulge outwards.
   */
  grid(rows: readonly (readonly Point[])[], color: CellColor, options: GridOptions = {}): void {
    const columns = rows[0].length;
    const last = options.closed ? columns : columns - 1;
    const pick = typeof color === 'number' ? () => color : color;
    const faces: [Point, Point, Point, number][] = [];
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let c = 0; c < last; c++) {
        const d = (c + 1) % columns;
        const hex = pick(r, c);
        faces.push([rows[r][c], rows[r][d], rows[r + 1][d], hex], [rows[r][c], rows[r + 1][d], rows[r + 1][c], hex]);
      }
    }
    const cap = (row: readonly Point[], r: number, end: boolean) => {
      const m = middle(row);
      for (let c = 0; c < columns; c++) {
        const d = (c + 1) % columns;
        if (end) faces.push([row[c], row[d], m, pick(r, c)]);
        else faces.push([row[d], row[c], m, pick(r, c)]);
      }
    };
    if (options.capStart) cap(rows[0], 0, false);
    if (options.capEnd) cap(rows[rows.length - 1], rows.length - 2, true);
    const m = middle(rows.flat());
    let out = 0;
    for (const [a, b, c] of faces) {
      const n = cross(a, b, c);
      out += (a[0] + b[0] + c[0] - 3 * m[0]) * n[0] + (a[1] + b[1] + c[1] - 3 * m[1]) * n[1] + (a[2] + b[2] + c[2] - 3 * m[2]) * n[2];
    }
    for (const [a, b, c, hex] of faces) {
      const n = cross(a, b, c);
      // Corners that meet (a pole, a closed lid) leave empty triangles.
      if (n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-20) continue;
      if (out >= 0) this.tri(a, b, c, hex, options.bone, options.tint);
      else this.tri(a, c, b, hex, options.bone, options.tint);
    }
  }

  /** A box with its corner edges cut, `size` across, turned `pitch` about X and then `yaw` about Y. */
  block(at: Point, size: Point, color: number, pitch = 0, yaw = 0): void {
    const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const cut = Math.min(w, h) * 0.35;
    const outline: [number, number][] = [
      [w, h - cut],
      [w - cut, h],
      [cut - w, h],
      [-w, h - cut],
      [-w, cut - h],
      [cut - w, -h],
      [w - cut, -h],
      [w, cut - h],
    ];
    const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)];
    const rows = [-d, d].map((z) =>
      outline.map(([x, y]): Point => {
        const y1 = y * cp - z * sp;
        const z1 = y * sp + z * cp;
        return [at[0] + x * cy + z1 * sy, at[1] + y1, at[2] - x * sy + z1 * cy];
      }),
    );
    this.grid(rows, color, { closed: true, capStart: true, capEnd: true });
  }

  /** The corners' positions, for moving them into another space before `build`. */
  get corners(): number[] {
    return this.positions;
  }

  /** The bone of each corner. */
  get cornerBones(): readonly number[] {
    return this.bones;
  }

  /** Everything so far as one geometry, smooth where faces meet at less than `crease` radians. */
  build(crease = 0.75): BufferGeometry {
    const geometry = new BufferGeometry();
    const positions = new Float32Array(this.positions);
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3));
    geometry.setAttribute('normal', new BufferAttribute(creasedNormals(positions, crease), 3));
    geometry.userData.crewShades = new Float32Array(this.crewShades);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function middle(points: readonly Point[]): Point {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  return [x / points.length, y / points.length, z / points.length];
}

function cross(a: Point, b: Point, c: Point): [number, number, number] {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Each corner's normal: the mean of the faces there that lie within `crease` of its own, weighed by area. */
function creasedNormals(positions: Float32Array, crease: number): Float32Array {
  const faces = positions.length / 9;
  const areas = new Float32Array(faces * 3);
  const units = new Float32Array(faces * 3);
  const at = new Map<string, number[]>();
  const meeting: number[][] = [];
  const corner = (i: number): Point => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  for (let f = 0; f < faces; f++) {
    const n = cross(corner(f * 3), corner(f * 3 + 1), corner(f * 3 + 2));
    const l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
    for (let k = 0; k < 3; k++) {
      areas[f * 3 + k] = n[k];
      units[f * 3 + k] = n[k] / l;
      const key = cornerKey(...corner(f * 3 + k));
      let list = at.get(key);
      if (!list) at.set(key, (list = []));
      list.push(f);
      meeting.push(list);
    }
  }
  const limit = Math.cos(crease);
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < faces * 3; i++) {
    const f = Math.floor(i / 3) * 3;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const other of meeting[i]) {
      const g = other * 3;
      if (units[f] * units[g] + units[f + 1] * units[g + 1] + units[f + 2] * units[g + 2] < limit) continue;
      x += areas[g];
      y += areas[g + 1];
      z += areas[g + 2];
    }
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    normals[i * 3] = x / l;
    normals[i * 3 + 1] = y / l;
    normals[i * 3 + 2] = z / l;
  }
  return normals;
}

/** Straight lines through `[x, y]` pairs (x rising), held level beyond the ends. */
export function curve(points: readonly (readonly [number, number])[]): (x: number) => number {
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i];
      if (x <= x1) {
        const [x0, y0] = points[i - 1];
        const t = (x - x0) / (x1 - x0);
        // Eased, so a shape read off it has no kinks.
        return y0 + (y1 - y0) * t * t * (3 - 2 * t);
      }
    }
    return points[points.length - 1][1];
  };
}

/** One ring of a limb: its middle and its half sizes, sideways and front to back. */
export interface Ring {
  at: Point;
  wide: number;
  deep: number;
}

/** A limb through `rings`, square to the line between them, with `sideways` its left-right direction. */
export function limb(rings: readonly Ring[], sides: number, sideways: Point = [1, 0, 0]): Point[][] {
  return rings.map((ring, i) => {
    const a = rings[Math.max(0, i - 1)].at;
    const b = rings[Math.min(rings.length - 1, i + 1)].at;
    const t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const d = sideways[0] * t[0] + sideways[1] * t[1] + sideways[2] * t[2];
    const s = unit([sideways[0] - t[0] * d, sideways[1] - t[1] * d, sideways[2] - t[2] * d]);
    const f = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]];
    return Array.from({ length: sides }, (_, k): Point => {
      const angle = (k / sides) * Math.PI * 2;
      const x = Math.cos(angle) * ring.wide;
      const y = Math.sin(angle) * ring.deep;
      return [ring.at[0] + s[0] * x + f[0] * y, ring.at[1] + s[1] * x + f[1] * y, ring.at[2] + s[2] * x + f[2] * y];
    });
  });
}

function unit(v: Point): Point {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
