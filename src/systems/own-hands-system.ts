import { createSystem, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { copyCurls, createFingerCurls, poseName } from '../sim/hand-pose.js';
import { createAvatarHand, crewCoat, PaddlerFigure } from '../scene-assets/avatar.scene-asset.js';
import type { PosedHand } from '../scene-assets/hand.scene-asset.js';
import { forcedRelease, handCurls, handUse } from './grip-system.js';
import { LOCK_SLIP, LockedHand, onPaddle } from './hand-lock.js';
import { crewLook, holdKindOf, NetSystem } from './net-system.js';
import { paddling } from './paddle-system.js';
import { seatView } from './seat-system.js';
import { game } from '../game-state.js';
import { frameDelta } from '../sim/frame-clock.js';

const SIDES = ['left', 'right'] as const;

/**
 * This player's own hands in VR (hands only, no arms): the same gloves the crewmate
 * sees, in this player's coat colour, at each controller's (or tracked
 * hand's) grip pose, posed by the fingers on the controller (or the tracked
 * hand's own; see GripSystem). While a hand holds a handle it is drawn
 * closed on the handle instead (grip locking, see hand-lock.ts), keeping the real hand's twist,
 * and lets go if the real hand strays more than LOCK_SLIP from it, except of the paddle, which it holds
 * for as long as the player squeezes. The crewmate's hands are locked here
 * too, through NetSystem, so this runs after the systems that move the
 * controls.
 *
 * The hands replace IWSDK's controller and hand models, which are never
 * loaded: on Quest 3 those are two 4,470-triangle controllers in six draw
 * calls each, downloaded from a CDN (about 430 KB) when a session starts.
 */
export class OwnHandsSystem extends createSystem({}) {
  private hands!: Record<(typeof SIDES)[number], PosedHand>;
  private shownColor = -1;
  private scale = new Vector3();
  private gripPos = new Vector3();
  private gripQuat = new Quaternion();
  private locks = { left: new LockedHand('left'), right: new LockedHand('right') };
  /** The fingers as drawn: the player's, closed round anything they hold. */
  private curls = { left: createFingerCurls(), right: createFingerCurls() };
  /** This player's whole body, for the flat page's view from behind; made when first wanted. */
  private self: PaddlerFigure | null = null;
  private net: NetSystem | undefined;

  init(): void {
    const adapters = this.input.xr.visualAdapters;
    for (const side of SIDES) {
      for (const adapter of [adapters.controller[side], adapters.hand[side]]) {
        // toggleVisual(false) doesn't stick in IWSDK 1.0.1: its input manager
        // sets the model visible again every frame. Skip loading the model,
        // which every use of it already allows for (it may fail to download).
        (adapter as unknown as { connectVisual(): void }).connectVisual = () => {};
      }
    }
    this.shownColor = crewLook.color;
    this.hands = {
      left: createAvatarHand(this.shownColor, 'left'),
      right: createAvatarHand(this.shownColor, 'right'),
    };
    for (const side of SIDES) {
      this.hands[side].mesh.visible = false;
      this.world.createTransformEntity(this.hands[side].mesh);
    }
    (window as { __ownHands?: unknown }).__ownHands = {
      shown: () => SIDES.filter((side) => this.hands[side].mesh.visible),
      inputModels: () => SIDES.filter((side) => adapters.controller[side].visual ?? adapters.hand[side].visual),
      color: () => this.shownColor,
      position: (side: (typeof SIDES)[number]) => this.hands[side].mesh.position.toArray(),
      /** The middle of the drawn fist, where a held handle runs. */
      fist: (side: (typeof SIDES)[number]) => this.hands[side].fistCentre(new Vector3()).toArray(),
      curls: (side: (typeof SIDES)[number]) => ({ ...handCurls[side] }),
      /** How far each hand is eased onto what it holds (0 at the controller, 1 on the handle). */
      locked: (side: (typeof SIDES)[number]) => this.locks[side].blend,
      pose: (side: (typeof SIDES)[number]) => poseName(handCurls[side]),
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    if (crewLook.color !== this.shownColor) {
      this.shownColor = crewLook.color;
      for (const side of SIDES) {
        this.hands[side].setCoat(crewCoat(this.shownColor));
      }
    }
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    for (const side of SIDES) {
      const hand = this.hands[side].mesh;
      // Hands worked by the keyboard or a test are drawn where the script puts them.
      const script = paddling.scripted ? paddling.pose : null;
      let kind = holdKindOf(handUse[side]);
      // Out of the headset's sight, a hand on the paddle is still where the paddle is.
      hand.visible = script !== null || (immersive && (this.input.xr.getPrimaryInputSource(side) !== undefined || onPaddle(kind)));
      if (hand.visible) {
        if (script) {
          const p = script[side];
          this.gripPos.set(p.px, p.py, p.pz);
          this.gripQuat.set(p.qx, p.qy, p.qz, p.qw);
          kind = side === 'left' ? script.holds & 15 : script.holds >> 4;
        } else {
          const grip = this.player.gripSpaces[side];
          grip.updateWorldMatrix(true, false);
          grip.matrixWorld.decompose(this.gripPos, this.gripQuat, this.scale);
        }
        const curls = copyCurls(script ? (side === 'left' ? script.leftFingers : script.rightFingers) : handCurls[side], this.curls[side]);
        const lock = this.locks[side];
        lock.update(dt, kind, this.gripPos, this.gripQuat, hand.position, hand.quaternion, curls);
        if (lock.strain > LOCK_SLIP && !script && !onPaddle(kind)) {
          forcedRelease[side] = true;
        }
        this.hands[side].pose(curls, lock.eased);
      }
    }
    this.showSelf();
    this.net ??= this.world.getSystem(NetSystem);
    this.net?.lockCrewHands(dt);
  }

  /** Seen from behind (V on the flat page), this player has a body like the crewmate's. */
  private showSelf(): void {
    const pose = paddling.pose;
    const show = seatView.chase && pose !== null && !this.world.session;
    if (!show) {
      this.self?.setVisible(false, false, false);
      return;
    }
    if (this.self === null) {
      // oxlint-disable-next-line house/no-update-allocation -- once, the first time the view from behind is used
      this.self = new PaddlerFigure(this.shownColor, 'Own');
      for (const mesh of this.self.meshes) this.world.createTransformEntity(mesh);
    }
    const f = this.self;
    f.seat = game.mySeat;
    f.swimming = game.sim.overboard === f.seat;
    const h = pose.head;
    f.head.position.set(h.px, h.py, h.pz);
    f.head.quaternion.set(h.qx, h.qy, h.qz, h.qw);
    f.poseBody(0);
    for (const side of SIDES) {
      const from = this.hands[side].mesh;
      f.hands[side].mesh.position.copy(from.position);
      f.hands[side].mesh.quaternion.copy(from.quaternion);
      f.hands[side].pose(this.curls[side], this.locks[side].eased);
      from.visible = false;
    }
    f.setVisible(true, true, true);
    f.reach();
  }
}
