/**
 * A river: one data file (src/sim/rivers.ts) turned into something that can
 * be asked, at any point, how fast the water goes, how high it stands and
 * how much foam is on it. The same answers push the canoe and draw the
 * water, so what players read is what moves them. Engine-free.
 *
 * World space here is the river's own: x and z in metres on the flat, y up.
 * A point is also known by its station `s` (metres downstream along the
 * centre line) and `n` (metres to the right of it, facing downstream).
 */

export type WaterLevel = 'low' | 'medium' | 'high';
export const WATER_LEVELS: readonly WaterLevel[] = ['low', 'medium', 'high'];

/** What a water level does to a river: how far the surface moves (m), its speed, and how strong holes and waves are. */
export const LEVELS: Readonly<Record<WaterLevel, { rise: number; speed: number; power: number }>> = {
  low: { rise: -0.22, speed: 0.8, power: 0.75 },
  medium: { rise: 0, speed: 1, power: 1 },
  high: { rise: 0.35, speed: 1.25, power: 1.35 },
};

export type BankKind = 'meadow' | 'forest' | 'canyon';

/** One stretch of river, laid end to end with the next. */
export interface Stretch {
  length: number;
  /** Degrees turned over the stretch, positive to the right. */
  turn?: number;
  width: number;
  /** Current in the middle, m/s, at medium water. */
  speed: number;
  /** How far the surface falls over the stretch, m. */
  drop?: number;
  bank?: BankKind;
}

export type Feature =
  /** A boulder: `top` is its height above the medium-water surface (negative: under it). */
  | { kind: 'rock'; s: number; n: number; r: number; top: number }
  /** A calm pocket against the bank, water drifting back upstream. `out` is how far it reaches from the bank. */
  | { kind: 'eddy'; s: number; side: -1 | 1; length: number; out: number }
  /** A line of standing waves. */
  | { kind: 'waves'; s: number; n: number; length: number; width: number; height: number }
  /** Water pouring over a ledge and curling back on itself: it holds and spins a slow boat. */
  | { kind: 'hole'; s: number; n: number; width: number; strength: number }
  /** A tree fallen from the bank: water goes through it, canoes don't. */
  | { kind: 'strainer'; s: number; side: -1 | 1; reach: number }
  /** The smooth V of dark water between obstacles that marks the way through. */
  | { kind: 'tongue'; s: number; n: number; length: number; width: number };

export interface GateSpec {
  s: number;
  n: number;
  width: number;
}
export interface PackSpec {
  s: number;
  n: number;
}

export interface RiverSpec {
  id: string;
  name: string;
  /** Its whitewater grade, in the words river runners use. */
  grade: string;
  blurb: string;
  stretches: readonly Stretch[];
  features: readonly Feature[];
  gates: readonly GateSpec[];
  packs: readonly PackSpec[];
  /** Where the run starts and where the take-out is, m downstream. */
  start: number;
  finish: number;
  /** Medal times at medium water, s, penalties included. */
  medals: { gold: number; silver: number; bronze: number };
  /** Still water: a lake. */
  lake?: boolean;
}

export interface Located {
  s: number;
  n: number;
  /** Index of the nearest centre-line sample, a good `hint` for the next look nearby. */
  i: number;
}

export interface Water {
  /** Current, m/s, world space. */
  vx: number;
  vz: number;
  /** Surface height, m, world space (waves included). */
  y: number;
  /** 0 smooth to 1 white. */
  foam: number;
  /** 0 calm to 1: how rough it is, for sound and sway. */
  rough: number;
  /** In a hole's grip, 0 to 1. */
  hole: number;
  /** Calm enough to rest in: inside an eddy, 0 to 1. */
  eddy: number;
}

export function createWater(): Water {
  return { vx: 0, vz: 0, y: 0, foam: 0, rough: 0, hole: 0, eddy: 0 };
}

