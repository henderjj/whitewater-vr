import {
  Bone,
  BufferAttribute,
  type BufferGeometry,
  Matrix4,
  MeshLambertMaterial,
  Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from '@iwsdk/core';
import { FIST_AXIS, FIST_CENTRE, HANDLE_RADIUS, HOLD_CENTRE } from '../sim/fist.js';
import type { FingerCurls } from '../sim/hand-pose.js';
import { crewShade, paintCrew, type Point, Sculpt } from './sculpt.js';

/**
 * Neoprene paddling gloves that take a pose (see docs/hands.md): a shaped
 * palm with the heel of the thumb, fingers of three rounded segments each,
 * a wrist strap in the crew colour and a cuff. Each segment follows one bone
 * of a 16-bone skeleton (rigid skinning): its rounded ends turn inside each
 * other, so a bent knuckle stays full and nothing needs weight painting.
 * About 2,100 triangles and one draw call per hand. The pose is three curls
 * (index, the other fingers, thumb), so posing a hand sets 15 bone rotations.
 *
 * Built in the WebXR hand-joint frame of a right wrist: origin at the
 * wrist, fingers towards -Z, back of the hand +Y, thumb on the -X side,
 * cuff back along +Z. The mesh is drawn at a controller's (or tracked
 * hand's) grip pose: the root bone carries the wrist's place in grip space,
 * and a left hand is the right one mirrored, as the grip spaces are.
 */

const NEOPRENE = 0x4a525b;
/** The panel over the back of the hand and the fingers. */
const PANEL = 0x68727d;
/** Grippy synthetic leather on the palm side. */
const GRIPPY = 0x353a40;

type Vec3 = readonly [number, number, number];

interface FingerSpec {
  /** Knuckle, in the wrist frame. */
  base: Vec3;
  /** Proximal, middle and distal segment lengths, m. */
  lengths: Vec3;
  width: number;
  /** Sideways spread of the open hand, rad (positive towards the thumb). */
  splay: number;
}

const FINGERS: readonly FingerSpec[] = [
  { base: [-0.0295, -0.009, -0.093], lengths: [0.042, 0.026, 0.022], width: 0.0232, splay: 0.08 },
  { base: [-0.0095, -0.009, -0.097], lengths: [0.046, 0.029, 0.024], width: 0.0236, splay: 0.02 },
  { base: [0.0105, -0.009, -0.094], lengths: [0.043, 0.027, 0.022], width: 0.0226, splay: -0.04 },
  { base: [0.0295, -0.011, -0.086], lengths: [0.034, 0.021, 0.019], width: 0.0205, splay: -0.11 },
];
/** Bend of each finger joint when fully curled, rad: knuckle, middle and end joints. */
const FINGER_BEND: Vec3 = [1.45, 1.75, 0.9];
/** How much of the spread is left in a closed hand. */
const CLOSED_SPLAY = 0.3;

const THUMB_BASE: Vec3 = [-0.027, -0.021, -0.024];
const THUMB_LENGTHS: Vec3 = [0.038, 0.031, 0.026];
/**
 * The thumb's first bone, lifted (out to the side, along the palm) and down
 * (over the front of the curled fingers, as round a controller's handle):
 * the way it points, and the side its pad faces, towards which it bends.
 */
const THUMB_LIFTED = { dir: [-0.6, 0.2, -0.77] as Vec3, pad: [0.55, -0.83, 0] as Vec3 };
const THUMB_DOWN = { dir: [-0.38, -0.42, -0.82] as Vec3, pad: [1, -0.1, 0] as Vec3 };
/** Bend of the thumb's two outer joints, lifted and down, rad. */
const THUMB_BEND_LIFTED: readonly [number, number] = [0.1, 0.08];
const THUMB_BEND_DOWN: readonly [number, number] = [0.75, 0.6];

/** The handle's middle in the wrist's frame (y, z): `HOLD_CENTRE` seen from the wrist. */
const HANDLE = { y: -0.042, z: -0.082 };
/** The thumb round a handle, beside the index finger and under it: its first bone, and its outer joints' bends. */
const THUMB_ROUND = { dir: [-0.28, -0.763, -0.647] as Vec3, pad: [0, 0.65, -0.76] as Vec3 };
const THUMB_BEND_ROUND: readonly [number, number] = [0.05, 0.9];

/**
 * How far each joint of a finger bends to lie round the handle: every
 * segment just touches it, so the fingers close on its surface instead of
 * passing through it as a full fist would.
 */
function bendsRound(finger: FingerSpec): Vec3 {
  const clear = HANDLE_RADIUS + (finger.width / 2) * 0.98;
  let [, y, z] = finger.base;
  let turned = 0;
  const bends = finger.lengths.map((length) => {
    const [dy, dz] = [y - HANDLE.y, z - HANDLE.z];
    const away = Math.max(clear, Math.sqrt(dy * dy + dz * dz));
    // Straight ahead is -Z, and bending turns it towards -Y.
    const angle = Math.atan2(dy, dz) - Math.asin(clear / away);
    const bend = angle - turned;
    turned = angle;
    y -= Math.sin(angle) * length;
    z -= Math.cos(angle) * length;
    return bend < -Math.PI ? bend + 2 * Math.PI : bend;
  });
  return [bends[0], bends[1], bends[2]];
}
const ROUND_HANDLE = FINGERS.map(bendsRound);

/** Bone order: 0 wrist, then 3 per finger (index first), then 3 for the thumb. */
export const HAND_BONES = 1 + FINGERS.length * 3 + 3;
const THUMB_BONE = 1 + FINGERS.length * 3;
/**
 * Where a right wrist sits in its controller's grip space, from IWSDK's
 * controller-hand pose for a squeezed grip (AnimatedControllerHand). The grip
 * space has its origin in the middle of the fist, -Z along the handle
 * towards the thumb and +X out of the back of a right hand, so the cuff
 * leaves the fist up and back along +Y and +Z rather than straight back.
 */
const WRIST_IN_GRIP = new Matrix4().fromArray([
  -0.19326625764369965, -0.700115978717804, 0.6873756647109985, 0, 0.9811022877693176, -0.13126900792121887, 0.14215001463890076, 0,
  -0.009290123358368874, 0.7018587589263916, 0.7122553586959839, 0, 0.04728994518518448, 0.03910332918167114, 0.07807964831590652, 1,
]);
/** Just inside the cuff's opening, in a right hand's grip space. */
const CUFF_IN_GRIP = new Vector3(0, -0.004, 0.045).applyMatrix4(WRIST_IN_GRIP);
const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

/**
 * The closed fist in a right hand's grip space, for drawing it round a
 * handle (grip locking): the axis of the hole the curled fingers make, from
 * the little finger towards the thumb (the wrist's -X, about which the
 * fingers bend), and the middle of the hole, measured from the fingers'
 * joints in a fist. The hole runs 47° off the grip space's -Z. A left
 * hand's are these mirrored in X. The numbers are in src/sim/fist.ts.
 */
export { FIST_AXIS, FIST_CENTRE };

const xAxis = new Vector3();
const yAxis = new Vector3();
const zAxis = new Vector3();
const basis = new Matrix4();

/** The rotation whose -Z points along `dir` and whose +X leans towards `pad`. */
function aim(dir: Vec3, pad: Vec3, out: Quaternion): Quaternion {
  zAxis.set(-dir[0], -dir[1], -dir[2]).normalize();
  xAxis.set(pad[0], pad[1], pad[2]);
  xAxis.addScaledVector(zAxis, -xAxis.dot(zAxis)).normalize();
  yAxis.crossVectors(zAxis, xAxis);
  basis.makeBasis(xAxis, yAxis, zAxis);
  return out.setFromRotationMatrix(basis);
}

const thumbLifted = aim(THUMB_LIFTED.dir, THUMB_LIFTED.pad, new Quaternion());
const thumbDown = aim(THUMB_DOWN.dir, THUMB_DOWN.pad, new Quaternion());
const thumbRound = aim(THUMB_ROUND.dir, THUMB_ROUND.pad, new Quaternion());

/**
 * The hand's bones, in bone order, with the root at the wrist's grip-space
 * pose for `side`. Finger bones bend about their own X axis (curling
 * towards the palm, -Y) and spread about Y; the thumb's bend about Y
 * (towards its pad, +X).
 */
function createBones(side: 'left' | 'right'): Bone[] {
  const bones: Bone[] = [];
  const root = new Bone();
  root.name = 'wrist';
  const place = side === 'left' ? new Matrix4().multiplyMatrices(MIRROR_X, WRIST_IN_GRIP) : WRIST_IN_GRIP;
  place.decompose(root.position, root.quaternion, root.scale);
  bones.push(root);
  for (const finger of FINGERS) {
    let parent: Bone = root;
    for (let s = 0; s < 3; s++) {
      const bone = new Bone();
      bone.rotation.order = 'YXZ';
      if (s === 0) {
        bone.position.set(...finger.base);
      } else {
        bone.position.set(0, 0, -finger.lengths[s - 1]);
      }
      parent.add(bone);
      bones.push(bone);
      parent = bone;
    }
  }
  let parent: Bone = root;
  for (let s = 0; s < 3; s++) {
    const bone = new Bone();
    if (s === 0) {
      bone.position.set(...THUMB_BASE);
    } else {
      bone.position.set(0, 0, -THUMB_LENGTHS[s - 1]);
    }
    parent.add(bone);
    bones.push(bone);
    parent = bone;
  }
  return bones;
}

/** Set the bones' rotations for a pose; `round` (0 to 1) closes them round a handle rather than into a fist. No allocation. */
function poseBones(bones: readonly Bone[], curls: FingerCurls, round = 0): void {
  for (let f = 0; f < FINGERS.length; f++) {
    const curl = f === 0 ? curls.index : curls.grip;
    const splay = FINGERS[f].splay * (1 - (1 - CLOSED_SPLAY) * curls.grip);
    for (let s = 0; s < 3; s++) {
      bones[1 + f * 3 + s].rotation.set(-curl * (FINGER_BEND[s] + (ROUND_HANDLE[f][s] - FINGER_BEND[s]) * round), s === 0 ? splay : 0, 0);
    }
  }
  const t = curls.thumb;
  bones[THUMB_BONE].quaternion.slerpQuaternions(thumbLifted, thumbDown, t).slerp(thumbRound, round);
  for (let s = 1; s < 3; s++) {
    const bend = THUMB_BEND_LIFTED[s - 1] + (THUMB_BEND_DOWN[s - 1] - THUMB_BEND_LIFTED[s - 1]) * t;
    bones[THUMB_BONE + s].rotation.set(0, -(bend + (THUMB_BEND_ROUND[s - 1] - bend) * round), 0);
  }
}

/** The pose the mesh is built in: an open hand, thumb lifted. */
const BIND_POSE: FingerCurls = { index: 0, grip: 0, thumb: 0 };

/** Points round a finger segment. */
const FINGER_SIDES = 8;
/** Points round the palm and cuff. */
const PALM_SIDES = 14;

/**
 * A finger segment along its bone's -Z: a tube with ball ends, centred on
 * the joints. Its ring starts at the middle of the back, so the facets are
 * the back, its two shoulders, the sides and the pad.
 */
function segment(sculpt: Sculpt, bone: number, length: number, from: number, to: number, tip: boolean, deep = 0.96): void {
  // How far along, and how thick there: a ball at each joint, a slight waist, and a longer, flatter fingertip.
  const profile: [number, number][] = [
    [from * 0.92, 0.4],
    [from * 0.62, 0.79],
    [0, 1.03],
    [-length * 0.5, 0.95],
  ].map(([z, k]) => [z, k * (z >= 0 ? from : (from + to) / 2)]);
  if (tip) profile.push([-(length - to * 0.55), to * 0.95], [-(length - to * 0.1), to * 0.7], [-(length + to * 0.12), to * 0.32]);
  else profile.push([-length, to * 1.02], [-(length + to * 0.62), to * 0.78], [-(length + to * 0.9), to * 0.38]);
  const rows = profile.map(([z, r]) =>
    Array.from({ length: FINGER_SIDES }, (_, k): Point => {
      const a = ((k + 0.5) / FINGER_SIDES) * Math.PI * 2;
      return [Math.sin(a) * r, Math.cos(a) * r * deep, z];
    }),
  );
  // Facet 7 is the back, 3 the pad (0 and 6 its neighbours, 2 and 4 the pad's).
  const color = (r: number, c: number): number => {
    // The balls at the joints show when a finger bends: plain, like its back.
    if (r < 2 || (!tip && r >= 4)) return NEOPRENE;
    if (c >= 2 && c <= 4) return GRIPPY;
    if (c === 7 && r >= 2 && r <= 3) return PANEL;
    return NEOPRENE;
  };
  sculpt.grid(rows, color, { closed: true, capStart: true, capEnd: true, bone });
}

/** One ring of the palm or cuff: its place along the hand, its middle's height, and its half sizes to the side, up and down. */
type PalmRing = readonly [z: number, y: number, wide: number, up: number, down: number];

function palmRow([z, y, wide, up, down]: PalmRing): Point[] {
  return Array.from({ length: PALM_SIDES }, (_, k): Point => {
    const a = ((k + 0.5) / PALM_SIDES) * Math.PI * 2;
    const s = Math.sin(a);
    const c = Math.cos(a);
    // Squarer than an ellipse.
    const x = Math.sign(s) * Math.pow(Math.abs(s), 0.75) * wide;
    const h = Math.sign(c) * Math.pow(Math.abs(c), 0.85) * (c > 0 ? up : down);
    // The knuckles run back towards the little finger.
    const back = z < -0.06 && x > 0 ? (0.013 * (x / 0.04) * (-0.06 - z)) / 0.036 : 0;
    return [x, y + h, z + back];
  });
}

/** The whole glove, each bone's part in that bone's own frame. */
function sculptGlove(): Sculpt {
  const sculpt = new Sculpt();
  const palm: PalmRing[] = [
    [0.012, -0.004, 0.0295, 0.0215, 0.0225],
    [-0.012, -0.006, 0.033, 0.019, 0.022],
    [-0.035, -0.008, 0.0385, 0.0175, 0.021],
    [-0.06, -0.009, 0.0415, 0.0165, 0.018],
    [-0.08, -0.0095, 0.0425, 0.015, 0.0145],
    [-0.094, -0.01, 0.0405, 0.011, 0.0105],
    [-0.099, -0.01, 0.036, 0.006, 0.006],
  ];
  sculpt.grid(
    palm.map(palmRow),
    (r, c) => {
      // Facets run from the back's middle (13 and 0) round by the little finger to the palm and back by the thumb.
      const fromBack = c === PALM_SIDES - 1 ? 0 : Math.min(c + 1, PALM_SIDES - 1 - c);
      if (fromBack >= 4) return GRIPPY;
      return r >= 1 && r <= 3 && fromBack <= 2 ? PANEL : NEOPRENE;
    },
    { closed: true, capEnd: true },
  );
  // The strap round the wrist, in the crew colour, standing proud of the cuff that runs on under it.
  const cuff: PalmRing[] = [
    [0.012, -0.004, 0.0295, 0.0215, 0.0225],
    [0.0125, -0.004, 0.0335, 0.0255, 0.0265],
    [0.031, -0.004, 0.0345, 0.0265, 0.0275],
    [0.0315, -0.004, 0.0305, 0.0225, 0.0235],
    [0.05, -0.004, 0.034, 0.026, 0.027],
    [0.064, -0.004, 0.0365, 0.0285, 0.0295],
    [0.0665, -0.004, 0.035, 0.027, 0.028],
    [0.0655, -0.004, 0.031, 0.023, 0.024],
  ];
  sculpt.grid(cuff.map(palmRow), (r) => (r <= 2 ? crewShade() : r >= 5 ? GRIPPY : NEOPRENE), { closed: true, capEnd: true });
  // The strap's pull tab, on the back of the wrist.
  sculpt.block([0.006, 0.0225, 0.0215], [0.024, 0.006, 0.012], crewShade(0.6));

  FINGERS.forEach((finger, f) => {
    const r = finger.width / 2;
    for (let s = 0; s < 3; s++) {
      segment(sculpt, 1 + f * 3 + s, finger.lengths[s], r * (1 - 0.07 * s), r * (1 - 0.07 * (s + 1)), s === 2);
    }
  });
  // The thumb: the heel of the hand first, thick at the wrist.
  const radii = [0.0185, 0.0136, 0.0122, 0.0104];
  for (let s = 0; s < 3; s++) {
    segment(sculpt, THUMB_BONE + s, THUMB_LENGTHS[s], radii[s], radii[s + 1], s === 2);
  }
  return sculpt;
}

/**
 * The hand's triangles in grip space at `pose`, with each vertex's bone in
 * `skinIndex`, for side `side`. Built from a fresh skeleton, so it's
 * deterministic (asset modules are evaluated in two realms).
 */
function posedGeometry(coat: number, side: 'left' | 'right', pose: FingerCurls): BufferGeometry {
  const bones = createBones(side);
  poseBones(bones, pose);
  bones[0].updateMatrixWorld(true);
  const sculpt = sculptGlove();
  const p = sculpt.corners;
  const count = p.length / 3;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  const at = new Vector3();
  for (let i = 0; i < count; i++) {
    const bone = sculpt.cornerBones[i];
    at.fromArray(p, i * 3)
      .applyMatrix4(bones[bone].matrixWorld)
      .toArray(p, i * 3);
    skinIndex[i * 4] = bone;
    skinWeight[i * 4] = 1;
  }
  if (side === 'left') {
    // Mirrored: swap two corners of every triangle so it faces outwards again.
    for (let i = 3; i < p.length; i += 9) {
      for (let k = i; k < i + 3; k++) [p[k], p[k + 3]] = [p[k + 3], p[k]];
    }
  }
  const geometry = paintCrew(sculpt.build(0.9), coat);
  geometry.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
  return geometry;
}

/** A gloved hand with a crew-coloured wrist strap for drawing at a grip pose, in coat colour `coat` (hex), built open. */
export function handGeometry(coat: number, side: 'left' | 'right'): BufferGeometry {
  return posedGeometry(coat, side, BIND_POSE);
}

/**
 * A hand fixed in one pose as plain geometry in the right wrist's frame
 * (fingers -Z, back +Y), for merging into a static mesh (a statue,
 * a hand on a sign).
 */
export function staticHandGeometry(coat: number, pose: FingerCurls): BufferGeometry {
  const geometry = posedGeometry(coat, 'right', pose);
  geometry.deleteAttribute('skinIndex');
  geometry.deleteAttribute('skinWeight');
  geometry.applyMatrix4(new Matrix4().copy(WRIST_IN_GRIP).invert());
  return geometry;
}

/**
 * One posable hand: a skinned mesh to place at a grip pose each frame, and
 * `pose()` to set its fingers.
 */
export class PosedHand {
  readonly mesh: SkinnedMesh;
  private readonly bones: Bone[];
  private round = 0;

  constructor(
    coat: number,
    readonly side: 'left' | 'right',
  ) {
    this.bones = createBones(side);
    poseBones(this.bones, BIND_POSE);
    this.mesh = new SkinnedMesh(handGeometry(coat, side), new MeshLambertMaterial({ vertexColors: true }));
    this.mesh.add(this.bones[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new Skeleton(this.bones), new Matrix4());
    // Culling uses the open hand's bounds, which hold every pose.
    this.mesh.computeBoundingSphere();
  }

  /** Bend the fingers to `curls`, and `round` (0 to 1) of the way round a handle of the paddle's thickness. */
  pose(curls: FingerCurls, round = 0): void {
    this.round = round;
    poseBones(this.bones, curls, round);
  }

  /** Make the wrist strap another coat colour (hex). */
  setCoat(coat: number): void {
    paintCrew(this.mesh.geometry, coat);
  }

  /** The middle of the closed fist, where a held handle runs, in the mesh's parent's space. */
  fistCentre(out: Vector3): Vector3 {
    out.set(...FIST_CENTRE).lerp(holdCentre, this.round);
    if (this.side === 'left') out.x *= -1;
    return out.applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  /** The middle of the cuff, where the arm goes in, in the mesh's parent's space. */
  cuff(out: Vector3): Vector3 {
    out.set(CUFF_IN_GRIP.x * (this.side === 'left' ? -1 : 1), CUFF_IN_GRIP.y, CUFF_IN_GRIP.z);
    return out.applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  /** Where a bone is, in the mesh's space, for tests. */
  boneOrigin(bone: number, out: Vector3): Vector3 {
    this.mesh.updateMatrixWorld(true);
    tmpObject.matrix.copy(this.mesh.matrixWorld).invert();
    return out.setFromMatrixPosition(this.bones[bone].matrixWorld).applyMatrix4(tmpObject.matrix);
  }
}

const tmpObject = new Object3D();
const holdCentre = new Vector3(...HOLD_CENTRE);
