import { createSystem, Group, Mesh, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { crewSeat, game } from '../game-state.js';
import { createBailer, createPack } from '../scene-assets/canoe.scene-asset.js';
import { SWIM_EYE, SWIM_OUT } from '../scene-assets/avatar.scene-asset.js';
import { BailerGuard, bailerHome } from '../sim/bailer.js';
import { hullHalfWidth, SEAT_Z, type Seat, SEATS, WATERLINE } from '../sim/canoe.js';
import { FIST_AXIS } from '../sim/fist.js';
import { frameDelta } from '../sim/frame-clock.js';
import { PACK_ABOARD, PACK_AFLOAT, PACK_REACH } from '../sim/run.js';
import { grip, handUse } from './grip-system.js';
import { HoldKind, lockResolvers } from './hand-lock.js';
import { buzz } from './haptics.js';
import { netLink } from './net-system.js';
import { fistOf, paddling } from './paddle-system.js';
import { addRider, type Rider } from './riders.js';
import { askRun } from './run-system.js';
import { splashAt } from './splash.js';

const SIDES = ['left', 'right'] as const;
/** What a bailer lifts at a time, litres. */
export const BAILER_LITRES = 8;
/** How near a hand must be to take the bailer: further when there is water to bail, m. */
const BAILER_REACH = 0.3;
const BAILER_REACH_DRY = 0.14;
/** How near a hand must be to the swimmer to take hold of them, m. */
const MATE_REACH = 0.6;
/** The keyboard's scoops, s. */
const SCOOP_SECONDS = 1.25;
/** A blade this near a floating bag hooks it in, m. */
const HOOK_REACH = 0.42;
const HOOK_REACH_FLAT = 1.7;

/**
 * The jobs in the canoe besides paddling: bailing, fishing floating bags
 * out of the river, and hauling a swimmer back in. Runs before PaddleSystem,
 * so a hand that takes one of these isn't given the paddle.
 */
export class AboardSystem extends createSystem({}) {
  private bailers!: Record<Seat, Mesh>;
  private lashed: Mesh[] = [];
  /** Whether each bailer hangs in the canoe, and so moves with her. */
  private riders!: Record<Seat, Rider>;
  private hold!: Group;
  private holder: 'left' | 'right' | null = null;
  private full = false;
  private readonly fist = new Vector3();
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();
  private readonly home = new Vector3();
  private readonly point = { x: 0, z: 0 };
  /** Keeps each bailer out of the canoe's sides while it is carried, and which hand carries it. */
  private readonly guards: Record<Seat, BailerGuard> = { bow: new BailerGuard(), stern: new BailerGuard() };
  private readonly carried: Record<Seat, 'left' | 'right' | null> = { bow: null, stern: null };
  private readonly upright = new Vector3();
  private scoop = 0;
  private asked = -1;
  private askedAt = 0;
  private bails = 0;

  init(): void {
    this.bailers = { bow: createBailer(), stern: createBailer() };
    this.riders = { bow: addRider(this.bailers.bow), stern: addRider(this.bailers.stern) };
    this.hold = new Group();
    addRider(this.hold);
    this.hold.name = 'Lashed Bags';
    for (const seat of SEATS) this.world.createTransformEntity(this.bailers[seat]);
    this.world.createTransformEntity(this.hold);
    // Up to six bags lie amidships between the paddlers.
    for (let i = 0; i < 6; i++) {
      const pack = createPack();
      pack.rotation.set(0, i * 1.1, Math.PI / 2);
      pack.position.set(i % 2 ? 0.34 : 0.05, 0.16 + (i > 3 ? 0.2 : 0), -0.4 + (i % 4) * 0.27);
      pack.scale.setScalar(0.8);
      pack.visible = false;
      this.hold.add(pack);
      this.lashed.push(pack);
    }
    // The glove goes where the bailer does, turned as the hand is.
    lockResolvers.set(HoldKind.Bailer, (hand, point, axis) => {
      const seat = Math.abs(hand.z - SEAT_Z.bow) < Math.abs(hand.z - SEAT_Z.stern) ? 'bow' : 'stern';
      const { position, quaternion } = this.bailers[seat];
      point.copy(this.carried[seat] ? position : hand);
      axis.set(FIST_AXIS[0] * (this.carried[seat] === 'left' ? -1 : 1), FIST_AXIS[1], FIST_AXIS[2]).applyQuaternion(quaternion);
    });
    this.cleanupFuncs.push(() => lockResolvers.delete(HoldKind.Bailer));
    (window as unknown as { __aboard: unknown }).__aboard = {
      bailer: () => this.bailers[game.mySeat].position.toArray(),
      mesh: () => this.bailers[game.mySeat],
      holder: () => this.holder,
      full: () => this.full,
      bails: () => this.bails,
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    const { run } = game;
    const mine = game.mySeat;
    const theirs = crewSeat();
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    paddling.hauling = false;
    if (immersive && !paddling.scripted) this.byHand(mine, theirs, dt);
    else this.byKey(mine, theirs, dt);
    this.hook(mine, immersive);
    this.placeCrewBailer(theirs, dt);
    let n = 0;
    for (let i = 0; i < run.packs.length; i++) if (run.packs[i] === PACK_ABOARD) n++;
    for (let i = 0; i < this.lashed.length; i++) this.lashed[i].visible = i < n;
    // Level: RiverViewSystem tilts it with the hull.
    this.hold.quaternion.identity();
  }

  private byHand(mine: Seat, theirs: Seat, dt: number): void {
    const { sim } = game;
    // Where it was last drawn, moving with the canoe.
    this.home.copy(this.bailers[mine].position);
    for (const side of SIDES) {
      const g = grip[side];
      const space = this.player.gripSpaces[side];
      space.updateWorldMatrix(true, false);
      space.matrixWorld.decompose(this.pos, this.quat, this.scale);
      fistOf(this.pos, this.quat, side, this.fist);
      if (this.holder === side) {
        if (!g.pressed) {
          this.holder = null;
          this.full = false;
          handUse[side] = null;
        } else {
          this.carry(mine, side, dt);
          if (this.guards[mine].met) buzz(this.input.xr.gamepads[side]?.gamepad, side, 0.25, 30);
          this.work(mine, side);
        }
        continue;
      }
      if (handUse[side] === 'mate') {
        if (g.pressed && sim.overboard === theirs) paddling.hauling = true;
        else handUse[side] = null;
        continue;
      }
      if (handUse[side] !== null || !g.pressed || sim.overboard === mine) continue;
      if (sim.overboard === theirs && this.nearSwimmer(theirs)) {
        handUse[side] = 'mate';
        paddling.hauling = true;
        buzz(this.input.xr.gamepads[side]?.gamepad, side, 0.6, 60);
        continue;
      }
      if (this.reachPack(this.fist.x, this.fist.y, this.fist.z, PACK_REACH)) {
        buzz(this.input.xr.gamepads[side]?.gamepad, side, 0.6, 80);
        continue;
      }
      if (g.down && this.holder === null && this.fist.distanceTo(this.home) < (sim.water > 4 ? BAILER_REACH : BAILER_REACH_DRY)) {
        this.holder = side;
        this.full = false;
        handUse[side] = 'bailer';
      }
    }
    if (this.holder === null) this.hang(mine);
  }

  /** The bailer in a hand: it fills low in the boat and empties over the side, or turned over. Where the jug is counts, not a hand gone through the hull. */
  private work(seat: Seat, side: 'left' | 'right'): void {
    const { sim } = game;
    const p = this.guards[seat].at;
    const inside = Math.abs(p.x) < hullHalfWidth(p.z);
    if (!this.full) {
      if (inside && p.y < 0.44 && sim.water > 1) {
        this.full = true;
        buzz(this.input.xr.gamepads[side]?.gamepad, side, 0.35, 70);
      }
      return;
    }
    // Which way up it is: its own +Y, in the canoe.
    const up = 1 - 2 * (this.quat.x * this.quat.x + this.quat.z * this.quat.z);
    if (!inside || up < 0.1) {
      this.full = false;
      if (!inside) this.empty(p.x, p.z);
    }
  }

  private empty(x: number, z: number): void {
    this.bails++;
    askRun('bail', BAILER_LITRES);
    if (!netLink.isHost) game.sim.water = Math.max(0, game.sim.water - BAILER_LITRES);
    splashAt(x, z, 0.5);
  }

  private nearSwimmer(seat: Seat): boolean {
    const side = game.sim.overboardSide;
    const f = this.fist;
    const z = SEAT_Z[seat];
    // Their raised hand, or their head: a paddler can't reach the other seat, so along the boat counts for less.
    const dx = f.x - side * (SWIM_OUT - 0.25);
    const dy = f.y - SWIM_EYE;
    const dz = (f.z - z) * 0.3;
    return dx * dx + dy * dy + dz * dz < MATE_REACH * MATE_REACH;
  }

  private byKey(mine: Seat, theirs: Seat, dt: number): void {
    const { sim } = game;
    if (this.holder) {
      handUse[this.holder] = null;
      this.holder = null;
    }
    const chore = paddling.keys.chore;
    if (chore === 'haul' && sim.overboard === theirs) paddling.hauling = true;
    if (chore === 'bail') {
      this.scoop += dt;
      if (this.scoop > SCOOP_SECONDS) {
        this.scoop -= SCOOP_SECONDS;
        if (sim.water > 0) this.empty(mine === 'bow' ? 0.7 : -0.7, SEAT_Z[mine] - 0.4);
      }
      this.inHand(mine, paddling.pose?.holds ?? 0, true, dt);
    } else {
      this.scoop = 0;
      this.hang(mine);
    }
  }

  /** A paddle blade beside a bag hooks it in; the keyboard's F reaches further. */
  private hook(mine: Seat, immersive: boolean): void {
    const blade = game.sim.crew[mine].blade;
    if (blade.under > 0 && this.reachPack(blade.x, WATERLINE + 0.2, blade.z, HOOK_REACH)) return;
    if (!immersive && paddling.keys.chore === 'haul') this.reachPack(0, WATERLINE + 0.2, SEAT_Z[mine], HOOK_REACH_FLAT);
  }

  private reachPack(x: number, y: number, z: number, reach: number): boolean {
    const { river, run, sim } = game;
    const list = river.spec.packs;
    for (let i = 0; i < list.length; i++) {
      if (run.packs[i] !== PACK_AFLOAT) continue;
      river.toWorld(list[i].s, list[i].n, this.point);
      sim.toCanoe(this.point.x, this.point.z, this.point);
      const dx = this.point.x - x;
      const dy = WATERLINE + 0.2 - y;
      const dz = this.point.z - z;
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
      const now = performance.now();
      if (this.asked !== i || now - this.askedAt > 800) {
        this.asked = i;
        this.askedAt = now;
        askRun('pack', i);
        splashAt(this.point.x, this.point.z, 0.7);
      }
      return true;
    }
    return false;
  }

  private hang(seat: Seat): void {
    const bailer = this.bailers[seat];
    this.carried[seat] = null;
    this.riders[seat].aboard = true;
    bailerHome(seat, bailer.position);
    bailer.quaternion.identity();
  }

  /** The crewmate's bailer: in the hand they hold it with, or hung up. */
  private placeCrewBailer(seat: Seat, dt: number): void {
    if (netLink.crewDrawn) this.inHand(seat, netLink.remote.holds, false, dt);
    else this.hang(seat);
  }

  private inHand(seat: Seat, holds: number, mine: boolean, dt: number): void {
    const side = (holds & 15) === HoldKind.Bailer ? 'left' : holds >> 4 === HoldKind.Bailer ? 'right' : null;
    const pose = mine ? paddling.pose : netLink.remote;
    if (side === null || !pose) {
      this.hang(seat);
      return;
    }
    const p = pose[side];
    this.pos.set(p.px, p.py, p.pz);
    this.quat.set(p.qx, p.qy, p.qz, p.qw);
    fistOf(this.pos, this.quat, side, this.fist);
    this.carry(seat, side, dt);
  }

  /** A bailer goes with the fist at `fist`, turned by `quat`, as far as the canoe lets it. */
  private carry(seat: Seat, side: 'left' | 'right', dt: number): void {
    const guard = this.guards[seat];
    const { position, quaternion } = this.bailers[seat];
    if (this.carried[seat] !== side) guard.take(this.fist);
    this.carried[seat] = side;
    this.riders[seat].aboard = false;
    guard.update(this.fist, this.upright.set(0, 1, 0).applyQuaternion(this.quat), dt);
    position.set(guard.at.x, guard.at.y, guard.at.z);
    quaternion.copy(this.quat);
  }
}

/** The hull is seen to lean a few degrees at most, however far over she is: the horizon stays level. */
export function tilt(roll: number): number {
  return ((5 * Math.PI) / 180) * Math.tanh(roll / 0.15);
}
