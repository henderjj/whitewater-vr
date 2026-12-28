import { describe, expect, it } from 'vitest';
import { FOREARM, HAND_REACH, restingShoulder, UPPER_ARM } from '../src/sim/body.js';
import { SEAT_EYE, SEATS } from '../src/sim/canoe.js';
import { PADDLE_LENGTH, type Side, type Vec3 } from '../src/sim/paddle.js';
import { type ScriptKind, StrokeArm } from '../src/sim/stroke-script.js';

/**
 * Scripted hands have to be where a paddler's arms can put them: a hand out
 * of reach is drawn with a stretched arm.
 */

const DT = 1 / 72;
const STROKES: ScriptKind[] = ['forward', 'back', 'draw', 'pry'];
const KINDS: ScriptKind[] = [...STROKES, 'hold', 'rudder', 'rest'];
/** An arm, and from the glove's cuff to the middle of the fist. */
const ARM = UPPER_ARM + FOREARM + 0.09;

const apart = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** How far each hand is from its own shoulder, and how far the top one is behind its. */
function reaches(arm: StrokeArm): { top: number; low: number; behind: number } {
  const m = arm.topHand === 'left' ? -1 : 1;
  const shoulder = restingShoulder(arm.seat, 0, m, { x: 0, y: 0, z: 0 });
  const top = apart(arm.top, shoulder);
  const behind = arm.top.z - shoulder.z;
  restingShoulder(arm.seat, 0, -m, shoulder);
  return { top, low: apart(arm.low, shoulder), behind };
}

describe("scripted hands stay within an arm's reach", () => {
  for (const seat of SEATS) {
    it(`through every stroke on either side from the ${seat}`, () => {
      for (const kind of KINDS) {
        for (const side of ['left', 'right'] as Side[]) {
          for (const skew of [-1, 0, 1]) {
            const arm = new StrokeArm(seat);
            arm.kind = kind;
            arm.side = side;
            arm.skew = skew;
            for (let i = 0; i < 144; i++) arm.update(DT);
            for (let i = 0; i < 250; i++) {
              arm.update(DT);
              const r = reaches(arm);
              const at = `${kind} ${side} skew ${skew} at ${arm.phase.toFixed(2)}`;
              expect(r.top, at).toBeLessThan(HAND_REACH + 0.02);
              expect(r.low, at).toBeLessThan(ARM + 0.06);
              expect(r.behind, at).toBeLessThan(0);
              // No higher than the helmet.
              expect(arm.top.y, at).toBeLessThan(SEAT_EYE + 0.2);
              expect(apart(arm.top, arm.low), at).toBeLessThan(PADDLE_LENGTH);
            }
          }
        }
      }
    });
  }

  it('while the paddle changes sides, at any point in a stroke', () => {
    for (const from of KINDS) {
      for (const to of STROKES) {
        for (let start = 0; start < 12; start++) {
          const arm = new StrokeArm('stern');
          arm.kind = from;
          for (let i = 0; i < 122 + start * 10; i++) arm.update(DT);
          arm.kind = to;
          arm.side = 'left';
          for (let i = 0; i < 120; i++) {
            arm.update(DT);
            const r = reaches(arm);
            const at = `${from} to ${to}, frame ${i}`;
            expect(r.top, at).toBeLessThan(HAND_REACH + 0.05);
            expect(r.low, at).toBeLessThan(ARM + 0.06);
            expect(r.behind, at).toBeLessThan(0);
          }
          expect(arm.topHand).toBe('right');
        }
      }
    }
  });
});
