/**
 * The canoe's packets on the unreliable channel, 45 a second each way:
 * every player sends their paddle and lean, and the host sends the canoe's
 * state. Packed by hand, like the poses (src/net/pose-codec.ts). Things
 * that happen once (a gate, a capsize) go as reliable events instead.
 */

import type { BoatMotion } from '../sim/reconcile.js';
import type { PaddleState } from '../sim/paddle.js';
import { PacketType } from './pose-codec.js';

export const PADDLE_PACKET_BYTES = 35;
/** Before it said how the blade is turned, and before it said where the lower hand is: pages on those builds still send these. */
const PADDLE_PACKET_BYTES_V1 = 28;
const PADDLE_PACKET_BYTES_V2 = 34;
export const BOAT_PACKET_BYTES = 40;

export interface PaddlePacket {
  /** Which run it belongs to: packets about an earlier one are dropped. */
  gen: number;
  timeMs: number;
  lean: number;
  /** Reaching to haul the swimmer in, and holding on. */
  hauling: boolean;
}

export interface BoatPacket extends BoatMotion {
  gen: number;
  timeMs: number;
  water: number;
  clock: number;
  /** The waves' own time, so both canoes feel the same ones. */
  waves: number;
  pinned: number;
  freeing: number;
  haul: number;
  tipping: number;
}

export function createBoatPacket(): BoatPacket {
  return {
    gen: 0,
    timeMs: 0,
    x: 0,
    z: 0,
    heading: 0,
    vx: 0,
    vz: 0,
    spin: 0,
    roll: 0,
    rollRate: 0,
    water: 0,
    clock: 0,
    waves: 0,
    pinned: -1,
    freeing: 0,
    haul: 0,
    tipping: 0,
  };
}

const i16 = (v: number): number => (v > 32767 ? 32767 : v < -32767 ? -32767 : Math.round(v));
const u8 = (v: number): number => (v > 255 ? 255 : v < 0 ? 0 : Math.round(v));

export function encodePaddle(buffer: ArrayBuffer, info: PaddlePacket, p: PaddleState): number {
  const v = new DataView(buffer);
  v.setUint8(0, PacketType.Paddle);
  v.setUint8(1, info.gen & 255);
  v.setUint32(2, Math.floor(info.timeMs) >>> 0);
  v.setUint8(6, (p.held ? 1 : 0) | (info.hauling ? 2 : 0) | (p.angled ? 4 : 0));
  v.setUint8(7, u8(p.power * 255));
  v.setInt16(8, i16(p.grip.x * 1000));
  v.setInt16(10, i16(p.grip.y * 1000));
  v.setInt16(12, i16(p.grip.z * 1000));
  v.setInt16(14, i16(p.dir.x * 30000));
  v.setInt16(16, i16(p.dir.y * 30000));
  v.setInt16(18, i16(p.dir.z * 30000));
  v.setInt16(20, i16(p.vel.x * 1000));
  v.setInt16(22, i16(p.vel.y * 1000));
  v.setInt16(24, i16(p.vel.z * 1000));
  v.setInt16(26, i16(info.lean * 10000));
  v.setInt16(28, i16(p.wide.x * 30000));
  v.setInt16(30, i16(p.wide.y * 30000));
  v.setInt16(32, i16(p.wide.z * 30000));
  v.setUint8(34, u8(p.spread * 200));
  return PADDLE_PACKET_BYTES;
}

export function decodePaddle(v: DataView, info: PaddlePacket, p: PaddleState): boolean {
  if (v.byteLength < PADDLE_PACKET_BYTES_V1 || v.getUint8(0) !== PacketType.Paddle) return false;
  info.gen = v.getUint8(1);
  info.timeMs = v.getUint32(2);
  const flags = v.getUint8(6);
  p.held = (flags & 1) !== 0;
  info.hauling = (flags & 2) !== 0;
  p.power = v.getUint8(7) / 255;
  p.grip.x = v.getInt16(8) / 1000;
  p.grip.y = v.getInt16(10) / 1000;
  p.grip.z = v.getInt16(12) / 1000;
  p.dir.x = v.getInt16(14) / 30000;
  p.dir.y = v.getInt16(16) / 30000;
  p.dir.z = v.getInt16(18) / 30000;
  p.vel.x = v.getInt16(20) / 1000;
  p.vel.y = v.getInt16(22) / 1000;
  p.vel.z = v.getInt16(24) / 1000;
  info.lean = v.getInt16(26) / 10000;
  p.spread = v.byteLength >= PADDLE_PACKET_BYTES ? v.getUint8(34) / 200 : 0;
  p.angled = v.byteLength >= PADDLE_PACKET_BYTES_V2 && (flags & 4) !== 0;
  if (p.angled) {
    p.wide.x = v.getInt16(28) / 30000;
    p.wide.y = v.getInt16(30) / 30000;
    p.wide.z = v.getInt16(32) / 30000;
  }
  return true;
}

export function encodeBoat(buffer: ArrayBuffer, b: BoatPacket): number {
  const v = new DataView(buffer);
  v.setUint8(0, PacketType.Boat);
  v.setUint8(1, b.gen & 255);
  v.setUint32(2, Math.floor(b.timeMs) >>> 0);
  v.setInt32(6, Math.round(b.x * 1000));
  v.setInt32(10, Math.round(b.z * 1000));
  v.setInt32(14, Math.round(b.heading * 10000));
  v.setInt16(18, i16(b.vx * 1000));
  v.setInt16(20, i16(b.vz * 1000));
  v.setInt16(22, i16(b.spin * 10000));
  v.setInt16(24, i16(b.roll * 30000));
  v.setInt16(26, i16(b.rollRate * 3000));
  v.setUint8(28, u8(b.water));
  v.setUint8(29, u8(b.freeing * 255));
  v.setUint8(30, u8(b.haul * 255));
  v.setUint8(31, u8(b.tipping * 100));
  v.setFloat32(32, b.clock);
  v.setInt16(36, b.pinned);
  // The waves' time wraps at ten minutes, in hundredths of a second.
  v.setUint16(38, Math.round((b.waves % 600) * 100));
  return BOAT_PACKET_BYTES;
}

export function decodeBoat(v: DataView, b: BoatPacket): boolean {
  if (v.byteLength < BOAT_PACKET_BYTES || v.getUint8(0) !== PacketType.Boat) return false;
  b.gen = v.getUint8(1);
  b.timeMs = v.getUint32(2);
  b.x = v.getInt32(6) / 1000;
  b.z = v.getInt32(10) / 1000;
  b.heading = v.getInt32(14) / 10000;
  b.vx = v.getInt16(18) / 1000;
  b.vz = v.getInt16(20) / 1000;
  b.spin = v.getInt16(22) / 10000;
  b.roll = v.getInt16(24) / 30000;
  b.rollRate = v.getInt16(26) / 3000;
  b.water = v.getUint8(28);
  b.freeing = v.getUint8(29) / 255;
  b.haul = v.getUint8(30) / 255;
  b.tipping = v.getUint8(31) / 100;
  b.clock = v.getFloat32(32);
  b.pinned = v.getInt16(36);
  b.waves = v.getUint16(38) / 100;
  return true;
}