/** Something solid in the river: a rock, or one ball of a fallen tree. */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
  strainer: boolean;
  /** A rock's own radius: `r` is less for one that only just catches the hull. */
  rock: number;
  /** How far it stands above the water (negative: under it), and how tall it is from its widest part up, m. */
  top: number;
  tall: number;
}

/** A rock's height from its widest part up, m. */
export function rockHeight(r: number): number {
  return Math.max(0.9, r * 0.85);
}
/** How much wider than its collision circle's `r` a rock is drawn. */
export const ROCK_WIDE = 1.06;

/** How far from its middle an obstacle's side is, `h` above the water, m; 0 over its top. */
export function obstacleReach(o: Obstacle, h: number): number {
  if (h >= o.top) return 0;
  if (o.strainer) return o.r;
  const up = (h - o.top) / o.tall + 1;
  return o.rock * ROCK_WIDE * (up > 0 ? Math.sqrt(1 - up * up) : 1);
}

/** The slope of the bed beside the bank, and of the beach above it, and how wide the beach is, m. */
const BED_SLOPE = 0.55;
const BEACH_SLOPE = 0.24;
const BEACH_WIDE = 2.2;

/** The ground's height above the medium-water surface close to the water, `d` m up the bank from its edge. */
export function shoreHeight(d: number): number {
  return d <= 0 ? d * BED_SLOPE : BEACH_SLOPE * Math.min(d, BEACH_WIDE);
}

/** An eddy players can rest in; reaching one saves the run there. */
export interface Checkpoint {
  s: number;
  n: number;
  x: number;
  z: number;
  /** Heading that faces downstream there, rad. */
  heading: number;
  radius: number;
}

const smooth = (a: number, b: number, v: number): number => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** How far under the surface a rock can be and still catch the hull, m. */
const HULL_DRAFT = 0.12;
/** The current picks up over the first metres, and dies away over this far past the take-out, m. */
const RISE_LENGTH = 10;
const CALM_LENGTH = 20;
/** How far beyond a feature's own reach it is still looked at, m. */
const FEATURE_MARGIN = 2;

export class River {
  readonly length: number;
  /** Centre line, one sample a metre. */
  readonly x: Float32Array;
  readonly z: Float32Array;
  /** Unit vector downstream. */
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly half: Float32Array;
  readonly speed: Float32Array;
  /** The surface's height without waves, m, water level included. */
  readonly elev: Float32Array;
  readonly bend: Float32Array;
  readonly bank: BankKind[] = [];
  readonly obstacles: Obstacle[] = [];
  readonly checkpoints: Checkpoint[] = [];
  readonly level: WaterLevel;
  readonly rise: number;
  private readonly power: number;
  /** Which features matter at each metre of river. */
  private readonly near: Feature[][] = [];
  /** Where the last `sample` landed. */
  readonly loc: Located = { s: 0, n: 0, i: 0 };

