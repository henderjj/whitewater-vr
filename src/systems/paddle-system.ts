import { createSystem, InputComponent, Matrix4, Mesh, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { crewSeat, crewWork, game } from '../game-state.js';
import { decodePaddle, encodePaddle, PADDLE_PACKET_BYTES, type PaddlePacket } from '../net/boat-codec.js';
import { type AvatarPose, PacketType, type PoseSample } from '../net/pose-codec.js';
import { createPaddleMesh } from '../scene-assets/canoe.scene-asset.js';
import { SWIM_EYE, SWIM_OUT } from '../scene-assets/avatar.scene-asset.js';
import { settings } from '../settings.js';
import { HEAD_AHEAD, restingShoulder, shoulderAt } from '../sim/body.js';
import { SEAT_EYE, SEAT_Z, type Seat, SEATS } from '../sim/canoe.js';
import { FIST_AXIS, FIST_CENTRE, FIST_FORWARD } from '../sim/fist.js';
import { frameDelta } from '../sim/frame-clock.js';
import { UNSEEN_HOLD } from '../sim/hand-grip.js';
import { createPaddle, PADDLE_LENGTH, PaddleHands, type PaddleState, type Side, stowPaddle, type Vec3 } from '../sim/paddle.js';
import { type Guidance, wrapAngle } from '../sim/mate-aim.js';
import { ComputerPaddler } from '../sim/paddler-ai.js';
import { type ScriptKind, StrokeArm } from '../sim/stroke-script.js';
import { forcedRelease, grip, handUse } from './grip-system.js';
import { HoldKind, lockResolvers } from './hand-lock.js';
import { buzz } from './haptics.js';
import { FLAG_LEFT_TRACKED, FLAG_RIGHT_TRACKED, netLink } from './net-system.js';
import { addRider, type Rider } from './riders.js';

const SIDES = ['left', 'right'] as const;
const SEND_HZ = 45;
/** A crewmate's paddle is taken as let go after this long without a packet, or three of their packet gaps, whichever is longer, ms. */
const STALE_MS = 350;
const STALE_MOST_MS = 2000;
const BUZZ_MS = 45;
/** A drawn paddle stops at a rock or a bank: how far it may be moved and tipped back from where the hands have it, m at the blade. */
const STOP_MOVE = 0.1;
const STOP_TIP = 0.12;
/** The pitch of a scripted glove, so its cuff lies level. */
const GLOVE_PITCH = 0.9;

/** What a scripted paddler is doing with their hands besides paddling. */
export type Chore = '' | 'bail' | 'haul' | 'swim';

/** This player's paddling, for the systems that draw, sound and test it. */
export const paddling = {
  /** The keyboard (or a test) is working this player's hands. */
  scripted: false,
  /** What the keyboard asks for; tests may set it too. */
  keys: { kind: 'rest' as ScriptKind, side: 'right' as Side, lean: 0, chore: '' as Chore },
  /** Test: work the hands by script even in VR. */
  force: false,
  /** This player is pulling the swimmer in, or bailing by script (AboardSystem). */
  hauling: false,
  /** Both paddles as drawn. */
  drawn: { bow: createPaddle('bow'), stern: createPaddle('stern') } as Record<Seat, PaddleState>,
  /** Seconds since the start, for scripted chores. */
  time: 0,
  /** The computer paddler's chore, when there is one. */
  computerChore: '' as Chore,
  /** The flat page's camera is behind the canoe, so where it points says nothing about where to go (SeatSystem). */
  outside: false,
  /** Test: a push of the thumbstick, -1 (left) to 1 (right). */
  stick: 0,
  /** Each paddle has just met the canoe's side, as drawn. */
  tapped: { bow: false, stern: false } as Record<Seat, boolean>,
  /** Where this player's scripted hands are, for drawing them on the flat page. */
  pose: null as AvatarPose | null,
};

/**
 * Both paddles. This player's is worked out from their two hands (grip
 * squeezed on it), or from the keyboard on a flat page; the crewmate's
 * comes from their packets, or from the computer paddler when solo. Each
 * goes into the shared simulation, which RunSystem then moves on, and is
 * drawn as one rigid paddle with the gloves locked to it (docs/paddling.md).
 */
/** A shaft pointing down less than this, as a sine, is carried rather than paddled with. */
const LEVEL = -0.4;

export class PaddleSystem extends createSystem({}) {
  private readonly hands: Record<Seat, PaddleHands> = { bow: new PaddleHands(), stern: new PaddleHands() };
  private readonly keyArms: Record<Seat, StrokeArm> = { bow: new StrokeArm('bow'), stern: new StrokeArm('stern') };
  private readonly computers: Record<Seat, ComputerPaddler> = { bow: new ComputerPaddler('bow'), stern: new ComputerPaddler('stern') };
  private meshes!: Record<Seat, Mesh>;
  /** Whether each paddle is clipped to the canoe, and so moves with her. */
  private riders!: Record<Seat, Rider>;
  /** Which way each blade's wide edge lies. */
  private readonly wide: Record<Seat, Vector3> = { bow: new Vector3(1, 0, 0), stern: new Vector3(1, 0, 0) };
  /** Whose real hands say how the blade is turned; null when it is stowed or worked by script. */
  private readonly turned: Record<Seat, PaddleHands | null> = { bow: null, stern: null };
  private readonly fists = { left: new Vector3(), right: new Vector3() };
  private readonly turns = { left: new Quaternion(), right: new Quaternion() };
  private readonly holding = { left: false, right: false };
  private readonly toggled = { left: false, right: false };
  /** Hands still squeezing since they held something else (the bailer, the crewmate): that squeeze doesn't go on to take the paddle. */
  private readonly spent = { left: false, right: false };
  private readonly changesFelt: Record<Seat, number> = { bow: 0, stern: 0 };
  private readonly remote = { paddle: createPaddle('stern'), info: newInfo(), at: Number.NEGATIVE_INFINITY, gap: 1000 / SEND_HZ };
  private readonly incoming = newInfo();
  private readonly drawHands = new PaddleHands();
  private readonly drawFists = { left: new Vector3(), right: new Vector3() };
  private readonly drawTurns = { left: new Quaternion(), right: new Quaternion() };
  private readonly info = newInfo();
  private readonly buffer = new ArrayBuffer(PADDLE_PACKET_BYTES);
  private sinceSent = 0;
  private sinceBuzz = 0;
  /** How far each drawn paddle is held back by something solid. */
  private readonly back: Record<Seat, Vector3> = { bow: new Vector3(), stern: new Vector3() };
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();
  private readonly pos = new Vector3();
  private readonly target = new Vector3();
  private readonly up = new Vector3();
  private readonly face = new Vector3();
  private readonly gaze = new Vector3();
  private readonly basis = new Matrix4();
  private readonly fistBasis = new Matrix4();
  private readonly shoulder = new Vector3();
  /** The hand that `wide` last pointed along the thumb of, for scripted hands. */
  private readonly thumbOf: Record<Seat, Side> = { bow: 'left', stern: 'left' };
  private received = 0;
  private localPose: AvatarPose | null = null;

  init(): void {
    this.meshes = { bow: createPaddleMesh(0xe0642d), stern: createPaddleMesh(0x2f8f86) };
    for (const seat of SEATS) this.world.createTransformEntity(this.meshes[seat]);
    this.riders = { bow: addRider(this.meshes.bow), stern: addRider(this.meshes.stern) };
    netLink.handlers.set(PacketType.Paddle, (view) => this.onPacket(view));
    netLink.puppet = (out) => this.puppet(out);
    lockResolvers.set(HoldKind.PaddleTop, (hand, point, axis, palm) => {
      const seat = this.nearest(hand);
      const p = paddling.drawn[seat];
      point.set(p.grip.x, p.grip.y, p.grip.z);
      axis.copy(this.wide[seat]);
      palm.set(p.dir.x, p.dir.y, p.dir.z);
    });
    // At its own place on the shaft, wherever along it the real hand has strayed.
    lockResolvers.set(HoldKind.PaddleLow, (hand, point, axis) => {
      const p = paddling.drawn[this.nearest(hand)];
      axis.set(p.dir.x, p.dir.y, p.dir.z);
      point.set(p.grip.x, p.grip.y, p.grip.z).addScaledVector(axis, p.spread);
    });
    this.drawHands.told = true;
    const onKey = (event: KeyboardEvent) => this.onKey(event);
    const onBlur = () => this.pressed.clear();
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    this.cleanupFuncs.push(() => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
      netLink.handlers.delete(PacketType.Paddle);
      netLink.puppet = null;
      netLink.script = null;
      lockResolvers.delete(HoldKind.PaddleTop);
      lockResolvers.delete(HoldKind.PaddleLow);
    });
    (window as unknown as { __paddle: unknown }).__paddle = {
      state: paddling,
      /** Paddle by script: a kind of stroke and a side, or null to stop. */
      stroke: (kind: ScriptKind | null, side: Side = 'right', lean = 0) => {
        paddling.force = kind !== null;
        paddling.keys.kind = kind ?? 'rest';
        paddling.keys.side = side;
        paddling.keys.lean = lean;
        this.testing = kind !== null;
      },
      chore: (chore: Chore) => {
        paddling.keys.chore = chore;
        this.testing = chore !== '' || paddling.force;
      },
      blade: (seat: Seat) => {
        const b = game.sim.crew[seat].blade;
        return {
          kind: b.kind,
          under: b.under,
          strength: b.strength,
          bite: b.bite,
          strokes: b.strokes,
          x: b.x,
          z: b.z,
          shove: b.shove,
          into: b.into,
        };
      },
      paddle: (seat: Seat) => JSON.parse(JSON.stringify(paddling.drawn[seat])) as PaddleState,
      /** Which hand has the T-grip. */
      top: (seat: Seat) => (this.turned[seat] ?? this.hands[seat]).top,
      /** Which side of the hull this player's blade is on, and whether it is against it. */
      hull: () => ({ where: this.hands[game.mySeat].guard.where, touching: this.hands[game.mySeat].guard.touching }),
      mesh: (seat: Seat) => this.meshes[seat],
      /** Along the T-grip and across the blade, as drawn. */
      wide: (seat: Seat) => this.wide[seat].toArray(),
      computer: () => ({
        kind: this.computers[crewSeat()].arm.kind,
        side: this.computers[crewSeat()].arm.side,
        chore: paddling.computerChore,
        /** How far off the bow it is aiming, right positive, rad. */
        aim: wrapAngle(this.computers[crewSeat()].aim.heading - game.sim.heading),
      }),
      /** Push a thumbstick, -1 (left) to 1 (right); 0 lets go. */
      stick: (x: number) => {
        paddling.stick = x;
      },
      get received() {
        return self.received;
      },
    };
    const self = this;
  }

  /** Keys held down, on the flat page. */
  private readonly pressed = new Set<string>();
  private testing = false;

  private onKey(event: KeyboardEvent): void {
    if ((event.target as Element | null)?.closest?.('input, textarea, select') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.type === 'keydown') this.pressed.add(event.code);
    else this.pressed.delete(event.code);
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
  }

  /** The keyboard as strokes: A and D paddle on each side, S with them backwards, Q/E draw, Z/C pry, R and T rudder, Space brakes. */
  private readKeys(): void {
    if (this.testing) return;
    const has = this.pressed;
    const k = paddling.keys;
    const back = has.has('KeyS');
    k.kind = 'rest';
    if (has.has('KeyA')) stroke(k, back ? 'back' : 'forward', 'left');
    else if (has.has('KeyD')) stroke(k, back ? 'back' : 'forward', 'right');
    else if (has.has('KeyQ')) stroke(k, 'draw', 'left');
    else if (has.has('KeyE')) stroke(k, 'draw', 'right');
    else if (has.has('KeyZ')) stroke(k, 'pry', 'left');
    else if (has.has('KeyC')) stroke(k, 'pry', 'right');
    else if (has.has('KeyR')) stroke(k, 'rudder', 'left');
    else if (has.has('KeyT')) stroke(k, 'rudder', 'right');
    else if (has.has('KeyW')) stroke(k, 'forward', k.side);
    else if (back) stroke(k, 'back', k.side);
    else if (has.has('Space')) stroke(k, 'hold', k.side);
    k.lean = (has.has('ArrowRight') ? 0.28 : 0) - (has.has('ArrowLeft') ? 0.28 : 0);
    k.chore = has.has('KeyB') ? 'bail' : has.has('KeyF') ? 'haul' : '';
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    paddling.time += dt;
    const { sim } = game;
    const mine = game.mySeat;
    const theirs = crewSeat();
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    paddling.scripted = settings.bot || paddling.force || !immersive;
    if (paddling.scripted) this.script(mine, dt);
    else this.track(mine, dt);
    if (netLink.connected) this.fromPackets(theirs, dt);
    else this.compute(theirs, dt);
    crewWork.hauling = paddling.hauling || crewWork.hauling;

    this.stopAtSolid('bow', dt);
    this.stopAtSolid('stern', dt);
    this.drawPaddle('bow', dt, sim.crew.bow.blade.kind);
    this.drawPaddle('stern', dt, sim.crew.stern.blade.kind);
    this.feel(mine, immersive, dt);
    if (netLink.connected) this.send(mine, dt);
  }

  // --- This player ---

  /** Real hands on the paddle. */
  private track(seat: Seat, dt: number): void {
    const me = game.sim.crew[seat];
    paddling.pose = null;
    netLink.script = null;
    this.player.head.getWorldPosition(this.pos);
    me.lean = this.pos.x;
    const swimming = game.sim.overboard === seat;
    const hands = this.hands[seat];
    for (const side of SIDES) {
      const g = grip[side];
      const use = handUse[side];
      const free = use === null || use === 'paddle-top' || use === 'paddle-low';
      this.spent[side] = !free || (this.spent[side] && g.pressed);
      if (settings.grip === 'toggle') {
        if (!free || forcedRelease[side] || swimming || g.unseen > UNSEEN_HOLD) this.toggled[side] = false;
        else if (g.down) this.toggled[side] = !this.toggled[side];
        this.holding[side] = this.toggled[side];
      } else {
        this.holding[side] = g.pressed && free && !swimming && !this.spent[side];
      }
      hands.unseen[side] = this.holding[side] && g.unseen > 0;
      if (this.holding[side] && !hands.unseen[side]) {
        const space = this.player.gripSpaces[side];
        space.updateWorldMatrix(true, false);
        space.matrixWorld.decompose(this.pos, this.quat, this.scale);
        fistOf(this.pos, this.quat, side, this.fists[side]);
        this.turns[side].copy(this.quat);
      }
    }
    const left = this.holding.left && !hands.unseen.left;
    const right = this.holding.right && !hands.unseen.right;
    const { fists, turns } = this;
    hands.update(me.paddle, left ? fists.left : null, right ? fists.right : null, seat, dt, turns.left, turns.right);
    if (hands.changes !== this.changesFelt[seat]) {
      // The paddle has turned round in the hands: say so.
      this.changesFelt[seat] = hands.changes;
      for (const side of SIDES) buzz(this.input.xr.gamepads[side]?.gamepad, side, 0.6, 60);
    }
    me.paddle.angled = me.paddle.held && settings.blade === 'real';
    this.turned[seat] = hands;
    paddling.tapped[seat] = hands.guard.met;
    for (const side of SIDES) {
      if (this.holding[side]) handUse[side] = hands.top === side ? 'paddle-top' : 'paddle-low';
      else if (handUse[side] === 'paddle-top' || handUse[side] === 'paddle-low') handUse[side] = null;
    }
    copyPaddle(me.paddle, paddling.drawn[seat]);
  }

  /** The keyboard, a test, or (on the practice crewmate's page) the computer paddler in this player's seat. */
  private script(seat: Seat, dt: number): void {
    const { sim } = game;
    const me = sim.crew[seat];
    const k = paddling.keys;
    let arm: StrokeArm;
    let chore: Chore = k.chore;
    if (settings.bot) {
      const computer = this.computers[seat];
      this.guideByMate(computer.guide);
      computer.update(sim, dt);
      arm = computer.arm;
      me.lean = computer.lean;
      chore = choreOf(computer);
      k.chore = chore;
    } else {
      this.readKeys();
      arm = this.keyArms[seat];
      arm.kind = chore ? 'rest' : k.kind;
      arm.side = k.side;
      // Eased, as a body would.
      me.lean += (k.lean - me.lean) * Math.min(1, dt * 5);
      arm.update(dt, me.lean);
      chore = k.chore;
    }
    if (sim.overboard === seat) chore = 'swim';
    this.takeArm(seat, arm, chore !== '', dt);
    this.scriptArm = arm;
    this.scriptChore = chore;
    netLink.script = this.sendScript;
    this.localPose ??= createPose();
    this.scriptLook = settings.bot ? this.computers[seat].look : 0;
    this.fillPose(this.localPose, seat, arm, me.lean, chore, this.scriptLook);
    paddling.pose = this.localPose;
  }

  private scriptArm: StrokeArm = this.keyArms.bow;
  private scriptChore: Chore = '';
  private scriptLook = 0;
  private readonly sendScript = (out: AvatarPose): void => {
    const seat = game.mySeat;
    this.fillPose(out, seat, this.scriptArm, game.sim.crew[seat].lean, this.scriptChore, this.scriptLook);
    if (!settings.bot) {
      // Look where the player's camera does.
      this.camera.getWorldQuaternion(this.quat);
      out.head.qx = this.quat.x;
      out.head.qy = this.quat.y;
      out.head.qz = this.quat.z;
      out.head.qw = this.quat.w;
    }
  };

  private takeArm(seat: Seat, arm: StrokeArm, busy: boolean, dt: number): void {
    const paddle = game.sim.crew[seat].paddle;
    const { top, low } = arm;
    const left = arm.topHand === 'left' ? top : low;
    const right = arm.topHand === 'left' ? low : top;
    this.turned[seat] = null;
    this.hands[seat].top = arm.topHand;
    this.hands[seat].unseen.left = this.hands[seat].unseen.right = false;
    this.hands[seat].update(paddle, busy ? null : left, busy ? null : right, seat, dt);
    paddle.angled = false;
    const drawn = paddling.drawn[seat];
    copyPaddle(paddle, drawn);
    const { guard } = this.hands[seat];
    if (drawn.held) guard.update(drawn, dt);
    paddling.tapped[seat] = drawn.held && guard.met;
  }

  // --- The crewmate ---

  /** Solo: the computer paddler. */
  private compute(seat: Seat, dt: number): void {
    const { sim } = game;
    const computer = this.computers[seat];
    this.guideByPlayer(computer.guide);
    computer.update(sim, dt);
    sim.crew[seat].lean = computer.lean;
    const chore = sim.overboard === seat ? 'swim' : choreOf(computer);
    paddling.computerChore = chore;
    crewWork.bailing = chore === 'bail';
    crewWork.hauling = chore === 'haul';
    this.takeArm(seat, computer.arm, chore !== '', dt);
  }

  /** Solo: this player's head and thumbsticks (or the comma and full stop keys) tell the computer paddler where to go. */
  private guideByPlayer(g: Guidance): void {
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    (immersive ? this.player.head : this.camera).getWorldQuaternion(this.quat);
    this.readLook(g);
    g.by = settings.mate;
    if (paddling.outside) g.yaw = Number.NaN;
    let stick = paddling.stick || (this.pressed.has('Period') ? 1 : 0) - (this.pressed.has('Comma') ? 1 : 0);
    if (immersive) {
      for (const side of SIDES) {
        const x = this.input.xr.gamepads[side]?.getAxesValues(InputComponent.Thumbstick)?.x ?? 0;
        if (Math.abs(x) > Math.abs(stick)) stick = x;
      }
    }
    g.stick = stick;
  }

  /** The practice crewmate goes where the player it paddles with looks; their thumbsticks aren't sent. */
  private guideByMate(g: Guidance): void {
    g.stick = 0;
    if (!netLink.haveRemote) {
      g.yaw = Number.NaN;
      return;
    }
    const { head } = netLink.remote;
    this.quat.set(head.qx, head.qy, head.qz, head.qw);
    this.readLook(g);
  }

  /** Which way a head turned by `this.quat` faces. The canoe never turns in this space, so that is from the bow. */
  private readLook(g: Guidance): void {
    const { gaze } = this;
    gaze.set(0, 0, -1).applyQuaternion(this.quat);
    g.yaw = Math.atan2(gaze.x, -gaze.z);
    g.pitch = Math.asin(Math.max(-1, Math.min(1, gaze.y)));
  }

  private puppet(out: AvatarPose): void {
    const seat = crewSeat();
    const computer = this.computers[seat];
    this.fillPose(out, seat, computer.arm, game.sim.crew[seat].lean, paddling.computerChore, computer.look);
  }

  /** A crewmate's paddle: their packets push the canoe; what is drawn follows their drawn hands. */
  private fromPackets(seat: Seat, dt: number): void {
    const crew = game.sim.crew[seat];
    const r = this.remote;
    const stale = Math.min(STALE_MOST_MS, Math.max(STALE_MS, r.gap * 3));
    const fresh = performance.now() - r.at < stale && r.info.gen === (game.gen & 255);
    crewWork.bailing = false;
    crewWork.hauling = fresh && r.info.hauling;
    paddling.computerChore = '';
    if (fresh) {
      copyPaddle(r.paddle, crew.paddle);
      crew.lean = r.info.lean;
    } else {
      stowPaddle(crew.paddle, seat);
      crew.lean = 0;
    }
    const drawn = paddling.drawn[seat];
    paddling.tapped[seat] = false;
    if (!netLink.haveRemote) {
      stowPaddle(drawn, seat);
      return;
    }
    const pose = netLink.remote;
    const l = pose.holds & 15;
    const rt = pose.holds >> 4;
    // A hand their headset has lost sight of for a moment holds on, but its pose is an old one.
    const { unseen } = this.drawHands;
    unseen.left = (l === HoldKind.PaddleTop || l === HoldKind.PaddleLow) && (pose.flags & FLAG_LEFT_TRACKED) === 0;
    unseen.right = (rt === HoldKind.PaddleTop || rt === HoldKind.PaddleLow) && (pose.flags & FLAG_RIGHT_TRACKED) === 0;
    const left = (l === HoldKind.PaddleTop || l === HoldKind.PaddleLow) && !unseen.left;
    const right = (rt === HoldKind.PaddleTop || rt === HoldKind.PaddleLow) && !unseen.right;
    if (left) this.fistOfPose(pose.left, 'left');
    if (right) this.fistOfPose(pose.right, 'right');
    this.drawHands.top = l === HoldKind.PaddleTop || rt === HoldKind.PaddleLow ? 'left' : 'right';
    // Their page says where on the shaft their lower hand is, unless it is on an older build; ours can only guess it from the poses.
    if (fresh && r.paddle.held && r.paddle.spread > 0) this.drawHands.spread = r.paddle.spread;
    const { drawFists, drawTurns } = this;
    this.drawHands.update(drawn, left ? drawFists.left : null, right ? drawFists.right : null, seat, dt, drawTurns.left, drawTurns.right);
    this.turned[seat] = this.drawHands;
    paddling.tapped[seat] = this.drawHands.guard.met;
  }

  private fistOfPose(p: PoseSample, side: Side): void {
    this.pos.set(p.px, p.py, p.pz);
    this.quat.set(p.qx, p.qy, p.qz, p.qw);
    fistOf(this.pos, this.quat, side, this.drawFists[side]);
    this.drawTurns[side].copy(this.quat);
  }

  private onPacket(view: DataView): void {
    const r = this.remote;
    if (!decodePaddle(view, this.incoming, this.newest)) return;
    // Late ones out of order are of no use.
    if (this.incoming.timeMs < r.info.timeMs && r.info.timeMs - this.incoming.timeMs < 5000) return;
    const now = performance.now();
    if (now - r.at < 2000) r.gap += (now - r.at - r.gap) * 0.1;
    r.at = now;
    Object.assign(r.info, this.incoming);
    copyPaddle(this.newest, r.paddle);
    this.received++;
  }
  private readonly newest = createPaddle('bow');

  private send(seat: Seat, dt: number): void {
    this.sinceSent += dt;
    if (this.sinceSent < 1 / SEND_HZ) return;
    this.sinceSent = Math.min(this.sinceSent - 1 / SEND_HZ, 1 / SEND_HZ);
    const me = game.sim.crew[seat];
    this.info.gen = game.gen;
    this.info.timeMs = performance.now();
    this.info.lean = me.lean;
    this.info.hauling = paddling.hauling;
    netLink.send(this.buffer, encodePaddle(this.buffer, this.info, me.paddle));
  }

  // --- Drawing and feeling ---

  private nearest(hand: Vector3): Seat {
    return Math.abs(hand.z - SEAT_Z.bow) < Math.abs(hand.z - SEAT_Z.stern) ? 'bow' : 'stern';
  }

  /**
   * The drawn paddle stops at the rock or bank the hands have pushed it into,
   * as far as the gloves can be off the hands: half by moving it, half by
   * tipping it. The simulation keeps the hands' own paddle, which is how it
   * knows how hard they push.
   */
  private stopAtSolid(seat: Seat, dt: number): void {
    const p = paddling.drawn[seat];
    const { blade } = game.sim.crew[seat];
    const back = this.back[seat];
    const k = p.held ? Math.min(1, dt * 25) : 1;
    const half = p.held ? blade.into / 2 : 0;
    back.x += (blade.awayX * half - back.x) * k;
    back.z += (blade.awayZ * half - back.z) * k;
    const l = back.length();
    if (l < 1e-4) return;
    const move = Math.min(1, STOP_MOVE / l);
    const tip = Math.min(1, STOP_TIP / l) / PADDLE_LENGTH;
    p.grip.x += back.x * move;
    p.grip.z += back.z * move;
    this.up.set(p.dir.x + back.x * tip, p.dir.y, p.dir.z + back.z * tip).normalize();
    p.dir.x = this.up.x;
    p.dir.y = this.up.y;
    p.dir.z = this.up.z;
  }

  private drawPaddle(seat: Seat, dt: number, kind: string): void {
    const p = paddling.drawn[seat];
    const mesh = this.meshes[seat];
    const wide = this.wide[seat];
    const hands = p.held ? this.turned[seat] : null;
    // Turned by the top hand. By script, its face meets the water square: across the canoe for forward strokes, along it for draws, prys and rudders.
    if (!p.held) this.target.set(0, 1, 0);
    else if (hands) this.target.set(hands.wide.x, hands.wide.y, hands.wide.z);
    else if (kind === 'draw' || kind === 'pry' || kind === 'rudder') this.target.set(0, 0, 1);
    else this.target.set(1, 0, 0);
    if (p.held && !hands) this.thumbWay(seat, p);
    else if (wide.dot(this.target) < 0) this.target.negate();
    wide.lerp(this.target, Math.min(1, dt * (hands ? 40 : 20)));
    this.up.set(-p.dir.x, -p.dir.y, -p.dir.z);
    wide.addScaledVector(this.up, -wide.dot(this.up));
    if (wide.lengthSq() < 1e-4) wide.set(this.up.y, -this.up.x, 0);
    if (wide.lengthSq() < 1e-4) wide.set(1, 0, 0);
    wide.normalize();
    this.face.crossVectors(wide, this.up);
    this.basis.makeBasis(wide, this.up, this.face);
    mesh.quaternion.setFromRotationMatrix(this.basis);
    mesh.position.set(p.grip.x, p.grip.y, p.grip.z);
    // Clipped to the gunwale, it moves with the canoe.
    this.riders[seat].aboard = !p.held;
  }

  /**
   * Points `target` along the T-grip the way a scripted top hand's thumb
   * goes, so its knuckles point away from its shoulder. The blade then turns
   * between strokes the way that wrist can, not a half turn the other way.
   * With the shaft nearly level the blade is in the air, so the hand alone
   * decides.
   */
  private thumbWay(seat: Seat, p: PaddleState): void {
    const { target, up, face } = this;
    const top = this.hands[seat].top;
    const m = top === 'left' ? -1 : 1;
    // The T is the same either way round, so a change of hands turns nothing.
    if (this.thumbOf[seat] !== top) this.wide[seat].negate();
    this.thumbOf[seat] = top;
    restingShoulder(seat, game.sim.crew[seat].lean, m, this.shoulder);
    up.set(p.dir.x, p.dir.y, p.dir.z);
    if (up.y > LEVEL) {
      face.set(p.grip.x, p.grip.y, p.grip.z).sub(this.shoulder);
      face.addScaledVector(up, -face.dot(up));
      if (face.lengthSq() > 1e-3) target.crossVectors(face.normalize(), up).multiplyScalar(m);
      return;
    }
    face.crossVectors(target, up).multiplyScalar(-m);
    if (awayFrom(face, p.grip, this.shoulder) < 0) target.negate();
  }

  /** The controllers hum with the push on the blade, and knock as it goes in or meets something solid. */
  private feel(seat: Seat, immersive: boolean, dt: number): void {
    this.sinceBuzz += dt * 1000;
    const blade = game.sim.crew[seat].blade;
    const tapped = paddling.tapped[seat];
    if (!immersive || (!blade.caught && !blade.struck && !tapped && this.sinceBuzz < BUZZ_MS)) return;
    // Stone and earth are felt harder than water, and the canoe's side as a light tap.
    const hum = blade.shove > 0 ? blade.strength * 0.7 : blade.strength * 0.4;
    const strength = blade.struck ? 0.8 : blade.caught ? 0.5 : tapped ? Math.max(0.3, hum) : hum;
    if (strength < 0.05) return;
    this.sinceBuzz = 0;
    for (const side of SIDES) {
      const use = handUse[side];
      if (use === 'paddle-low') buzz(this.input.xr.gamepads[side]?.gamepad, side, strength, BUZZ_MS + 10);
      else if (use === 'paddle-top') buzz(this.input.xr.gamepads[side]?.gamepad, side, strength * 0.5, BUZZ_MS + 10);
    }
  }

  // --- A scripted body ---

  /** Head and hands of somebody paddling by script, bailing, hauling or swimming. `look`: the head's turn to the right, rad. */
  private fillPose(out: AvatarPose, seat: Seat, arm: StrokeArm, lean: number, chore: Chore, look: number): void {
    const z = SEAT_Z[seat];
    const t = paddling.time;
    const h = out.head;
    out.flags = FLAG_LEFT_TRACKED | FLAG_RIGHT_TRACKED;
    if (chore === 'swim') {
      const side = game.sim.overboardSide;
      setPose(h, side * SWIM_OUT, SWIM_EYE + 0.02 * Math.sin(t * 2.2), z, 0, side * 0.5);
      const near = side > 0 ? out.left : out.right;
      const far = side > 0 ? out.right : out.left;
      setPose(near, side * 0.5, 0.42, z - 0.12, GLOVE_PITCH, 0);
      setPose(far, side * 0.72, 0.62 + 0.05 * Math.sin(t * 5), z - 0.32, GLOVE_PITCH, 0);
      out.holds = 0;
      closeHands(out, side > 0, side < 0);
      return;
    }
    // Forward to reach for a stroke and back with the pull; a back stroke is the other way round.
    const sway = arm.kind === 'forward' ? 0.09 : arm.kind === 'back' ? -0.09 : 0.02;
    const swing = chore ? 0 : arm.kind === 'rest' ? 0.02 : sway * Math.cos(arm.phase * Math.PI * 2);
    setPose(h, lean, SEAT_EYE - lean * lean * 0.5 - Math.abs(swing) * 0.15, z - HEAD_AHEAD - swing, -0.12 - swing * 0.8, -look);
    if (chore === 'bail') {
      // Down for a scoop, up and over the side.
      const k = (t / 1.25) % 1;
      const up = k < 0.35 ? k / 0.35 : k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      const side = seat === 'bow' ? 1 : -1;
      const busy = side > 0 ? out.right : out.left;
      const rest = side > 0 ? out.left : out.right;
      setPose(busy, side * (0.08 + 0.52 * up), 0.3 + 0.33 * Math.sin((up * Math.PI) / 1.7), z - 0.42, 0.2, 0);
      setPose(rest, -side * 0.4, 0.42, z - 0.2, GLOVE_PITCH, 0);
      h.py -= 0.1 * (1 - up);
      out.holds = side > 0 ? HoldKind.Bailer << 4 : HoldKind.Bailer;
      closeHands(out, true, true);
      return;
    }
    if (chore === 'haul') {
      const side = game.sim.overboardSide;
      const to = SEAT_Z[seat === 'bow' ? 'stern' : 'bow'];
      const reach = z + Math.sign(to - z) * 0.62;
      const pull = 0.05 * Math.sin(t * 6);
      setPose(out.left, side * 0.5 - 0.09, 0.55 + pull, reach, GLOVE_PITCH, 0);
      setPose(out.right, side * 0.5 + 0.09, 0.55 + pull, reach, GLOVE_PITCH, 0);
      // Bent towards them, or the arms wouldn't reach.
      h.px += side * 0.22;
      h.py -= 0.14;
      h.pz += Math.sign(to - z) * 0.3;
      out.holds = HoldKind.Mate | (HoldKind.Mate << 4);
      closeHands(out, true, true);
      return;
    }
    const topLeft = arm.topHand === 'left';
    const l = topLeft ? arm.top : arm.low;
    const r = topLeft ? arm.low : arm.top;
    setPose(out.left, l.x, l.y, l.z, GLOVE_PITCH, 0);
    setPose(out.right, r.x, r.y, r.z, GLOVE_PITCH, 0);
    this.gripTop(topLeft ? out.left : out.right, topLeft ? 'left' : 'right', seat);
    this.gripShaft(topLeft ? out.right : out.left, topLeft ? 'right' : 'left', seat, h);
    out.holds = topLeft ? HoldKind.PaddleTop | (HoldKind.PaddleLow << 4) : HoldKind.PaddleLow | (HoldKind.PaddleTop << 4);
    closeHands(out, true, true);
  }

  /**
   * Turns a scripted top hand so its palm sits over the T-grip with the
   * knuckles pointing away from the shoulder: the crewmate's page works out
   * how the blade is turned from this, as it does for a real hand.
   */
  private gripTop(p: PoseSample, side: Side, seat: Seat): void {
    const { dir } = paddling.drawn[seat];
    const { face, up, target } = this;
    up.set(dir.x, dir.y, dir.z);
    target.copy(this.wide[seat]);
    target.addScaledVector(up, -target.dot(up));
    if (target.lengthSq() < 1e-4) return;
    target.normalize();
    face.crossVectors(target, up).multiplyScalar(side === 'left' ? 1 : -1);
    this.turnFist(p, side);
  }

  /** Turns a scripted lower hand round the shaft, thumb towards the T-grip, with the knuckles pointing away from its shoulder. */
  private gripShaft(p: PoseSample, side: Side, seat: Seat, head: PoseSample): void {
    const { dir } = paddling.drawn[seat];
    const { face, target, shoulder } = this;
    shoulderAt(head.px, head.py, head.pz, seat, side === 'left' ? -1 : 1, shoulder);
    target.set(-dir.x, -dir.y, -dir.z);
    face.set(p.px, p.py, p.pz).sub(shoulder);
    face.addScaledVector(target, -face.dot(target));
    if (face.lengthSq() < 1e-4) return;
    face.normalize();
    this.turnFist(p, side);
  }

  /** Turns a hand so its thumb end points along `target` and its knuckles along `face`, which are square to each other. */
  private turnFist(p: PoseSample, side: Side): void {
    const m = side === 'left' ? -1 : 1;
    const { face, up, target } = this;
    // From the fist's own axes to those.
    this.fistBasis.makeBasis(
      up.set(FIST_AXIS[0] * m, FIST_AXIS[1], FIST_AXIS[2]).normalize(),
      this.pos.set(FIST_FORWARD[0] * m, FIST_FORWARD[1], FIST_FORWARD[2]).normalize(),
      this.scale.crossVectors(up, this.pos),
    );
    this.basis.makeBasis(target, face, up.crossVectors(target, face)).multiply(this.fistBasis.transpose());
    this.quat.setFromRotationMatrix(this.basis);
    p.qx = this.quat.x;
    p.qy = this.quat.y;
    p.qz = this.quat.z;
    p.qw = this.quat.w;
  }
}

