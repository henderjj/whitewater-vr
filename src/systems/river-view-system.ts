import {
  Color,
  createSystem,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  type InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  Quaternion,
  type ShaderMaterial,
  Vector3,
} from '@iwsdk/core';
import { game } from '../game-state.js';
import { createAvatarLegs } from '../scene-assets/avatar.scene-asset.js';
import { createBilge, createCanoe, createGhostCanoe, createHullLid, createPack, setCanoeColor } from '../scene-assets/canoe.scene-asset.js';
import { createGatePoles, createSkyline, createSprayDrops, GATE_TINTS } from '../scene-assets/river-props.js';
import { createRiverScenery, type Scenery } from '../scene-assets/river-scenery.js';
import { createWaterMaterial, createWaterPattern, createWaterSurface, type WaterSurface } from '../scene-assets/water.js';
import { hullHalfWidth, SEAT_Z, SEATS, WATERLINE } from '../sim/canoe.js';
import { WATER_FULL } from '../sim/canoe-sim.js';
import { frameDelta } from '../sim/frame-clock.js';
import { ghostAt, PACK_AFLOAT } from '../sim/run.js';
import { createWater } from '../sim/river.js';
import { tilt } from './aboard-system.js';
import { tiltRiders } from './riders.js';
import { splashes } from './splash.js';

const FOG = 0xcfdfe8;
const FOG_NEAR = 45;
const FOG_FAR = 330;
const DROPS = 90;
const GRAVITY = 6.5;
/** Where the light comes from, in the river's own space, so it turns with the banks. */
const SUN = new Vector3(0.45, 0.8, 0.35).normalize();

interface Drop {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
}

/**
 * Draws the river and the canoe. The canoe stays at the origin and the
 * river moves past it by the inverse of where the canoe is, so everything
 * aboard is steady to the eye; the hull is seen to tilt a few degrees at
 * most while the horizon stays level (docs/graphics.md). Runs last of the
 * game's systems, so it draws where the canoe got to this frame.
 */
export class RiverViewSystem extends createSystem({}) {
  private worldGroup!: Group;
  private sky!: Group;
  private boat!: Group;
  private hull!: Mesh;
  private bilge!: Mesh;
  private ghost!: Mesh;
  private gates: ReturnType<typeof createGatePoles> | null = null;
  private packs: Mesh[] = [];
  private legs!: Mesh;
  private scenery: Scenery | null = null;
  private water: WaterSurface | null = null;
  private waterMaterial!: ShaderMaterial;
  private spray!: InstancedMesh;
  private drops: Drop[] = [];
  private nextDrop = 0;
  private version = -1;
  private boatId = '';
  private gateState = '';
  private readonly matrix = new Matrix4();
  private readonly place = new Vector3();
  private readonly turn = new Quaternion();
  private readonly size = new Vector3();
  private readonly tint = new Color();
  private readonly point = { x: 0, z: 0 };
  private readonly at = { x: 0, z: 0, heading: 0 };
  private readonly sample = createWater();
  private builtIn = 0;
  private sprayIn = 0;

