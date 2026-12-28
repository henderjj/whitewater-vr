/**
 * The rivers, one data file each: the course, how wide and quick the water
 * is, and the pieces placed in it (rocks, eddies, waves, holes, fallen
 * trees). src/sim/river.ts turns each into currents, foam and things to
 * hit; src/scene-assets/river-scenery.ts draws it. Hand-built: see
 * docs/rivers.md for how to add one.
 */

import type { RiverSpec } from './river.js';

/** Step one of learning to paddle: still water, buoys to steer round. */
const mirrorLake: RiverSpec = {
  id: 'lake',
  name: 'Mirror Lake',
  grade: 'Flat water',
  blurb: 'Still water to learn on: go straight, turn, stop.',
  lake: true,
  stretches: [
    { length: 60, width: 60, speed: 0, bank: 'meadow' },
    { length: 60, width: 76, speed: 0, turn: 12, bank: 'forest' },
    { length: 60, width: 64, speed: 0, turn: -10, bank: 'forest' },
  ],
  features: [
    { kind: 'rock', s: 78, n: -15, r: 2.2, top: 0.9 },
    { kind: 'rock', s: 104, n: 17, r: 1.7, top: 0.7 },
  ],
  gates: [
    { s: 40, n: 0, width: 5 },
    { s: 62, n: 6, width: 5 },
    { s: 84, n: -4, width: 5 },
    { s: 108, n: 5, width: 5 },
  ],
  packs: [{ s: 72, n: 1 }],
  start: 20,
  finish: 132,
  medals: { gold: 85, silver: 115, bronze: 165 },
};

/** The first river: about 400 m of Class I to II. */
const willowRun: RiverSpec = {
  id: 'willow',
  name: 'Willow Run',
  grade: 'Class I to II',
  blurb: 'A gentle river: eddies, a few rocks and one wave train.',
  stretches: [
    { length: 45, width: 15, speed: 0.7, drop: 0.1, bank: 'meadow' },
    { length: 50, width: 13, speed: 1.1, turn: 35, drop: 0.3, bank: 'meadow' },
    { length: 45, width: 14, speed: 1.2, drop: 0.3, bank: 'forest' },
    { length: 60, width: 13, speed: 1.4, turn: -55, drop: 0.6, bank: 'forest' },
    { length: 45, width: 12, speed: 1.6, drop: 0.7, bank: 'forest' },
    { length: 50, width: 11, speed: 1.9, turn: 25, drop: 0.9, bank: 'canyon' },
    { length: 45, width: 13, speed: 1.5, turn: 20, drop: 0.4, bank: 'forest' },
    { length: 80, width: 17, speed: 0.8, turn: -20, drop: 0.2, bank: 'meadow' },
  ],
  features: [
    { kind: 'eddy', s: 66, side: 1, length: 14, out: 4 },
    { kind: 'rock', s: 104, n: -2.6, r: 1.1, top: 0.6 },
    { kind: 'rock', s: 122, n: 3.4, r: 1.3, top: 0.75 },
    { kind: 'eddy', s: 138, side: -1, length: 15, out: 4 },
    { kind: 'rock', s: 163, n: 2.2, r: 1.0, top: 0.5 },
    { kind: 'rock', s: 176, n: -3.4, r: 1.6, top: 0.9 },
    { kind: 'rock', s: 190, n: 1.6, r: 0.9, top: -0.12 },
    { kind: 'rock', s: 212, n: -3.6, r: 1.2, top: 0.7 },
    { kind: 'rock', s: 212, n: 3.6, r: 1.2, top: 0.6 },
    { kind: 'tongue', s: 208, n: 0, length: 13, width: 5 },
    { kind: 'eddy', s: 226, side: 1, length: 14, out: 3.6 },
    { kind: 'waves', s: 246, n: 0, length: 34, width: 7, height: 0.34 },
    { kind: 'rock', s: 270, n: 4.2, r: 1.1, top: 0.8 },
    { kind: 'eddy', s: 290, side: -1, length: 15, out: 4 },
    { kind: 'rock', s: 312, n: 2.6, r: 1.2, top: 0.6 },
    { kind: 'rock', s: 326, n: -2.4, r: 1.0, top: 0.5 },
    { kind: 'eddy', s: 372, side: 1, length: 14, out: 5 },
  ],
  gates: [
    { s: 58, n: -1.5, width: 3.6 },
    { s: 92, n: 1.5, width: 3.6 },
    { s: 133, n: 0, width: 3.4 },
    { s: 200, n: 0, width: 3.4 },
    { s: 240, n: 0, width: 3.4 },
    { s: 300, n: 1.4, width: 3.4 },
    { s: 340, n: 1.5, width: 3.4 },
  ],
  packs: [
    { s: 76, n: 2.8 },
    { s: 181, n: -3.2 },
    { s: 332, n: -2.2 },
  ],
  start: 14,
  finish: 380,
  medals: { gold: 165, silver: 205, bronze: 270 },
};