  /** `pace` slows all the water (comfort mode). */
  constructor(
    readonly spec: RiverSpec,
    level: WaterLevel = 'medium',
    readonly pace = 1,
  ) {
    this.level = level;
    const L = LEVELS[level];
    this.rise = spec.lake ? 0 : L.rise;
    this.power = L.power;
    const total = Math.round(spec.stretches.reduce((sum, p) => sum + p.length, 0));
    this.length = total;
    const count = total + 1;
    const turn = new Float32Array(count);
    const width = new Float32Array(count);
    const speed = new Float32Array(count);
    const fall = new Float32Array(count);
    let at = 0;
    for (const p of spec.stretches) {
      for (let i = Math.round(at); i < Math.min(count, Math.round(at + p.length)); i++) {
        turn[i] = (((p.turn ?? 0) / p.length) * Math.PI) / 180;
        width[i] = p.width;
        speed[i] = p.speed;
        fall[i] = (p.drop ?? 0) / p.length;
        this.bank[i] = p.bank ?? 'forest';
      }
      at += p.length;
    }
    const last = count - 1;
    turn[last] = turn[last - 1];
    width[last] = width[last - 1];
    speed[last] = speed[last - 1];
    this.bank[last] = this.bank[last - 1];
    this.bend = soften(turn, 7);
    this.half = soften(width, 6).map((w) => (w / 2) * (spec.lake ? 1 : 1 + L.rise * 0.12));
    this.speed = soften(speed, 5).map((v) => v * (spec.lake ? 1 : L.speed) * pace);
    const drops = soften(fall, 3);
    // Both ends are still pools, closed by a round shore (`outBy`).
    for (let i = 0; i < count; i++) {
      const calm = 1 - smooth(spec.finish, Math.min(total, spec.finish + CALM_LENGTH), i);
      this.speed[i] *= smooth(0, RISE_LENGTH, i) * calm;
      drops[i] *= calm;
    }
    this.x = new Float32Array(count);
    this.z = new Float32Array(count);
    this.tx = new Float32Array(count);
    this.tz = new Float32Array(count);
    this.elev = new Float32Array(count);
    let heading = 0;
    let y = this.rise;
    for (let i = 0; i < count; i++) {
      this.tx[i] = Math.sin(heading);
      this.tz[i] = -Math.cos(heading);
      if (i > 0) {
        this.x[i] = this.x[i - 1] + this.tx[i - 1];
        this.z[i] = this.z[i - 1] + this.tz[i - 1];
      }
      this.elev[i] = y;
      y -= drops[i];
      heading += this.bend[i];
    }
    for (let i = 0; i < count; i++) this.near.push([]);
    for (const f of spec.features) this.place(f);
    this.obstacles.sort((a, b) => a.x - b.x);
  }

  private place(f: Feature): void {
    let from = f.s;
    let to = f.s;
    const p = { x: 0, z: 0 };
    if (f.kind === 'rock') {
      const over = f.top - this.rise;
      from = f.s - 4 * f.r;
      to = f.s + wakeLength(f.r) + 12;
      if (over > -HULL_DRAFT) {
        this.toWorld(f.s, f.n, p);
        this.obstacles.push({
          x: p.x,
          z: p.z,
          r: f.r * (over > 0.25 ? 1 : 0.8),
          strainer: false,
          rock: f.r,
          top: over,
          tall: rockHeight(f.r),
        });
      }
      // Behind a big rock there is room to rest.
      if (over > 0.1 && f.r >= 1.5) this.addCheckpoint(f.s + f.r + 2.6, f.n, f.r + 1.3);
    } else if (f.kind === 'eddy') {
      to = f.s + f.length;
      this.addCheckpoint(f.s + f.length * 0.5, f.side * (this.halfAt(f.s + f.length * 0.5) - f.out * 0.5), Math.max(2.6, f.out * 0.65));
    } else if (f.kind === 'waves' || f.kind === 'tongue') {
      to = f.s + f.length;
    } else if (f.kind === 'hole') {
      from = f.s - 3;
      to = f.s + 6;
    } else {
      const steps = Math.ceil(f.reach / 0.6);
      for (let k = 0; k < steps; k++) {
        const out = f.reach * ((k + 0.5) / steps);
        // A fallen tree leans a little downstream.
        this.toWorld(f.s + out * 0.25, f.side * (this.halfAt(f.s) - out), p);
        this.obstacles.push({ x: p.x, z: p.z, r: 0.38, strainer: true, rock: 0.38, top: 1.1, tall: 1 });
      }
      from = f.s - 3;
      to = f.s + 5;
    }
    const a = Math.max(0, Math.floor(from - FEATURE_MARGIN));
    const b = Math.min(this.length, Math.ceil(to + FEATURE_MARGIN));
    for (let i = a; i <= b; i++) this.near[i].push(f);
  }