  init(): void {
    const scene = this.world.scene;
    scene.fog = new Fog(FOG, FOG_NEAR, FOG_FAR);
    this.worldGroup = named('River');
    this.sky = createSkyline();
    this.boat = named('Boat');
    this.world.createTransformEntity(this.worldGroup);
    this.world.createTransformEntity(this.sky);
    this.world.createTransformEntity(this.boat);
    const hemisphere = new HemisphereLight(0xd8e9f5, 0x6f7a4e, 1.75);
    this.world.createTransformEntity(hemisphere);
    const sun = new DirectionalLight(0xfff0d4, 2.3);
    sun.position.copy(SUN).multiplyScalar(50);
    this.worldGroup.add(sun, sun.target);

    this.hull = createCanoe(game.sim.boat.color);
    this.boatId = game.sim.boat.id;
    this.bilge = createBilge();
    this.legs = createAvatarLegs();
    this.legs.name = 'My Legs';
    this.boat.add(this.hull, createHullLid(), this.bilge, this.legs);
    this.ghost = createGhostCanoe();
    this.spray = createSprayDrops(DROPS);
    for (let i = 0; i < DROPS; i++) this.drops.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, size: 1 });
    this.worldGroup.add(this.ghost, this.spray);

    this.waterMaterial = createWaterMaterial(createWaterPattern(), {
      deep: 0x1d6f78,
      shallow: 0x5fae9c,
      sky: 0xbfe0ee,
      foam: 0xffffff,
      fog: FOG,
      fogNear: FOG_NEAR,
      fogFar: FOG_FAR,
      sun: SUN,
    });
    const self = this;
    (window as unknown as { __view: unknown }).__view = {
      get builtInMs() {
        return self.builtIn;
      },
      triangles: () => ({ scenery: this.scenery?.triangles ?? 0, water: this.water?.triangles ?? 0 }),
      world: this.worldGroup,
      boat: this.boat,
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    if (this.version !== game.riverVersion) this.rebuild();
    const { sim } = game;
    if (this.boatId !== sim.boat.id) {
      this.boatId = sim.boat.id;
      setCanoeColor(this.hull, sim.boat.color);
    }
    // The river, by the inverse of the canoe's place on it.
    const cos = Math.cos(sim.heading);
    const sin = Math.sin(sim.heading);
    const g = this.worldGroup;
    g.rotation.y = sim.heading;
    g.position.set(-(sim.x * cos + sim.z * sin), WATERLINE - sim.y, sim.x * sin - sim.z * cos);
    this.sky.rotation.y = sim.heading;
    this.boat.rotation.z = -tilt(sim.roll);
    this.boat.rotation.x = Math.max(-0.05, Math.min(0.05, sim.pitch));
    tiltRiders(this.boat);
    this.legs.position.z = SEAT_Z[game.mySeat];
    this.legs.visible = sim.overboard !== game.mySeat;
    this.waterMaterial.uniforms.uTime.value = sim.time;

    this.showBilge(sim.water / WATER_FULL);
    this.showGates();
    this.showPacks();
    this.showGhost();
    this.throwSpray(dt);
    splashes.count = 0;
  }

  private rebuild(): void {
    const from = performance.now();
    this.version = game.riverVersion;
    const { river } = game;
    this.scenery?.group.removeFromParent();
    this.scenery?.dispose();
    this.water?.group.removeFromParent();
    this.water?.dispose();
    this.scenery = createRiverScenery(river);
    this.water = createWaterSurface(river, this.waterMaterial);
    this.worldGroup.add(this.scenery.group, this.water.group);

    if (this.gates) {
      for (const mesh of [this.gates.bands, this.gates.whites]) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        (mesh.material as Material).dispose();
        mesh.dispose();
      }
    }
    const { gates, packs, lake } = river.spec;
    this.gates = createGatePoles(gates.length * 2, lake === true);
    gates.forEach((gate, i) => {
      for (const side of [0, 1]) {
        river.toWorld(gate.s, gate.n + (side ? 0.5 : -0.5) * gate.width, this.point);
        this.matrix.makeTranslation(this.point.x, river.elev[Math.round(gate.s)], this.point.z);
        this.gates!.bands.setMatrixAt(i * 2 + side, this.matrix);
        this.gates!.whites.setMatrixAt(i * 2 + side, this.matrix);
      }
    });
    this.gates.bands.instanceMatrix.needsUpdate = true;
    this.gates.whites.instanceMatrix.needsUpdate = true;
    this.gateState = '';
    this.worldGroup.add(this.gates.bands, this.gates.whites);
    for (const pack of this.packs) {
      pack.removeFromParent();
      pack.geometry.dispose();
    }
    this.packs = packs.map((p, i) => {
      const pack = createPack();
      river.toWorld(p.s, p.n, this.point);
      pack.position.set(this.point.x, 0, this.point.z);
      pack.rotation.set(0.35, i * 1.3, 0.25);
      this.worldGroup.add(pack);
      return pack;
    });
    // Compile what the new river needs now, in the dark, not when it first comes into view.
    this.world.renderer.compile(this.world.scene, this.camera);
    this.builtIn = performance.now() - from;
    console.info(`[River] built ${river.spec.name} in ${this.builtIn.toFixed(0)} ms`);
  }

  private showBilge(full: number): void {
    const b = this.bilge;
    b.visible = full > 0.015;
    if (!b.visible) return;
    const deep = Math.sqrt(full);
    b.position.y = 0.02 + 0.2 * deep;
    // Narrow in the bottom of the hull, wide as it rises.
    b.scale.x = 0.72 + 0.26 * deep;
    b.scale.z = 0.62 + 0.3 * deep;
    // It stays level as she tilts.
    b.rotation.z = -this.boat.rotation.z * 0.7;
  }

  private showGates(): void {
    const { run } = game;
    const gates = this.gates?.bands;
    if (!gates) return;
    let same = this.gateState.length === run.gates.length;
    for (let i = 0; same && i < run.gates.length; i++) same = this.gateState.charCodeAt(i) - 48 === run.gates[i];
    if (same) return;
    this.gateState = run.gates.join('');
    for (let i = 0; i < run.gates.length; i++) {
      this.tint.setHex(GATE_TINTS[run.gates[i]] ?? GATE_TINTS[0]);
      gates.setColorAt(i * 2, this.tint);
      gates.setColorAt(i * 2 + 1, this.tint);
    }
    if (gates.instanceColor) gates.instanceColor.needsUpdate = true;
  }

  private showPacks(): void {
    const { run, river, sim } = game;
    for (let i = 0; i < this.packs.length; i++) {
      const pack = this.packs[i];
      pack.visible = run.packs[i] === PACK_AFLOAT;
      if (!pack.visible) continue;
      const spec = river.spec.packs[i];
      river.sampleAt(spec.s, spec.n, this.sample);
      pack.position.y = this.sample.y - 0.08 + 0.03 * Math.sin(sim.time * 1.7 + i);
    }
  }

  private showGhost(): void {
    const { run, best, river, sim } = game;
    const ghost = this.ghost;
    ghost.visible = run.phase === 'running' && best !== null && ghostAt(best.ghost, run.clock, this.at);
    if (!ghost.visible) return;
    // In each other's way she would only be a muddle: fade out close by.
    const dx = this.at.x - sim.x;
    const dz = this.at.z - sim.z;
    const near = Math.sqrt(dx * dx + dz * dz);
    if (near < 2.5) {
      ghost.visible = false;
      return;
    }
    river.sample(this.at.x, this.at.z, -1, this.sample);
    ghost.position.set(this.at.x, this.sample.y - WATERLINE, this.at.z);
    ghost.rotation.y = -this.at.heading;
  }

  /** Drops off the blades, the rocks she hits, waves over the bow, and splashes others ask for. */
  private throwSpray(dt: number): void {
    const { sim, run } = game;
    for (const seat of SEATS) {
      const b = sim.crew[seat].blade;
      if (b.caught) this.splash(b.x, b.z, 5, 0.9);
      else if (b.left) this.splash(b.x, b.z, 4, 0.7);
      else if (b.under > 0 && b.strength > 0.45) this.sprayIn -= dt * 3;
    }
    if (sim.happened.hit > 0.6 && run.phase !== 'capsized') {
      const z = sim.happened.hitAt;
      this.splash(hullHalfWidth(z) * (sim.slipX > 0 ? 1 : -1), z, Math.min(16, 4 + sim.happened.hit * 5), 1.5);
    }
    // Rough water slaps the bow.
    this.sprayIn -= dt * (sim.here.rough + sim.here.hole) * (0.5 + sim.speed * 0.6);
    if (this.sprayIn < 0) {
      this.sprayIn = 0.25;
      if (sim.here.rough + sim.here.hole > 0.25) this.splash(Math.random() < 0.5 ? -0.28 : 0.28, -2.1, 7, 1.5);
    }
    for (let i = 0; i < splashes.count; i++) {
      const s = splashes.list[i];
      this.splash(s.x, s.z, 4 + Math.round(s.size * 10), 0.8 + s.size);
    }
    let shown = 0;
    this.turn.identity();
    for (let i = 0; i < DROPS; i++) {
      const d = this.drops[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      d.vy -= GRAVITY * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.life <= 0) continue;
      this.place.set(d.x, d.y, d.z);
      this.size.setScalar(d.size * Math.min(1, d.life * 5));
      this.matrix.compose(this.place, this.turn, this.size);
      this.spray.setMatrixAt(shown++, this.matrix);
    }
    this.spray.count = shown;
    if (shown > 0) this.spray.instanceMatrix.needsUpdate = true;
  }

  /** `count` drops from a canoe-space point on the water, left behind on the river as she moves on. */
  private splash(lx: number, lz: number, count: number, force: number): void {
    const { sim } = game;
    sim.toWorld(lx, lz, this.point);
    for (let i = 0; i < count; i++) {
      const d = this.drops[this.nextDrop];
      this.nextDrop = (this.nextDrop + 1) % DROPS;
      const a = Math.random() * Math.PI * 2;
      const out = (0.25 + Math.random() * 0.7) * force;
      d.x = this.point.x + Math.cos(a) * 0.08;
      d.y = sim.y + 0.03;
      d.z = this.point.z + Math.sin(a) * 0.08;
      d.vx = sim.here.vx + Math.cos(a) * out;
      d.vz = sim.here.vz + Math.sin(a) * out;
      d.vy = (0.9 + Math.random() * 1.1) * force;
      d.life = 0.35 + Math.random() * 0.35;
      d.size = 0.5 + Math.random() * 1.1;
    }
  }
}

function named(name: string): Group {
  const group = new Group();
  group.name = name;
  return group;
}