/** Moving supplies to the camp: Class III. */
const graniteCreek: RiverSpec = {
  id: 'granite',
  name: 'Granite Creek',
  grade: 'Class III',
  blurb: 'Take supplies to the camp: chutes, a ledge and a fallen tree.',
  stretches: [
    { length: 40, width: 14, speed: 0.9, drop: 0.2, bank: 'forest' },
    { length: 45, width: 12, speed: 1.6, turn: -30, drop: 0.7, bank: 'forest' },
    { length: 40, width: 9, speed: 2.1, drop: 1.0, bank: 'canyon' },
    { length: 50, width: 13, speed: 1.5, turn: 50, drop: 0.5, bank: 'forest' },
    { length: 45, width: 12, speed: 1.9, turn: -25, drop: 1.0, bank: 'forest' },
    { length: 40, width: 13, speed: 1.6, drop: 0.8, bank: 'canyon' },
    { length: 50, width: 11, speed: 2.1, turn: -45, drop: 1.2, bank: 'canyon' },
    { length: 45, width: 13, speed: 1.6, turn: 30, drop: 0.5, bank: 'forest' },
    { length: 40, width: 10, speed: 2.2, turn: 10, drop: 1.0, bank: 'forest' },
    { length: 75, width: 18, speed: 0.8, turn: 15, drop: 0.2, bank: 'meadow' },
  ],
  features: [
    { kind: 'rock', s: 52, n: 2.8, r: 1.3, top: 0.8 },
    { kind: 'rock', s: 66, n: -2.6, r: 1.5, top: 0.9 },
    { kind: 'eddy', s: 72, side: 1, length: 12, out: 3.4 },
    { kind: 'rock', s: 91, n: -3.4, r: 1.3, top: 1.1 },
    { kind: 'rock', s: 91, n: 3.4, r: 1.3, top: 0.9 },
    { kind: 'tongue', s: 87, n: 0, length: 16, width: 4.4 },
    { kind: 'waves', s: 101, n: 0, length: 26, width: 6, height: 0.4 },
    { kind: 'eddy', s: 130, side: -1, length: 15, out: 4 },
    { kind: 'rock', s: 152, n: 1.2, r: 1.7, top: 1.0 },
    { kind: 'rock', s: 168, n: -3.2, r: 1.1, top: 0.4 },
    { kind: 'strainer', s: 188, side: 1, reach: 5.2 },
    { kind: 'rock', s: 201, n: 3.2, r: 1.4, top: 0.8 },
    { kind: 'eddy', s: 198, side: -1, length: 11, out: 2.8 },
    { kind: 'hole', s: 234, n: 1.8, width: 7.4, strength: 1 },
    { kind: 'tongue', s: 229, n: -3.6, length: 12, width: 3.4 },
    { kind: 'eddy', s: 244, side: 1, length: 14, out: 4.2 },
    { kind: 'rock', s: 270, n: -2.4, r: 1.4, top: 0.9 },
    { kind: 'rock', s: 283, n: 2.4, r: 1.5, top: 1.0 },
    { kind: 'rock', s: 296, n: -1.8, r: 1.1, top: -0.1 },
    { kind: 'eddy', s: 312, side: -1, length: 14, out: 4 },
    { kind: 'rock', s: 334, n: 0.4, r: 1.6, top: 0.9 },
    { kind: 'strainer', s: 352, side: -1, reach: 4 },
    { kind: 'waves', s: 360, n: 0.6, length: 32, width: 6, height: 0.42 },
    { kind: 'eddy', s: 424, side: 1, length: 16, out: 5.5 },
  ],
  gates: [
    { s: 60, n: 0.6, width: 3.4 },
    { s: 86, n: 0, width: 3.2 },
    { s: 142, n: -0.5, width: 3.2 },
    { s: 180, n: -2, width: 3.2 },
    { s: 230, n: -3.6, width: 3 },
    { s: 262, n: 1, width: 3.2 },
    { s: 292, n: 1.2, width: 3.2 },
    { s: 345, n: 2, width: 3.2 },
  ],
  packs: [
    { s: 78, n: 3.6 },
    { s: 136, n: -4 },
    { s: 157, n: 1.2 },
    { s: 250, n: 4.2 },
    { s: 318, n: -4 },
  ],
  start: 14,
  finish: 432,
  medals: { gold: 175, silver: 220, bronze: 300 },
};

