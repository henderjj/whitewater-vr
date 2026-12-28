import {
  BackSide,
  Color,
  createSystem,
  CylinderGeometry,
  Euler,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from '@iwsdk/core';
import { game } from '../game-state.js';
import { SWIM_EYE, SWIM_OUT } from '../scene-assets/avatar.scene-asset.js';
import { settings } from '../settings.js';
import { SEAT_EYE, SEAT_Z, type Seat } from '../sim/canoe.js';
import { frameDelta } from '../sim/frame-clock.js';
import { netLink } from './net-system.js';
import { paddling } from './paddle-system.js';

/** After putting on the headset, wait this long for tracking to settle, then measure for this long, s. */
const SETTLE_SECONDS = 0.5;
const MEASURE_SECONDS = 1.2;
/** Head heights a tracked head can really have, m. */
const MIN_HEAD = 0.4;
const MAX_HEAD = 2.4;
/** Turning slower than this draws no ring round the view; this much faster draws all of it, rad/s. */
const RING_FROM = 0.22;
const RING_FULL = 0.6;
const RING_DARK = 0.75;
const FADE_PER_SECOND = 3.2;

/** The seat view, for the menu's Recentre button and the tests. */
export const seatView = {
  recentre: (): void => undefined,
  /** The flat page looks from behind the canoe. */
  chase: false,
};

/**
 * Sits the player in their seat. In VR it moves the player's rig once, so
 * that however they sit, and whatever room they are in, their eyes start
 * a metre above the canoe's floor facing the bow; after that the head is
 * free, so leaning leans and kneeling up to scout really looks further.
 * It never moves the view by itself again, except when the player
 * recentres (the menu's button, or the headset's own), swaps seats, or goes
 * into the water, and those happen in the dark (docs/comfort.md).
 *
 * On the flat page it holds the camera at the seat: drag to look round, V
 * for a view from behind.
 */
export class SeatSystem extends createSystem({}) {
  private shade!: Mesh<SphereGeometry, MeshBasicMaterial>;
  private ring!: Mesh<CylinderGeometry, ShaderMaterial>;
  private measuring = -1;
  private eye = 0;
  /** The head's spot and heading in the play space, as last centred. */
  private headX = 0;
  private headZ = 0;
  private yaw = 0;
  private drop = 0;
  private placedSeat: Seat | null = null;
  private placedWet = false;
  private space: XRReferenceSpace | undefined;
  private readonly offset = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly upAxis = new Vector3(0, 1, 0);
  private lookYaw = 0;
  private lookPitch = -0.1;
  private readonly onReset = (): void => seatView.recentre();

  init(): void {
    this.shade = new Mesh(
      new SphereGeometry(0.25, 12, 8),
      new MeshBasicMaterial({
        color: 0x05090c,
        transparent: true,
        opacity: 1,
        side: BackSide,
        depthTest: false,
        depthWrite: false,
        fog: false,
      }),
    );
    this.shade.name = 'Fade';
    this.shade.renderOrder = 15;
    this.shade.frustumCulled = false;
    this.ring = createRing();
    this.camera.add(this.ring, this.shade);
    seatView.recentre = () => {
      this.measuring = 0;
      this.eye = 0;
    };
    const canvas = this.world.renderer.domElement;
    let dragging = false;
    const down = (e: PointerEvent) => {
      dragging = e.button === 0;
    };
    const up = () => {
      dragging = false;
    };
    const move = (e: PointerEvent) => {
      if (!dragging || this.world.session) return;
      this.lookYaw -= e.movementX * 0.004;
      this.lookPitch = Math.max(-1.3, Math.min(1.2, this.lookPitch - e.movementY * 0.004));
    };
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select') || e.repeat) return;
      if (e.code === 'KeyV') seatView.chase = !seatView.chase;
    };
    canvas.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointermove', move);
    window.addEventListener('keydown', key);
    this.cleanupFuncs.push(
      () => canvas.removeEventListener('pointerdown', down),
      () => window.removeEventListener('pointerup', up),
      () => window.removeEventListener('pointermove', move),
      () => window.removeEventListener('keydown', key),
      () => this.space?.removeEventListener('reset', this.onReset),
      () => {
        for (const mesh of [this.shade, this.ring]) {
          mesh.removeFromParent();
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
      },
    );
    const self = this;
    (window as unknown as { __seat: unknown }).__seat = {
      recentre: () => seatView.recentre(),
      head: () => this.player.head.getWorldPosition(new Vector3()).toArray(),
      get measuring() {
        return self.measuring >= 0;
      },
      get ring() {
        return self.ring.material.uniforms.uAlpha.value as number;
      },
      look: (yaw: number, pitch: number, chase = false) => {
        this.lookYaw = yaw;
        this.lookPitch = pitch;
        seatView.chase = chase;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    this.fade(dt);
    if (this.world.session) this.sit(dt);
    else this.hold();
    paddling.outside = !this.world.session && seatView.chase;
  }

  /** In the dark for capsizes and changes of river; the ring closes in while the canoe turns fast. */
  private fade(dt: number): void {
    const step = FADE_PER_SECOND * dt;
    const gap = game.dark - game.darkness;
    game.darkness += Math.abs(gap) <= step ? gap : Math.sign(gap) * step;
    this.shade.visible = game.darkness > 0.004;
    this.shade.material.opacity = game.darkness;
    const { uAlpha, uSpray } = this.ring.material.uniforms;
    const spinning =
      settings.vignette === 'off' ? 0 : Math.min(1, Math.max(0, (Math.abs(game.sim.spin) - RING_FROM) / (RING_FULL - RING_FROM)));
    uAlpha.value += (spinning * RING_DARK - uAlpha.value) * Math.min(1, dt * 7);
    uSpray.value = settings.vignette === 'spray' ? 1 : 0;
    this.ring.visible = !!this.world.session && uAlpha.value > 0.01;
  }

  private sit(dt: number): void {
    const space = this.world.xrReferenceSpace as XRReferenceSpace | undefined;
    if (space !== this.space) {
      this.space?.removeEventListener('reset', this.onReset);
      this.space = space;
      space?.addEventListener('reset', this.onReset);
      seatView.recentre();
    }
    const head = this.player.head;
    if (this.measuring >= 0) {
      const y = head.position.y;
      this.measuring += dt;
      if (this.measuring > SETTLE_SECONDS || this.eye === 0) {
        if (y > MIN_HEAD && y < MAX_HEAD) this.eye = Math.max(this.eye, y);
        this.euler.setFromQuaternion(head.quaternion, 'YXZ');
        this.yaw = this.euler.y;
        this.headX = head.position.x;
        this.headZ = head.position.z;
        this.drop = SEAT_EYE - (this.eye || SEAT_EYE);
      }
      if (this.measuring > SETTLE_SECONDS + MEASURE_SECONDS) this.measuring = -1;
      this.place();
    } else if (this.placedSeat !== game.mySeat || this.placedWet !== (game.sim.overboard === game.mySeat)) {
      game.darkness = 1;
      this.place();
    }
  }

  /** Put the rig where the head, as last centred, is over the seat and facing the bow. */
  private place(): void {
    const seat = game.mySeat;
    const wet = game.sim.overboard === seat;
    this.placedSeat = seat;
    this.placedWet = wet;
    const player = this.player;
    player.quaternion.setFromAxisAngle(this.upAxis, -this.yaw);
    this.offset.set(this.headX, 0, this.headZ).applyQuaternion(player.quaternion);
    player.position.set(
      (wet ? game.sim.overboardSide * SWIM_OUT : 0) - this.offset.x,
      this.drop - (wet ? SEAT_EYE - SWIM_EYE : 0),
      SEAT_Z[seat] - this.offset.z,
    );
    player.updateMatrixWorld(true);
  }

  /** The flat page's camera. */
  private hold(): void {
    if (this.placedSeat !== null) {
      this.placedSeat = null;
      this.space = undefined;
      this.player.position.set(0, 0, 0);
      this.player.quaternion.identity();
    }
    const camera = this.camera;
    const seat = game.mySeat;
    const wet = game.sim.overboard === seat;
    this.euler.set(this.lookPitch, this.lookYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(this.euler);
    if (seatView.chase) {
      this.offset.set(0, 0, 5.4).applyQuaternion(camera.quaternion);
      camera.position.set(this.offset.x, Math.max(0.6, 1.6 + this.offset.y), this.offset.z);
      return;
    }
    const lean = netLink.connected || paddling.scripted ? game.sim.crew[seat].lean : 0;
    camera.position.set(wet ? game.sim.overboardSide * SWIM_OUT : lean, wet ? SWIM_EYE : SEAT_EYE, SEAT_Z[seat]);
  }
}

/** Closes in round the view while the canoe turns: a soft dark ring, or flecks of spray. */
function createRing(): Mesh<CylinderGeometry, ShaderMaterial> {
  const mesh = new Mesh(
    new CylinderGeometry(0.3, 0.12, 0.3, 24, 1, true),
    new ShaderMaterial({
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uDark;
        uniform vec3 uWater;
        uniform float uAlpha;
        uniform float uSpray;
        varying vec2 vUv;
        float cell(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          float edge = smoothstep(0.0, 0.9, vUv.y);
          vec2 at = vUv * vec2(54.0, 15.0);
          float fleck = smoothstep(0.5, 0.2, length(fract(at) - 0.5)) * step(1.05 - vUv.y * 0.75, cell(at));
          float mist = edge * 0.5 + fleck * 0.7;
          gl_FragColor = vec4(mix(uDark, uWater, uSpray), uAlpha * mix(edge, mist, uSpray));
        }`,
      uniforms: {
        uDark: { value: new Color(0x000000) },
        uWater: { value: new Color(0xe6f4f7) },
        uAlpha: { value: 0 },
        uSpray: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
      side: BackSide,
      transparent: true,
    }),
  );
  mesh.name = 'Comfort Ring';
  mesh.frustumCulled = false;
  mesh.renderOrder = 14;
  mesh.rotateX(Math.PI / 2);
  mesh.position.z = -0.15;
  return mesh;
}
