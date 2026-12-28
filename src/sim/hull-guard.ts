/**
 * Keeps the paddle out of the canoe's sides (docs/paddling.md, "The paddle
 * and the canoe"). Engine-free, canoe space, no allocation.
 *
 * Nothing can stop a player's real hands, so this never stops the paddle
 * dead. It remembers which side of the hull the blade went down on and tips
 * the paddle about the T-grip, so the shaft rests on the gunwale and the
 * blade slides along the hull. There is a limit to how far it is tipped:
 * past that the hands plainly mean to be on the other side, and it passes
 * through. The gloves therefore stay close to the hands, and the paddle can
 * never be stuck.
 */

import { GUNWALE_HEIGHT, gunwaleHeight, HALF_LENGTH, hullHalfWidth } from './canoe.js';
import { BLADE_LENGTH, PADDLE_LENGTH, type PaddleState } from './paddle.js';

/** From the hull's edge to the middle of the shaft lying against it, m: the rail and the shaft. */
export const RAIL = 0.034;
/** The hull's thickness, m. */
const SKIN = 0.028;
/** A blade coming down this little inside the gunwale was meant for the water: it is put outside, m. */
const FORGIVEN = 0.15;
/** The most the paddle is tipped off the line of the hands, rad: from outside, and from inside, where the way back to the water should be short. */
export const TIP_MOST = 0.2;
const TIP_INSIDE = 0.1;
/** How quickly it is tipped, rad/s: as fast as a stroke, and too slow to jump. */
const TIP_RATE = 4;
const STEPS = 4;
/** Contacts nearer the T-grip than this would need a big tip for a small move, m. */
const SHORTEST = 0.3;

type Where = 'clear' | 'in' | 'left' | 'right';

export class HullGuard {
  /** Which side of the hull the blade is on, while it is lower than the gunwale. */
  where: Where = 'clear';
  /** The paddle is against the hull. */
  touching = false;
  /** Set for the frame in which it met the hull. */
  met = false;
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private dx = 0;
  private dy = 0;
  private dz = 0;

  reset(): void {
    this.where = 'clear';
    this.touching = this.met = false;
    this.cx = this.cy = this.cz = 0;
  }