/** Big water between canyon walls: Class IV to V. */
const thunderGorge: RiverSpec = {
  id: 'thunder',
  name: 'Thunder Gorge',
  grade: 'Class IV to V',
  blurb: 'Fast water, big holes and few eddies. Scout before you go.',
  stretches: [
    { length: 40, width: 15, speed: 1.1, drop: 0.3, bank: 'forest' },
    { length: 45, width: 13, speed: 2.1, turn: 30, drop: 1.3, bank: 'canyon' },
    { length: 50, width: 12, speed: 2.5, turn: -20, drop: 1.8, bank: 'canyon' },
    { length: 40, width: 15, speed: 1.9, turn: -45, drop: 0.8, bank: 'canyon' },
    { length: 55, width: 12, speed: 2.7, drop: 2.2, bank: 'canyon' },
    { length: 45, width: 14, speed: 2.1, turn: 60, drop: 1.0, bank: 'canyon' },
    { length: 55, width: 11, speed: 2.8, turn: -15, drop: 2.2, bank: 'canyon' },
    { length: 45, width: 15, speed: 1.9, turn: -40, drop: 0.8, bank: 'canyon' },
    { length: 50, width: 12, speed: 2.7, turn: 20, drop: 2.0, bank: 'canyon' },
    { length: 80, width: 20, speed: 0.9, turn: 10, drop: 0.3, bank: 'forest' },
  ],
  features: [
    { kind: 'rock', s: 54, n: -2.8, r: 1.6, top: 1.1 },
    { kind: 'eddy', s: 64, side: 1, length: 13, out: 4 },
    { kind: 'hole', s: 88, n: 2.6, width: 6, strength: 1.1 },
    { kind: 'waves', s: 92, n: -1.5, length: 34, width: 7, height: 0.5 },
    { kind: 'rock', s: 118, n: 3, r: 1.5, top: 1.1 },
    { kind: 'eddy', s: 138, side: -1, length: 15, out: 4.6 },
    { kind: 'rock', s: 158, n: 0.2, r: 1.8, top: 1.3 },
    { kind: 'hole', s: 186, n: -2.2, width: 7, strength: 1.25 },
    { kind: 'tongue', s: 181, n: 3.2, length: 13, width: 3.6 },
    { kind: 'waves', s: 192, n: 1.2, length: 36, width: 7, height: 0.55 },
    { kind: 'eddy', s: 236, side: 1, length: 15, out: 4.4 },
    { kind: 'rock', s: 256, n: -2.2, r: 1.7, top: 1.2 },
    { kind: 'strainer', s: 270, side: 1, reach: 4 },
    { kind: 'rock', s: 283, n: 2.8, r: 1.3, top: 1.0 },
    { kind: 'rock', s: 283, n: -4.2, r: 1.2, top: 1.2 },
    { kind: 'tongue', s: 279, n: -0.7, length: 14, width: 4 },
    { kind: 'hole', s: 309, n: 2, width: 6.4, strength: 1.3 },
    { kind: 'waves', s: 312, n: -1.6, length: 30, width: 6, height: 0.5 },
    { kind: 'eddy', s: 346, side: -1, length: 15, out: 4.6 },
    { kind: 'rock', s: 370, n: 0.2, r: 1.7, top: 1.2 },
    { kind: 'hole', s: 396, n: -2.4, width: 6.4, strength: 1.2 },
    { kind: 'rock', s: 412, n: 3.6, r: 1.3, top: 1.0 },
    { kind: 'waves', s: 400, n: 0.8, length: 30, width: 6, height: 0.5 },
    { kind: 'eddy', s: 474, side: 1, length: 16, out: 6 },
  ],
  gates: [
    { s: 60, n: 1.4, width: 3.4 },
    { s: 84, n: -2.4, width: 3.2 },
    { s: 126, n: -1.2, width: 3.2 },
    { s: 182, n: 3.2, width: 3 },
    { s: 226, n: 0, width: 3.2 },
    { s: 264, n: 0.4, width: 3.2 },
    { s: 304, n: -2.6, width: 3.2 },
    { s: 390, n: 2.8, width: 3.2 },
  ],
  packs: [
    { s: 70, n: 4.4 },
    { s: 144, n: -5 },
    { s: 242, n: 4.8 },
    { s: 352, n: -5 },
  ],
  start: 14,
  finish: 482,
  medals: { gold: 170, silver: 215, bronze: 300 },
};

export const RIVERS: readonly RiverSpec[] = [mirrorLake, willowRun, graniteCreek, thunderGorge];

export function riverById(id: string): RiverSpec {
  return RIVERS.find((r) => r.id === id) ?? willowRun;
}
