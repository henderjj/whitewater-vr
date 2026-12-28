import { describe, expect, it } from 'vitest';
import {
  BOAT_PACKET_BYTES,
  createBoatPacket,
  decodeBoat,
  decodePaddle,
  encodeBoat,
  encodePaddle,
  PADDLE_PACKET_BYTES,
  type PaddlePacket,
} from '../src/net/boat-codec.js';
import { CanoeSim } from '../src/sim/canoe-sim.js';
import { createPaddle } from '../src/sim/paddle.js';
import { EASE_SECONDS, Reconciler } from '../src/sim/reconcile.js';
import { River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';

describe('the canoe packets', () => {
  it('carry the paddle to the millimetre', () => {
    const buffer = new ArrayBuffer(PADDLE_PACKET_BYTES);
    const p = createPaddle('bow');
    Object.assign(p.grip, { x: -0.31, y: 1.022, z: -1.8 });
    Object.assign(p.dir, { x: 0.6, y: -0.8, z: 0 });
    Object.assign(p.vel, { x: 0.1, y: -2.2, z: 4.9 });
    Object.assign(p.wide, { x: 0, y: 0, z: -1 });
    p.held = true;
    p.power = 1;
    p.angled = true;
    p.spread = 0.715;
    expect(encodePaddle(buffer, { gen: 257, timeMs: 1234.9, lean: -0.21, hauling: true }, p)).toBe(PADDLE_PACKET_BYTES);
    const out = createPaddle('bow');
    const info: PaddlePacket = { gen: 0, timeMs: 0, lean: 0, hauling: false };
    expect(decodePaddle(new DataView(buffer), info, out)).toBe(true);
    expect(info).toEqual({ gen: 1, timeMs: 1234, lean: -0.21, hauling: true });
    for (const k of ['grip', 'dir', 'vel', 'wide'] as const) {
      for (const a of ['x', 'y', 'z'] as const) expect(out[k][a]).toBeCloseTo(p[k][a], 3);
    }
    expect(out.held).toBe(true);
    expect(out.angled).toBe(true);
    expect(out.spread).toBeCloseTo(0.715, 3);
    // Pages on older builds don't say where the lower hand is, nor, before that, the blade's angle, which then can't count.
    expect(decodePaddle(new DataView(buffer, 0, 34), info, out)).toBe(true);
    expect(out.angled).toBe(true);
    expect(out.spread).toBe(0);
    expect(decodePaddle(new DataView(buffer, 0, 28), info, out)).toBe(true);
    expect(out.angled).toBe(false);
    expect(out.grip.x).toBeCloseTo(p.grip.x, 3);
  });

  it('carry the canoe, and refuse other packets', () => {
    const buffer = new ArrayBuffer(BOAT_PACKET_BYTES);
    const b = { ...createBoatPacket(), gen: 9, timeMs: 88, x: -123.456, z: 987.654, heading: -7.1234, vx: 3.2, vz: -4.1, spin: 0.6 };
    Object.assign(b, {
      roll: -0.2,
      rollRate: 1.1,
      water: 88,
      clock: 201.5,
      waves: 599.99,
      pinned: 3,
      freeing: 0.5,
      haul: 0.25,
      tipping: 0.4,
    });
    expect(encodeBoat(buffer, b)).toBe(BOAT_PACKET_BYTES);
    const out = createBoatPacket();
    expect(decodeBoat(new DataView(buffer), out)).toBe(true);
    for (const k of Object.keys(b) as (keyof typeof b)[]) expect(Math.abs(out[k] - b[k]), k).toBeLessThan(0.006);
    const info: PaddlePacket = { gen: 0, timeMs: 0, lean: 0, hauling: false };
    expect(decodePaddle(new DataView(buffer), info, createPaddle('bow'))).toBe(false);
  });
});

describe("keeping the guest's canoe on the host's", () => {
  const DT = 1 / 72;
  const make = (): CanoeSim => {
    const sim = new CanoeSim(new River(riverById('willow')));
    const at = { x: 0, z: 0 };
    sim.river.toWorld(30, 0, at);
    sim.reset(at.x, at.z, sim.river.headingAt(30));
    return sim;
  };

  it('a guest who started a little off closes on the host through 75 ms of delay, without a visible jump', () => {
    const host = make();
    const guest = make();
    guest.x += 0.6;
    guest.heading += 0.08;
    const rec = new Reconciler();
    const wire: { at: number; true: number; m: ReturnType<typeof createBoatPacket> }[] = [];
    let biggest = 0;
    for (let i = 0; i < 72 * 6; i++) {
      const now = i * DT * 1000;
      host.advance(DT, true);
      const { x, z, heading, vx, vz, spin, roll, rollRate } = host;
      if (i % 2 === 0) wire.push({ at: now + 75, true: now, m: { ...createBoatPacket(), x, z, heading, vx, vz, spin, roll, rollRate } });
      const bx = guest.x;
      const bz = guest.z;
      guest.advance(DT, false);
      rec.record(now, guest);
      while (wire.length && wire[0].at <= now) {
        const p = wire.shift()!;
        rec.correct(p.true, p.m, guest);
      }
      rec.ease(DT, guest);
      biggest = Math.max(biggest, Math.sqrt((guest.x - bx) ** 2 + (guest.z - bz) ** 2));
    }
    expect(Math.sqrt((guest.x - host.x) ** 2 + (guest.z - host.z) ** 2)).toBeLessThan(0.03);
    expect(Math.abs(guest.heading - host.heading)).toBeLessThan(0.01);
    // The river's own speed plus the ease: never the 0.6 m at once.
    expect(biggest).toBeLessThan(0.2);
    expect(EASE_SECONDS).toBeLessThan(0.5);
  });

  it('jumps when the canoes are far apart (another run, a capsize)', () => {
    const host = make();
    const guest = make();
    guest.x += 50;
    const rec = new Reconciler();
    rec.record(0, guest);
    expect(rec.correct(0, host, guest)).toBe(true);
    expect(guest.x).toBe(host.x);
  });
});