  /** Tip `p`, as the hands hold it, out of the hull. */
  update(p: PaddleState, dt: number): void {
    const { grip, dir } = p;
    const tipX = grip.x + dir.x * PADDLE_LENGTH;
    const tipY = grip.y + dir.y * PADDLE_LENGTH;
    const tipZ = grip.z + dir.z * PADDLE_LENGTH;
    const half = hullHalfWidth(tipZ);
    const off = Math.abs(tipX);
    const beside = tipX < 0 ? 'left' : 'right';
    if (tipY > gunwaleHeight(tipZ) || Math.abs(tipZ) >= HALF_LENGTH) this.where = 'clear';
    else if (this.where === 'clear') this.where = off < half - FORGIVEN ? 'in' : beside;

    let most = 0;
    let need = this.solve(p);
    if (this.where !== 'clear') {
      most = this.where === 'in' ? TIP_INSIDE : TIP_MOST;
      const through = this.where === 'in' ? off > half : off < half || this.where !== beside;
      if (need > most && through) {
        // The hands have gone through: so does the paddle.
        this.where = off < half ? 'in' : beside;
        most = this.where === 'in' ? TIP_INSIDE : TIP_MOST;
        need = this.solve(p);
      }
    }
    const k = need > most ? most / need : 1;
    const tx = (this.dx - dir.x) * k;
    const ty = (this.dy - dir.y) * k;
    const tz = (this.dz - dir.z) * k;
    const ex = tx - this.cx;
    const ey = ty - this.cy;
    const ez = tz - this.cz;
    const far = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const step = TIP_RATE * dt;
    const s = far > step ? step / far : 1;
    this.cx += ex * s;
    this.cy += ey * s;
    this.cz += ez * s;
    const against = need > (this.touching ? 0.002 : 0.012);
    this.met = against && !this.touching;
    this.touching = against;
    dir.x += this.cx;
    dir.y += this.cy;
    dir.z += this.cz;
    const l = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z) || 1;
    dir.x /= l;
    dir.y /= l;
    dir.z /= l;
  }

  /** Works out the way the paddle would point clear of the hull, into dx, dy, dz. Returns how far that is from the way it points, rad (near enough). */
  private solve(p: PaddleState): number {
    this.dx = p.dir.x;
    this.dy = p.dir.y;
    this.dz = p.dir.z;
    if (this.where === 'clear') return 0;
    for (let i = 0; i < STEPS; i++) {
      if (this.where === 'in') {
        this.insideWall(p);
      } else {
        const side = this.where === 'left' ? -1 : 1;
        this.overRail(p, side);
        this.outsideWall(p, side, PADDLE_LENGTH);
        this.outsideWall(p, side, PADDLE_LENGTH - BLADE_LENGTH / 2);
      }
    }
    const x = this.dx - p.dir.x;
    const y = this.dy - p.dir.y;
    const z = this.dz - p.dir.z;
    return Math.sqrt(x * x + y * y + z * z);
  }

  /** The shaft passes above and outside the gunwale. */
  private overRail(p: PaddleState, side: number): void {
    const { grip } = p;
    const flat = this.dx * this.dx + this.dy * this.dy;
    if (flat < 0.04) return;
    let a = PADDLE_LENGTH * 0.6;
    let gx = 0;
    let gy = 0;
    // The gunwale curves: look for the place along it where the shaft crosses.
    for (let i = 0; i < 3; i++) {
      const z = grip.z + this.dz * a;
      gx = side * hullHalfWidth(z);
      gy = gunwaleHeight(z);
      a = Math.min(PADDLE_LENGTH, Math.max(0, ((gx - grip.x) * this.dx + (gy - grip.y) * this.dy) / flat));
    }
    if (a < 0.05 || Math.abs(grip.z + this.dz * a) >= HALF_LENGTH) return;
    // Square to the shaft, outwards and up.
    const l = Math.sqrt(flat);
    const down = this.dy < 0;
    const nx = down ? (-this.dy * side) / l : side;
    const ny = down ? (this.dx * side) / l : 0;
    const clear = (grip.x + this.dx * a - gx) * nx + (grip.y + this.dy * a - gy) * ny;
    if (clear < RAIL) this.push(nx, ny, (RAIL - clear) / Math.max(SHORTEST, a));
  }

  /** The blade stays outside the hull's side. */
  private outsideWall(p: PaddleState, side: number, a: number): void {
    const wall = sideAt(p.grip.y + this.dy * a, p.grip.z + this.dz * a);
    if (wall <= 0) return;
    const clear = side * (p.grip.x + this.dx * a) - wall;
    if (clear < RAIL) this.push(side, 0, (RAIL - clear) / a);
  }

  /** The part of the paddle down in the boat stays inside its sides. */
  private insideWall(p: PaddleState): void {
    for (let i = 0; i < 6; i++) {
      const a = PADDLE_LENGTH - i * 0.13;
      const wall = sideAt(p.grip.y + this.dy * a, p.grip.z + this.dz * a) - SKIN;
      if (wall <= 0) continue;
      const x = p.grip.x + this.dx * a;
      const over = Math.abs(x) - Math.max(0, wall - RAIL);
      if (over > 0) this.push(x < 0 ? 1 : -1, 0, over / a);
    }
  }

  private push(nx: number, ny: number, by: number): void {
    this.dx += nx * by;
    this.dy += ny * by;
    const l = Math.sqrt(this.dx * this.dx + this.dy * this.dy + this.dz * this.dz) || 1;
    this.dx /= l;
    this.dy /= l;
    this.dz /= l;
  }
}

/** The hull's half width at a height and a place along it, m: 0 above the gunwale, below the floor and past the ends. The model's own curve. */
export function sideAt(y: number, z: number): number {
  const top = gunwaleHeight(z);
  if (y > top || y < 0) return 0;
  const up = 1 - Math.pow((y + SKIN) / (top + SKIN), 1 / 1.35);
  return hullHalfWidth(z) * Math.pow(1 - up * up, 0.31);
}

/** Is the blade down inside the canoe rather than in the river? It can't push on the water there. */
export function bladeInBoat(p: PaddleState): boolean {
  const { grip, dir } = p;
  const mid = PADDLE_LENGTH - BLADE_LENGTH / 2;
  const z = grip.z + dir.z * mid;
  if (Math.abs(grip.x + dir.x * mid) > hullHalfWidth(z) - 0.05) return false;
  // Under the hull is still the river: what counts is where the shaft comes over the side.
  const a = dir.y < -0.05 ? Math.min(PADDLE_LENGTH, Math.max(0, (GUNWALE_HEIGHT - grip.y) / dir.y)) : 0;
  return Math.abs(grip.x + dir.x * a) < hullHalfWidth(grip.z + dir.z * a) - 0.05;
}