  private addCheckpoint(s: number, n: number, radius: number): void {
    const p = { x: 0, z: 0 };
    this.toWorld(s, n, p);
    const i = this.index(s);
    this.checkpoints.push({ s, n, x: p.x, z: p.z, heading: Math.atan2(this.tx[i], -this.tz[i]), radius });
    this.checkpoints.sort((c, d) => c.s - d.s);
  }

  private index(s: number): number {
    return Math.min(this.length, Math.max(0, Math.round(s)));
  }

  halfAt(s: number): number {
    return this.half[this.index(s)];
  }

  headingAt(s: number): number {
    const i = this.index(s);
    return Math.atan2(this.tx[i], -this.tz[i]);
  }

  /** How far past either end a station is, m: negative upstream of the start, 0 along the river. */
  private beyond(s: number): number {
    return s < 0 ? s : s > this.length ? s - this.length : 0;
  }

  /**
   * How far out a point is, to hold against `half`: from the centre line
   * along the river, and from the line's end past either end, where the
   * shore goes round in a half circle.
   */
  outBy(at: Located): number {
    const b = this.beyond(at.s);
    return b === 0 ? Math.abs(at.n) : Math.sqrt(at.n * at.n + b * b);
  }

  /** Which way the nearest shore is from a point, a unit vector in world space. */
  shoreward(at: Located, out: { x: number; z: number }): void {
    const b = this.beyond(at.s);
    const d = Math.sqrt(at.n * at.n + b * b) || 1;
    const across = at.n / d;
    const along = b / d;
    out.x = this.tx[at.i] * along - this.tz[at.i] * across;
    out.z = this.tz[at.i] * along + this.tx[at.i] * across;
  }

  /**
   * How far past the bank a point is, `h` above the water. The bed shelves,
   * so something held deep meets it before the water's edge. Negative clear
   * of it.
   */
  pastBank(at: Located, h: number): number {
    const g = h + this.rise;
    if (g > BEACH_SLOPE * BEACH_WIDE) return -1;
    return this.outBy(at) - this.half[at.i] - g / (g <= 0 ? BED_SLOPE : BEACH_SLOPE) + this.bankShift;
  }

  /** The banks stay where they are when the water rises: how far its edge has moved up them, m. */
  get bankShift(): number {
    return this.rise / BED_SLOPE / 2;
  }

  bankAt(s: number): BankKind {
    return this.bank[this.index(s)];
  }

  /** The world point at station `s`, `n` to the right. */
  toWorld(s: number, n: number, out: { x: number; z: number }): void {
    const i = this.index(s);
    const along = s - i;
    // Right of downstream (tx, tz) is (-tz, tx).
    out.x = this.x[i] + this.tx[i] * along - this.tz[i] * n;
    out.z = this.z[i] + this.tz[i] * along + this.tx[i] * n;
  }

  /** The nearest station to a world point. `hint` is a sample index known to be close, or -1 to look everywhere. */
  locate(x: number, z: number, hint: number, out: Located): Located {
    const from = hint < 0 ? 0 : Math.max(0, hint - 14);
    const to = hint < 0 ? this.length : Math.min(this.length, hint + 14);
    let best = Infinity;
    let i = from;
    for (let k = from; k <= to; k++) {
      const dx = x - this.x[k];
      const dz = z - this.z[k];
      const d = dx * dx + dz * dz;
      if (d < best) {
        best = d;
        i = k;
      }
    }
    const dx = x - this.x[i];
    const dz = z - this.z[i];
    out.s = i + dx * this.tx[i] + dz * this.tz[i];
    out.n = -dx * this.tz[i] + dz * this.tx[i];
    out.i = i;
    return out;
  }

  /** The water at a world point. */
  sample(x: number, z: number, hint: number, out: Water): number {
    this.locate(x, z, hint, this.loc);
    this.sampleAt(this.loc.s, this.loc.n, out);
    return this.loc.i;
  }

