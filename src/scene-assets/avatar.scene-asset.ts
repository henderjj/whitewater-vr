import {
  type BufferGeometry,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from '@iwsdk/core';
import { SEAT_Z, type Seat, WATERLINE } from '../sim/canoe.js';
import { PosedHand } from './hand.scene-asset.js';
import { beam, mergeParts, type Part, shade } from './lowpoly.js';

/**
 * A paddler: helmet, life jacket in the crew colour, and arms that reach
 * into the gloves. Low-poly and flat-shaded, about 900 triangles in all.
 *
 * The body hangs from the seat, not the head: the legs are part of the seat,
 * the jacket is stretched between hips and neck, and each arm bends at the
 * elbow to reach its glove, so a paddler leaning, turning or reaching for a
 * catch stays in one piece.
 */

export const CREW_COLORS = [0x2f6db3, 0xc0563a, 0x3f8f5a, 0x8a4fb0, 0xd19a2a, 0x2a9a9a, 0x9a3a5a, 0x5a5a5a];
/** Names for the jacket colours, for the crew panel. */
export const CREW_COLOR_NAMES = ['Blue', 'Brick', 'Green', 'Plum', 'Mustard', 'Teal', 'Wine', 'Slate'];
const SKIN = 0xe0b48f;
const DARK = 0x2b3036;
const SLEEVE = 0x3c4a57;
const TROUSERS = 0x4c5661;
const BOOTS = 0x2a2a2e;
const STRAP = 0xf2ede2;

/** Hips above the floor and behind the eyes, m. */
export const HIP_HEIGHT = 0.31;
export const BODY_BACK = 0.1;
/** The neck's base below the eyes, m. */
const NECK_DROP = 0.155;
/** The jacket is built this long, hips to neck, m. */
const TORSO_LENGTH = 0.5;
const SHOULDER_WIDE = 0.185;
/** Upper arm and forearm, m. */
const UPPER_ARM = 0.3;
const FOREARM = 0.27;

/** Head parts, with the origin at the eye centre and the face towards -Z. */
function headParts(color: number): Part[] {
  const helmet = color;
  return [
    { geometry: new IcosahedronGeometry(0.1, 1), color: SKIN, position: [0, 0.02, 0.065], scale: [0.85, 1, 0.95] },
    { geometry: new IcosahedronGeometry(0.07, 1), color: SKIN, position: [0, -0.055, 0.035], scale: [0.95, 0.8, 1] },
    {
      geometry: new ConeGeometry(0.014, 0.03, 4),
      color: shade(SKIN, 0.92),
      position: [0, -0.028, -0.036],
      rotation: [-Math.PI / 2 - 0.35, 0, 0],
    },
    { geometry: new BoxGeometry(0.018, 0.014, 0.01), color: DARK, position: [-0.034, 0.002, -0.028] },
    { geometry: new BoxGeometry(0.018, 0.014, 0.01), color: DARK, position: [0.034, 0.002, -0.028] },
    { geometry: new BoxGeometry(0.036, 0.007, 0.01), color: shade(SKIN, 0.6), position: [0, -0.067, -0.026] },
    // A paddling helmet: shell, a short peak, a pale band and the chin strap.
    { geometry: new IcosahedronGeometry(0.124, 2), color: helmet, position: [0, 0.05, 0.072], scale: [0.93, 0.92, 1.04] },
    { geometry: new BoxGeometry(0.13, 0.014, 0.05), color: shade(helmet, 0.8), position: [0, 0.055, -0.052], rotation: [0.2, 0, 0] },
    {
      geometry: new CylinderGeometry(0.127, 0.127, 0.03, 16).rotateZ(Math.PI / 2),
      color: STRAP,
      position: [0, 0.05, 0.072],
      scale: [1, 0.92, 1.04],
    },
    { geometry: new BoxGeometry(0.01, 0.1, 0.018), color: DARK, position: [-0.086, -0.03, 0.05] },
    { geometry: new BoxGeometry(0.01, 0.1, 0.018), color: DARK, position: [0.086, -0.03, 0.05] },
  ];
}

/** The life jacket, standing on the hips at the origin, up to the neck at `TORSO_LENGTH`. */
function torsoParts(coat: number): Part[] {
  const flat = 0.66;
  const L = TORSO_LENGTH;
  return [
    { geometry: new CylinderGeometry(0.052, 0.062, 0.14, 8), color: SKIN, position: [0, L + 0.005, -0.012] },
    { geometry: new CylinderGeometry(0.13, 0.15, 0.2, 9), color: TROUSERS, position: [0, 0.04, 0], scale: [1, 1, 0.78] },
    // The sleeves' yoke, then the jacket over it in two blocks front and back.
    { geometry: new CylinderGeometry(0.11, 0.2, 0.09, 9), color: SLEEVE, position: [0, L - 0.045, 0], scale: [1, 1, flat] },
    { geometry: new CylinderGeometry(0.19, 0.172, 0.33, 9), color: coat, position: [0, 0.265, 0], scale: [1, 1, flat + 0.06] },
    { geometry: new BoxGeometry(0.115, 0.2, 0.05), color: shade(coat, 1.12), position: [-0.068, 0.3, -0.118] },
    { geometry: new BoxGeometry(0.115, 0.2, 0.05), color: shade(coat, 1.12), position: [0.068, 0.3, -0.118] },
    { geometry: new BoxGeometry(0.25, 0.24, 0.05), color: shade(coat, 0.92), position: [0, 0.3, 0.122] },
    { geometry: new CylinderGeometry(0.187, 0.187, 0.03, 9), color: DARK, position: [0, 0.155, 0], scale: [1, 1, flat + 0.09] },
    { geometry: new BoxGeometry(0.045, 0.034, 0.02), color: STRAP, position: [0, 0.155, -0.146] },
    { geometry: new BoxGeometry(0.05, 0.06, 0.17), color: coat, position: [-0.105, L - 0.022, 0] },
    { geometry: new BoxGeometry(0.05, 0.06, 0.17), color: coat, position: [0.105, L - 0.022, 0] },
  ];
}

/** Legs sitting on a seat whose paddler's eyes are over the origin: thighs forward, shins down, boots braced. */
function legParts(): Part[] {
  const parts: Part[] = [];
  for (const m of [-1, 1]) {
    const hip = [0.085 * m, HIP_HEIGHT, BODY_BACK - 0.02];
    const knee = [0.15 * m, 0.36, -0.36];
    const ankle = [0.13 * m, 0.1, -0.58];
    parts.push(
      beam(hip, knee, 0.068, TROUSERS, 7),
      { geometry: new IcosahedronGeometry(0.068, 1), color: TROUSERS, position: [knee[0], knee[1], knee[2]] },
      beam(knee, ankle, 0.05, shade(TROUSERS, 0.88), 7),
      { geometry: new BoxGeometry(0.085, 0.09, 0.21), color: BOOTS, position: [ankle[0], 0.066, ankle[2] - 0.05] },
    );
  }
  return parts;
}

function partsMesh(parts: Part[], name: string): Mesh {
  const mesh = new Mesh(mergeParts(parts), new MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  mesh.name = name;
  return mesh;
}

export function createAvatarHead(index: number): Mesh {
  return partsMesh(headParts(crewCoat(index)), `Crew ${index + 1} Head`);
}

export function createAvatarTorso(index: number): Mesh {
  return partsMesh(torsoParts(crewCoat(index)), `Crew ${index + 1} Torso`);
}

/** A seated paddler's legs, for either player: stand it at the seat (canoe space, y 0). */
export function createAvatarLegs(): Mesh {
  return partsMesh(legParts(), 'Paddler Legs');
}

/** A sleeve one metre long along +Z, to be scaled to an arm's length. */
function sleeve(from: number, to: number, name: string): Mesh {
  const g = new CylinderGeometry(to, from, 1, 7, 1).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  // Rounded at the joint, so a raised arm shows no open end.
  const joint = new IcosahedronGeometry(from * 1.02, 1).scale(1, 1, 3.4);
  return partsMesh(
    [
      { geometry: g, color: SLEEVE },
      { geometry: joint, color: SLEEVE },
    ],
    name,
  );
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
    this.upper = { left: sleeve(0.062, 0.046, 'Upper Arm L'), right: sleeve(0.062, 0.046, 'Upper Arm R') };
    this.fore = { left: sleeve(0.047, 0.036, 'Forearm L'), right: sleeve(0.047, 0.036, 'Forearm R') };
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
    const swap = (mesh: Mesh, geometry: BufferGeometry) => {
      mesh.geometry.dispose();
      mesh.geometry = geometry;
    };
    swap(this.head, mergeParts(headParts(crewCoat(index))));
    swap(this.torso, mergeParts(torsoParts(crewCoat(index))));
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
    this.neck
      .set(0, -NECK_DROP, BODY_BACK * 0.75)
      .applyQuaternion(this.turn)
      .add(h);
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
      .set(SHOULDER_WIDE * m, TORSO_LENGTH - 0.05, 0)
      .applyQuaternion(this.torso.quaternion)
      .multiplyScalar(this.torso.scale.y)
      .add(this.torso.position);
    this.hands[side].fistCentre(this.wrist);
    // The cuff is up the arm from the fist.
    this.tmp.subVectors(this.shoulder, this.wrist);
    const far = this.tmp.length() || 1;
    this.wrist.addScaledVector(this.tmp, 0.075 / far);
    this.along.subVectors(this.wrist, this.shoulder);
    let d = this.along.length() || 1;
    // A reach longer than the arm stretches it a little rather than coming apart.
    const k = Math.max(1, d / ((UPPER_ARM + FOREARM) * 0.985));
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
    // A little past each end, so a bent elbow shows no gap.
    mesh.scale.set(1, 1, l + 0.012);
  }
}

/** A swimmer's eyes above the canoe's floor, and how far from its middle: beside the gunwale, holding on. */
export const SWIM_EYE = WATERLINE + 0.34;
export const SWIM_OUT = 0.92;
