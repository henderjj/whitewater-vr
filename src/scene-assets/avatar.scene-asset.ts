import { type BufferGeometry, Mesh, MeshLambertMaterial, Quaternion, Vector3 } from '@iwsdk/core';
import { BODY_BACK, FOREARM, HIP_HEIGHT, NECK_BACK, NECK_DROP, SHOULDER_UP, SHOULDER_WIDE, TORSO_LENGTH, UPPER_ARM } from '../sim/body.js';
import { SEAT_Z, type Seat, WATERLINE } from '../sim/canoe.js';
import { PosedHand } from './hand.scene-asset.js';
import { FOREARM_SHAPE, legsGeometry, sleeveGeometry, torsoGeometry, UPPER_ARM_SHAPE } from './paddler-body.js';
import { headGeometry } from './paddler-head.js';
import { paintCrew } from './sculpt.js';

/**
 * A paddler of life-like proportions: a face under a whitewater helmet
 * (paddler-head.ts), a wet suit, a life jacket and boots (paddler-body.ts),
 * and arms that reach into the gloves. The helmet and jacket are in the crew
 * colour. Low-poly: about 12,600 triangles in nine draw calls.
 *
 * The body hangs from the seat, not the head: the legs are part of the seat,
 * the jacket is stretched between hips and neck, and each arm bends at the
 * elbow to reach its glove, so a paddler leaning, turning or reaching for a
 * catch stays in one piece.
 */

export const CREW_COLORS = [0x2f6db3, 0xc0563a, 0x3f8f5a, 0x8a4fb0, 0xd19a2a, 0x2a9a9a, 0x9a3a5a, 0x5a5a5a];
/** Names for the jacket colours, for the crew panel. */
export const CREW_COLOR_NAMES = ['Blue', 'Brick', 'Green', 'Plum', 'Mustard', 'Teal', 'Wine', 'Slate'];
/** How far a shoulder comes forward with a long reach before the arm has to stretch, m. */
const SHRUG = 0.05;

function vertexColored(geometry: BufferGeometry, name: string): Mesh {
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true }));
  mesh.name = name;
  return mesh;
}

export function createAvatarHead(index: number): Mesh {
  return vertexColored(headGeometry(crewCoat(index)), `Crew ${index + 1} Head`);
}

export function createAvatarTorso(index: number): Mesh {
  return vertexColored(torsoGeometry(crewCoat(index)), `Crew ${index + 1} Torso`);
}

/** A seated paddler's legs, for either player: stand it at the seat (canoe space, y 0). */
export function createAvatarLegs(): Mesh {
  return vertexColored(legsGeometry(HIP_HEIGHT, BODY_BACK - 0.02), 'Paddler Legs');
}

/** The jacket colour (hex) of crew colour `index`. */
export function crewCoat(index: number): number {
  return CREW_COLORS[index % CREW_COLORS.length];
}

/** A posable glove (no arm) in crew colour `index`, for drawing at a grip pose. */
export function createAvatarHand(index: number, side: 'left' | 'right'): PosedHand {
  const hand = new PosedHand(crewCoat(index), side);
  hand.mesh.name = `Crew ${index + 1} ${side === 'left' ? 'Left' : 'Right'} Hand`;
  return hand;
}

const UP = new Vector3(0, 1, 0);
const AHEAD = new Vector3(0, 0, 1);

/** The crewmate as drawn: every part, put together each frame from head and glove positions. */
export class PaddlerFigure {
  readonly head: Mesh;
  readonly torso: Mesh;
  readonly legs: Mesh;
  readonly hands: { left: PosedHand; right: PosedHand };
  private readonly upper: { left: Mesh; right: Mesh };
  private readonly fore: { left: Mesh; right: Mesh };
  /** Where they sit, and whether they are in the water beside it instead. */
  seat: Seat = 'bow';
  swimming = false;
  private readonly hip = new Vector3();
  private readonly neck = new Vector3();
  private readonly along = new Vector3();
  private readonly turn = new Quaternion();
  private readonly shoulder = new Vector3();
  private readonly wrist = new Vector3();
  private readonly elbow = new Vector3();
  private readonly pole = new Vector3();
  private readonly tmp = new Vector3();

  /** `name` goes on the parts, which can change colour later: a colour's own name would go stale. */
  constructor(index: number, name: string) {
    this.head = createAvatarHead(index);
    this.torso = createAvatarTorso(index);
    this.legs = createAvatarLegs();
    this.hands = { left: createAvatarHand(index, 'left'), right: createAvatarHand(index, 'right') };
    const upper = () => sleeveGeometry(UPPER_ARM_SHAPE, [6, 8]);
    const fore = () => sleeveGeometry(FOREARM_SHAPE, [0, 2]);
    this.upper = { left: vertexColored(upper(), 'Upper Arm L'), right: vertexColored(upper(), 'Upper Arm R') };
    this.fore = { left: vertexColored(fore(), 'Forearm L'), right: vertexColored(fore(), 'Forearm R') };
    this.head.name = `${name} Head`;
    this.torso.name = `${name} Torso`;
    this.hands.left.mesh.name = `${name} Left Hand`;
    this.hands.right.mesh.name = `${name} Right Hand`;
  }