  /** The water at station `s`, `n` to the right. Allocates nothing. */
  sampleAt(s: number, n: number, out: Water): void {
    const i = this.index(s);
    const half = this.half[i];
    const U = this.speed[i];
    const across = Math.min(1, Math.abs(n) / half);
    // Fast in the middle, slow at the banks, and faster on the outside of a bend.
    let u = U * (1 - 0.7 * across * across * across) * (1 - (this.bend[i] * 6 * n) / half);
    let v = 0;
    let wave = 0;
    let foam = 0;
    let rough = Math.min(0.35, U * 0.08);
    let hole = 0;
    let eddy = 0;
    const list = this.near[i];
    for (let k = 0; k < list.length; k++) {
      const f = list[k];
      const a = s - f.s;
      if (f.kind === 'rock') {
        const over = f.top - this.rise;
        const b = n - f.n;
        const side = b < 0 ? -b : b;
        const r = f.r;
        const dir = b < 0 ? -1 : 1;
        if (over > 0.05) {
          const len = wakeLength(r);
          // Water piles up in front and parts to either side.
          const front = smooth(-3.2 * r, -r * 0.9, a) * (1 - smooth(0, r, a)) * (1 - smooth(r * 0.8, r * 1.9, side));
          u *= 1 - 0.7 * front;
          v += dir * U * 0.45 * front;
          foam += front * smooth(-1.7 * r, -r, a) * 0.8 * Math.min(1, U / 1.5);
          wave += 0.09 * U * front;
          if (a > 0 && a < len + 3) {
            const w = r * 1.12 * (1 - 0.45 * (a / len) * (a / len));
            const fade = 1 - smooth(len * 0.75, len, a);
            const inside = (1 - smooth(w * 0.72, w * 1.08, side)) * smooth(0, r * 0.5, a) * fade;
            u += (-0.32 * U - u) * inside;
            v -= dir * 0.12 * U * inside * (1 - smooth(0, len, a));
            eddy = Math.max(eddy, inside);
            const line = (1 - smooth(0, 0.42, Math.abs(side - w))) * smooth(0, r * 0.4, a) * (1 - smooth(len * 0.6, len + 3, a));
            foam += line * 0.75 * Math.min(1, U / 1.3);
            rough += line * 0.25;
          }
        } else if (over > -0.9) {
          // Just under the surface: a V of foam pointing upstream at the rock.
          const near = 1 - smooth(0.25, 0.9, -over);
          if (a > -r && a < 10) {
            const arm = r * 0.5 + 0.34 * Math.max(0, a);
            const line = (1 - smooth(0.1, 0.55, Math.abs(side - arm))) * (1 - smooth(4, 10, a)) * near;
            foam += line * 0.8 * Math.min(1, U / 1.2);
            const boil = (1 - smooth(r * 0.5, r * 1.3, side)) * (1 - smooth(r, r + 2.2, Math.abs(a - r))) * near;
            foam += boil * 0.45;
            wave += boil * 0.1 * U;
            u *= 1 - 0.35 * boil;
            rough += boil * 0.25;
          }
        }
      } else if (f.kind === 'eddy') {
        if (a > 0 && a < f.length) {
          const inward = half - f.side * n;
          const ends = smooth(0, 1.6, a) * (1 - smooth(f.length - 2.5, f.length, a));
          const inside = (1 - smooth(f.out * 0.8, f.out * 1.08, inward)) * ends;
          u += (-0.26 * U - u) * inside;
          v *= 1 - inside;
          eddy = Math.max(eddy, inside);
          const line = (1 - smooth(0, 0.5, Math.abs(inward - f.out * 0.95))) * ends;
          foam += line * 0.7 * Math.min(1, U / 1.3);
          rough += line * 0.2;
        }
      } else if (f.kind === 'waves') {
        const b = Math.abs(n - f.n);
        if (a > 0 && a < f.length) {
          const long = 3.4 + f.height * 4;
          const env =
            smooth(0, long * 0.7, a) * (1 - smooth(f.length * 0.55, f.length, a)) * (1 - smooth(f.width * 0.3, f.width * 0.62, b));
          const h = f.height * this.power * env;
          const c = Math.cos((a / long) * 2 * Math.PI);
          wave += h * 0.5 * c;
          foam += env * smooth(0.55, 1, c) * Math.min(1, f.height * this.power * 1.9);
          rough += env * Math.min(0.7, f.height * this.power);
        }
      } else if (f.kind === 'hole') {
        const b = Math.abs(n - f.n);
        const strength = f.strength * this.power;
        const wide = 1 - smooth(f.width * 0.42, f.width * 0.56, b);
        if (wide > 0 && a > -3) {
          // A smooth, fast pour-over, then the pile curling back upstream.
          const lip = smooth(-3, -0.3, a) * (1 - smooth(-0.3, 0.4, a)) * wide;
          u += U * 0.35 * lip;
          wave += 0.1 * strength * lip;
          const pit = smooth(-0.2, 0.7, a) * (1 - smooth(0.7, 1.7, a)) * wide;
          wave -= 0.22 * strength * pit;
          const back = smooth(0.3, 1.1, a) * (1 - smooth(2.1, 3.3, a)) * wide;
          u += (-0.45 * strength * U - u) * back * Math.min(1, 0.55 + strength * 0.3);
          hole = Math.max(hole, back * Math.min(1, strength));
          wave += 0.3 * strength * smooth(1, 2, a) * (1 - smooth(2.2, 4.2, a)) * wide;
          foam += (smooth(0.2, 0.8, a) * (1 - smooth(3.4, 6, a)) + 0.35 * lip) * wide;
          rough += back * 0.8;
        }
      } else if (f.kind === 'strainer') {
        const out2 = half - f.side * n;
        if (out2 < f.reach + 0.6 && Math.abs(a - Math.max(0, out2) * 0.25) < 1) {
          foam += 0.5;
          rough += 0.2;
        }
      } else if (a > 0 && a < f.length) {
        // The V narrows downstream; inside it the water is smooth and quick.
        const w = f.width * 0.5 * (1 - 0.8 * (a / f.length));
        const b = Math.abs(n - f.n);
        const ends = smooth(0, 1.5, a) * (1 - smooth(f.length * 0.8, f.length, a));
        const inside = (1 - smooth(w * 0.75, w, b)) * ends;
        u += U * 0.22 * inside;
        foam *= 1 - 0.9 * inside;
        foam += (1 - smooth(0, 0.4, Math.abs(b - w))) * ends * 0.55;
        v -= (n - f.n) * 0.12 * U * ends * (b < w * 1.6 ? 1 : 0);
      }
    }
    // Along the banks, a thin lace of foam.
    foam += smooth(0.93, 1, across) * Math.min(0.4, U * 0.25);
    const tx = this.tx[i];
    const tz = this.tz[i];
    out.vx = tx * u - tz * v;
    out.vz = tz * u + tx * v;
    const j = Math.min(this.length, Math.max(0, Math.floor(s)));
    const j1 = Math.min(this.length, j + 1);
    const t = Math.min(1, Math.max(0, s - j));
    out.y = this.elev[j] + (this.elev[j1] - this.elev[j]) * t + wave;
    out.foam = foam > 1 ? 1 : foam;
    out.rough = rough > 1 ? 1 : rough;
    out.hole = hole;
    out.eddy = eddy;
  }
}

/** How far the calm water runs behind a rock of radius `r`, m. */
export function wakeLength(r: number): number {
  return 3 + r * 3.6;
}

/** Average each value with its neighbours `reach` either side, so stretches run into each other. */
function soften(values: Float32Array, reach: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const j = Math.min(values.length - 1, Math.max(0, i + k));
      const w = reach + 1 - Math.abs(k);
      sum += values[j] * w;
      weight += w;
    }
    out[i] = sum / weight;
  }
  return out;
}