/** How far along `way` it is from one point to another, m. */
function awayFrom(way: Vec3, to: Vec3, from: Vec3): number {
  return way.x * (to.x - from.x) + way.y * (to.y - from.y) + way.z * (to.z - from.z);
}

function newInfo(): PaddlePacket {
  return { gen: -1, timeMs: 0, lean: 0, hauling: false };
}

function stroke(k: { kind: ScriptKind; side: Side }, kind: ScriptKind, side: Side): void {
  k.kind = kind;
  k.side = side;
}

function choreOf(computer: ComputerPaddler): Chore {
  return computer.pulling ? 'haul' : computer.bailing ? 'bail' : '';
}

export function copyPaddle(from: PaddleState, to: PaddleState): void {
  to.held = from.held;
  to.power = from.power;
  to.angled = from.angled;
  to.spread = from.spread;
  copyVec(from.grip, to.grip);
  copyVec(from.dir, to.dir);
  copyVec(from.vel, to.vel);
  copyVec(from.wide, to.wide);
}

function copyVec(from: Vec3, to: Vec3): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
}

/** The middle of the fist of a glove at a grip pose. */
export function fistOf(pos: Vector3, quat: Quaternion, side: Side, out: Vector3): void {
  out.set(FIST_CENTRE[0] * (side === 'left' ? -1 : 1), FIST_CENTRE[1], FIST_CENTRE[2]);
  out.applyQuaternion(quat).add(pos);
}

function createPose(): AvatarPose {
  const pose = (): PoseSample => ({ px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
  const curls = () => ({ index: 1, grip: 1, thumb: 1 });
  return { head: pose(), left: pose(), right: pose(), flags: 0, leftFingers: curls(), rightFingers: curls(), holds: 0 };
}

/** Pitch about X, then yaw about Y. */
function setPose(p: PoseSample, x: number, y: number, z: number, pitch: number, yaw: number): void {
  const sp = Math.sin(pitch / 2);
  const cp = Math.cos(pitch / 2);
  const sy = Math.sin(yaw / 2);
  const cy = Math.cos(yaw / 2);
  p.px = x;
  p.py = y;
  p.pz = z;
  p.qx = cy * sp;
  p.qy = sy * cp;
  p.qz = -sy * sp;
  p.qw = cy * cp;
}

function closeHands(out: AvatarPose, left: boolean, right: boolean): void {
  out.leftFingers.index = out.leftFingers.grip = out.leftFingers.thumb = left ? 1 : 0.3;
  out.rightFingers.index = out.rightFingers.grip = out.rightFingers.thumb = right ? 1 : 0.3;
}