  get meshes(): Mesh[] {
    const { left, right } = this.hands;
    return [this.head, this.torso, this.legs, left.mesh, right.mesh, this.upper.left, this.upper.right, this.fore.left, this.fore.right];
  }

  setColor(index: number): void {
    paintCrew(this.head.geometry, crewCoat(index));
    paintCrew(this.torso.geometry, crewCoat(index));
    this.hands.left.setCoat(crewCoat(index));
    this.hands.right.setCoat(crewCoat(index));
  }

  setVisible(body: boolean, left: boolean, right: boolean): void {
    this.head.visible = body;
    this.torso.visible = body;
    this.legs.visible = body && !this.swimming;
    this.hands.left.mesh.visible = this.upper.left.visible = this.fore.left.visible = body && left;
    this.hands.right.mesh.visible = this.upper.right.visible = this.fore.right.visible = body && right;
  }

  /** Stand the body under the head, once the head is placed; `yaw` is the head's heading. */
  poseBody(yaw: number): void {
    const h = this.head.position;
    // The shoulders follow the head's turn half way.
    this.turn.setFromAxisAngle(UP, yaw * 0.5);
    this.neck.set(0, -NECK_DROP, NECK_BACK).applyQuaternion(this.turn).add(h);
    if (this.swimming) {
      this.hip.set(h.x, h.y - NECK_DROP - TORSO_LENGTH, h.z + BODY_BACK);
    } else {
      this.hip.set(0, HIP_HEIGHT, SEAT_Z[this.seat] + BODY_BACK);
      this.legs.position.set(0, 0, SEAT_Z[this.seat]);
    }
    this.along.subVectors(this.neck, this.hip);
    const length = Math.max(0.25, this.along.length());
    this.torso.position.copy(this.hip);
    this.torso.quaternion.setFromUnitVectors(UP, this.along.divideScalar(length)).multiply(this.turn);
    this.torso.scale.y = Math.min(1.5, length / TORSO_LENGTH);
  }

  /** Bend the arms to reach the gloves, once those are placed. */
  reach(): void {
    this.arm('left', -1);
    this.arm('right', 1);
  }

  private arm(side: 'left' | 'right', m: number): void {
    const upper = this.upper[side];
    if (!upper.visible) return;
    const fore = this.fore[side];
    this.shoulder
      .set(SHOULDER_WIDE * m, SHOULDER_UP, 0)
      .applyQuaternion(this.torso.quaternion)
      .multiplyScalar(this.torso.scale.y)
      .add(this.torso.position);
    // Into the glove's cuff, so the glove bends at the wrist as a hand does.
    this.hands[side].cuff(this.wrist);
    this.along.subVectors(this.wrist, this.shoulder);
    let d = this.along.length() || 1;
    // A long reach brings the shoulder along; past that the arm stretches rather than coming apart.
    const longest = (UPPER_ARM + FOREARM) * 0.985;
    const shrug = Math.min(SHRUG, Math.max(0, d - longest));
    this.shoulder.addScaledVector(this.along, shrug / d);
    this.along.multiplyScalar((d - shrug) / d);
    d -= shrug;
    const k = Math.max(1, d / longest);
    const a = UPPER_ARM * k;
    const b = FOREARM * k;
    d = Math.max(d, 0.08);
    this.along.divideScalar(d);
    const x = Math.min(a, Math.max(-a, (a * a - b * b + d * d) / (2 * d)));
    const out = Math.sqrt(Math.max(0, a * a - x * x));
    // Elbows hang down and out.
    this.pole.set(0.55 * m, -1, 0.25);
    this.pole.addScaledVector(this.along, -this.pole.dot(this.along)).normalize();
    this.elbow.copy(this.shoulder).addScaledVector(this.along, x).addScaledVector(this.pole, out);
    this.stretch(upper, this.shoulder, this.elbow);
    this.stretch(fore, this.elbow, this.wrist);
  }

  private stretch(mesh: Mesh, from: Vector3, to: Vector3): void {
    this.tmp.subVectors(to, from);
    const l = this.tmp.length() || 0.01;
    mesh.position.copy(from);
    mesh.quaternion.setFromUnitVectors(AHEAD, this.tmp.divideScalar(l));
    mesh.scale.set(1, 1, l);
  }
}

/** A swimmer's eyes above the canoe's floor, and how far from its middle: beside the gunwale, holding on. */
export const SWIM_EYE = WATERLINE + 0.34;
export const SWIM_OUT = 0.92;
