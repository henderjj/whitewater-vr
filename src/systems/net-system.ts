import { createSystem, Euler, Object3D, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { crewControls } from '../net/crew-controls.js';
import { LobbyUi } from '../net/lobby-ui.js';
import { normaliseRoomCode } from '../net/lobby-protocol.js';
import { NetSession, type SessionState } from '../net/net-session.js';
import {
  createAvatarPose,
  decodePose,
  encodePose,
  type AvatarPose,
  type PoseHeader,
  type PoseSample,
  POSE_PACKET_BYTES,
  seqNewer,
} from '../net/pose-codec.js';
import { copyAvatar, PoseBuffer } from '../net/pose-buffer.js';
import { Voice } from '../net/voice.js';
import { CREW_COLORS, PaddlerFigure } from '../scene-assets/avatar.scene-asset.js';
import { copyCurls, createFingerCurls, type FingerCurls, setCurls } from '../sim/hand-pose.js';
import { settings } from '../settings.js';
import { crewSeat, game } from '../game-state.js';
import { crewPresence } from '../net/crew-presence.js';
import { grip, handCurls, handUse } from './grip-system.js';
import { HoldKind, LockedHand, onPaddle } from './hand-lock.js';
import { perf } from './perf-hud-system.js';
import { describeBrowser, readGpu } from '../perf/platform-report.js';
import { softwareRendererNote, vrStartMessage, vrSupportNote } from '../vr-messages.js';
import { onVrStart, prepareVr, startVr, vrStartState } from '../vr-start.js';
import { frameDelta } from '../sim/frame-clock.js';

/**
 * Two players in one place. Sends this player's head and hands 45 times a
 * second over the unreliable channel, and draws the crewmate from a jitter
 * buffer a little in the past so they move smoothly. Poses are in canoe
 * space: the canoe stays at the origin and the river moves past it, so the
 * canoe and the crewmate never judder against each other.
 *
 * The start screen creates or joins a room (through `crewControls`);
 * `?room=ABCD` in the URL joins on load. With no room the game is solo and
 * this only draws the computer paddler (`netLink.puppet`).
 *
 * Voice goes on the same connection (see src/net/voice.ts): the
 * crewmate's voice is placed at their mouth and heard from this player's
 * head. The game menu (Y on the left controller) mutes this player, and can
 * also turn the crewmate's voice off.
 */

const SEND_HZ = 45;
const STATS_LOG_MS = 5000;
/** Where this player's coat colour is kept in the browser. */
const COLOR_KEY = 'whitewater.colour';
/** The window event that opens the game menu (from the flat page's panel). */
export const OPEN_MENU_EVENT = 'whitewater:open-menu';

/** The coat colour picked before, or a random one (kept for next time). */
function loadCrewColor(): number {
  try {
    const saved = Number(localStorage.getItem(COLOR_KEY) ?? Number.NaN);
    if (Number.isInteger(saved) && saved >= 0 && saved < CREW_COLORS.length) {
      return saved;
    }
    const picked = Math.floor(Math.random() * CREW_COLORS.length);
    localStorage.setItem(COLOR_KEY, String(picked));
    return picked;
  } catch {
    return Math.floor(Math.random() * CREW_COLORS.length);
  }
}

/** A coat colour for the computer paddler that isn't this player's. */
function otherColor(mine: number): number {
  return (mine + 1) % CREW_COLORS.length;
}

/** This player's coat colour, for their own hands (OwnHandsSystem). */
export const crewLook = { color: 0 };

/**
 * How far behind the newest packet to draw the crewmate: long enough that the
 * next packet has usually arrived (one and a half packet intervals, which
 * grow if the sender's frame rate drops below 45 fps) plus three times the
 * arrival jitter, kept between 30 and 200 ms. The one-way network delay is
 * added on top of this.
 */
export function bufferDelayMs(packetIntervalMs: number, arrivalJitterMs: number): number {
  return Math.min(200, Math.max(30, 1.5 * packetIntervalMs + 3 * arrivalJitterMs + 5));
}

/** Pose flag bits: hand tracked (0, 1). */
export const FLAG_LEFT_TRACKED = 1;
export const FLAG_RIGHT_TRACKED = 2;

/**
 * What a hand holds, as a HoldKind, for grip locking and for the crewmate to
 * see: from the name a system put in `handUse` (this player's own hands).
 */
export function holdKindOf(use: string | null): number {
  switch (use) {
    case 'paddle-top':
      return HoldKind.PaddleTop;
    case 'paddle-low':
      return HoldKind.PaddleLow;
    case 'bailer':
      return HoldKind.Bailer;
    case 'mate':
      return HoldKind.Mate;
    default:
      return HoldKind.None;
  }
}

/**
 * What other systems need from the network, without reaching into NetSystem:
 * connection state, the crewmate's pose as drawn this frame and the local
 * time it describes, scripted head and hands to send, a way to send packets,
 * and handlers for packet types other than poses.
 */
export const netLink = {
  connected: false,
  isHost: true,
  /** The crewmate's pose as drawn this frame (valid when haveRemote). */
  remote: createAvatarPose(),
  haveRemote: false,
  /** Local time the drawn crewmate pose describes, ms. */
  remoteAtMs: Number.NaN,
  /** The crewmate is drawn: over the network, or the computer paddler. */
  crewDrawn: false,
  /** Playing solo: fills in the computer paddler's pose (PaddleSystem), or null for nobody. */
  puppet: null as ((out: AvatarPose) => void) | null,
  /**
   * Fills in this player's head and hands when they have no headset on (the
   * keyboard, the practice crewmate, tests), or null to send what is tracked.
   */
  script: null as ((out: AvatarPose) => void) | null,
  send: (_buffer: ArrayBuffer, _length: number): void => undefined,
  /** The clock offset to the crewmate is known (packet times can be placed). */
  clockSynced: false,
  /** Convert the crewmate's clock to ours. */
  toLocal: (peerMs: number): number => peerMs,
  handlers: new Map<number, (view: DataView) => void>(),
  /** Send a game event on the reliable, ordered channel (an object with a string `t`). */
  sendEvent: (_event: { t: string }): void => undefined,
  /** Handlers for reliable events, by their `t`. */
  events: new Map<string, (event: Record<string, unknown>) => void>(),
  /** Name of the microphone voice is using, '' before it opens. */
  micLabel: '',
};

export function lobbyBaseUrl(): string {
  if (settings.lobby) {
    return settings.lobby;
  }
  const configured = import.meta.env.VITE_LOBBY_URL as string | undefined;
  if (configured) {
    return configured;
  }
  // Development: the Vite server proxies /parties to the local lobby.
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

interface NetDebug {
  session: NetSession;
  room: string;
  sent: number;
  received: number;
  renderDelayMs: number;
  /** Local time the drawn crewmate pose describes, ms. */
  remoteAtMs: number;
  packetIntervalMs: number;
  arrivalJitterMs: number;
  /** Frames drawn by extrapolating because the next packet was late. */
  lateFrames: number;
  /**
   * Override the local pose that gets sent (tests without a headset): a fixed
   * pose, or a function of the send time so a moving test pose is stamped
   * exactly. null restores tracking.
   */
  setTestPose(pose: AvatarPose | ((nowMs: number) => AvatarPose) | null): void;
  /** The crewmate's pose as currently drawn, or null before any packets. */
  remotePose(): AvatarPose | null;
  /** The middle of the crewmate's drawn fists (on what they hold, with grip locking), scene space. */
  crewHands(): { left: number[]; right: number[] };
  /** This player's coat colour, and the crewmate's as last told. */
  color: number;
  remoteColor: number;
  join(room: string): void;
  leave(): void;
  voice: Voice;
}

export class NetSystem extends createSystem({}) {
  private session!: NetSession;
  private ui: LobbyUi | null = null;
  private room = '';
  private local = createAvatarPose();
  private testPose: AvatarPose | ((nowMs: number) => AvatarPose) | null = null;
  private remote = createAvatarPose();
  private haveRemote = false;
  private buffer = new PoseBuffer();
  private header: PoseHeader = { seq: 0, timeMs: 0 };
  private incoming = createAvatarPose();
  private lastSeq = -1;
  private sendBuffer = new ArrayBuffer(POSE_PACKET_BYTES);
  private seq = 0;
  private sendAccumulator = 0;
  private sent = 0;
  private received = 0;
  /** Total delay between the crewmate moving and us drawing it, ms. */
  private delayMs = Number.NaN;
  /** Smoothed one-way delay (send to arrival), time between pose packets, and RFC 3550-style arrival jitter, ms. */
  private transit = Number.NaN;
  private packetInterval = 1000 / SEND_HZ;
  private arrivalJitter = 0;
  private lastArrival = Number.NaN;
  /** Spike S10: when the connection opened, the crewmate's last presence report, and ours. */
  private connectedAt = 0;
  private crewAway = false;
  private sentAway: boolean | null = null;
  private lastTransit = Number.NaN;
  private figure!: PaddlerFigure;
  /** Grip locking for the crewmate's hands, and their curls as drawn. */
  private crewLocks = { left: new LockedHand('left'), right: new LockedHand('right') };
  private crewCurls = { left: createFingerCurls(), right: createFingerCurls() };
  private tmpPos = new Vector3();
  private tmpQuat = new Quaternion();
  private tmpScale = new Vector3();
  private tmpEuler = new Euler(0, 0, 0, 'YXZ');
  private debug!: NetDebug;
  private voice!: Voice;
  private listenerPos = new Vector3();
  private listenerQuat = new Quaternion();
  private forward = new Vector3();
  private up = new Vector3();
  private mouth = new Vector3();
  private statsTimer = 0;
  private color = loadCrewColor();
  /** The crewmate's coat colour, as last told. */
  private remoteColor = otherColor(this.color);

  init(): void {
    crewLook.color = this.color;
    // The practice crewmate has nothing to say, and shouldn't open the microphone.
    this.voice = new Voice(settings.bot ? 'off' : settings.voice, settings.voiceLoop, (track) => {
      netLink.micLabel = track?.label ?? '';
      this.session.setMicTrack(track);
    });
    this.session = new NetSession(
      {
        onState: (state, detail) => {
          this.ui?.update(state, this.room, detail);
          crewControls.state = state;
          crewControls.detail = detail ?? '';
          crewControls.crewmate = state === 'connected' ? (this.session.peer?.name ?? '') : '';
          crewControls.changed();
          console.info(`[Net] ${state}${detail ? `: ${detail}` : ''}`);
          clearInterval(this.statsTimer);
          if (state === 'connected') {
            this.session.sendEvent({ t: 'look', color: this.color });
            // Which route the connection took, and how long it took to set up.
            setTimeout(() => {
              void this.session
                .updateReport()
                .then(() =>
                  console.info(
                    `[Net] connected via ${this.session.report.candidates} (${this.session.report.protocol}) in ${this.session.connectMs.toFixed(0)} ms`,
                  ),
                );
            }, 1000);
            this.statsTimer = window.setInterval(() => void this.logStats(), STATS_LOG_MS);
          }
          this.crewAway = false;
          this.sentAway = null;
          this.connectedAt = performance.now();
          if (state !== 'connected') {
            if (this.remoteColor === this.color) this.recolorRemote(otherColor(this.color));
            this.voice.stopRemote();
            this.haveRemote = false;
            this.buffer.clear();
            this.lastSeq = -1;
            this.lastArrival = this.lastTransit = this.transit = Number.NaN;
          }
          // At once, not at the next frame: a drop that mends between two frames still goes on the record.
          this.updatePresence(state, performance.now());
        },
        onPacket: (view) => this.onPacket(view),
        onEvent: (event) => {
          const e = event as Record<string, unknown>;
          if (typeof e?.t === 'string') {
            netLink.events.get(e.t)?.(e);
          }
        },
        onRemoteAudio: (stream) => this.voice.playRemote(stream),
      },
      { lagMs: settings.netLag, jitterMs: settings.netJitter, loss: settings.netLoss },
    );

    this.createRemoteAvatar();
    netLink.remote = this.remote;
    netLink.send = (buffer, length) => this.session.sendUnreliable(buffer, length);
    netLink.sendEvent = (event) => this.session.sendEvent(event);
    netLink.toLocal = (peerMs) => this.session.clock.toLocal(peerMs);

    const self = this;
    this.debug = {
      session: this.session,
      get room() {
        return self.room;
      },
      get sent() {
        return self.sent;
      },
      get received() {
        return self.received;
      },
      get renderDelayMs() {
        return self.delayMs;
      },
      get remoteAtMs() {
        return netLink.remoteAtMs;
      },
      get packetIntervalMs() {
        return self.packetInterval;
      },
      get arrivalJitterMs() {
        return self.arrivalJitter;
      },
      get lateFrames() {
        return self.buffer.late;
      },
      setTestPose: (pose) => {
        this.testPose = pose;
      },
      remotePose: () => (this.haveRemote ? this.remote : null),
      crewHands: () => ({
        left: this.figure.hands.left.fistCentre(new Vector3()).toArray(),
        right: this.figure.hands.right.fistCentre(new Vector3()).toArray(),
      }),
      get color() {
        return self.color;
      },
      get remoteColor() {
        return self.remoteColor;
      },
      join: (room) => this.join(room),
      leave: () => this.leave(),
      voice: this.voice,
    } as NetDebug;
    (window as unknown as { __net: NetDebug }).__net = this.debug;

    this.ui = new LobbyUi({
      onAllowMic: () => {
        this.voice.resume();
        void this.voice.askPermission().then(() => this.showMic());
      },
      onEnterVr: () => {
        this.voice.resume();
        startVr(this.world);
      },
      onMenu: () => window.dispatchEvent(new Event(OPEN_MENU_EVENT)),
    });
    crewControls.color = this.color;
    crewControls.join = (room) => {
      const url = new URL(location.href);
      url.searchParams.set('room', room);
      history.replaceState(null, '', url);
      this.join(room);
    };
    crewControls.leave = () => {
      this.leave();
      const url = new URL(location.href);
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
    };
    crewControls.toggleMute = () => this.toggleMute();
    crewControls.setCrewMuted = (muted) => {
      this.voice.setRemoteMuted(muted);
      crewControls.crewMuted = muted;
      console.info(`[Voice] crewmate ${muted ? 'muted' : 'unmuted'}`);
      crewControls.changed();
    };
    crewControls.setColor = (index) => this.setColor(index);
    void this.voice.checkPermission().then(() => this.showMic());
    // Whether to offer Enter VR. A desktop browser can see no headset when the
    // page opened before Link was running, so look again when it reports a
    // device change or the window comes back into focus.
    const kind = describeBrowser(navigator.userAgent).kind;
    // A PC browser on a software renderer gets a note too. The GPU's name is
    // read once, and again when the context comes back (perhaps on another card).
    const canvas = this.world.renderer.domElement;
    let softwareNote = softwareRendererNote(kind, readGpu(this.world.renderer.getContext()));
    const notes = (note: string) => [note, softwareNote].filter(Boolean).join(' ');
    let lastSupported = false;
    const checkVr = () => {
      const xr = navigator.xr;
      if (xr == null) {
        const { button, note } = vrSupportNote(kind, false, false);
        this.ui?.showEnterVr(button, note);
        return;
      }
      void xr
        .isSessionSupported('immersive-vr')
        .catch(() => false)
        .then((supported) => {
          lastSupported = supported;
          const { button, note } = vrSupportNote(kind, true, supported);
          this.ui?.showEnterVr(button, notes(note));
          if (supported) {
            prepareVr(this.world);
          }
        });
    };
    checkVr();
    const onContextRestored = () => {
      softwareNote = softwareRendererNote(kind, readGpu(this.world.renderer.getContext()));
      const { button, note } = vrSupportNote(kind, navigator.xr != null, lastSupported);
      this.ui?.showEnterVr(button, notes(note));
    };
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    navigator.xr?.addEventListener('devicechange', checkVr);
    window.addEventListener('focus', checkVr);
    // How a press of Enter VR is going, ticking each second while it starts.
    let vrTick: ReturnType<typeof setInterval> | undefined;
    const showVrStart = () => {
      const state = vrStartState();
      this.ui?.setVrStart(vrStartMessage(state, performance.now(), kind), state.phase === 'starting');
      if (state.phase === 'starting' && vrTick === undefined) {
        vrTick = setInterval(showVrStart, 1000);
      } else if (state.phase !== 'starting' && vrTick !== undefined) {
        clearInterval(vrTick);
        vrTick = undefined;
      }
    };
    // Browsers only start audio after a user gesture: any click, or entering VR.
    const resume = () => this.voice.resume();
    window.addEventListener('pointerdown', resume);
    this.cleanupFuncs.push(
      () => window.removeEventListener('pointerdown', resume),
      () => navigator.xr?.removeEventListener('devicechange', checkVr),
      () => window.removeEventListener('focus', checkVr),
      () => canvas.removeEventListener('webglcontextrestored', onContextRestored),
      onVrStart(showVrStart),
      () => clearInterval(vrTick),
      () => clearInterval(this.statsTimer),
      () => this.session.close(),
      () => this.voice.dispose(),
      () => this.ui?.dispose(),
      this.world.visibilityState.subscribe((v) => {
        this.ui?.show(v === VisibilityState.NonImmersive);
        if (v !== VisibilityState.NonImmersive) {
          this.voice.resume();
        }
        this.sendPresence();
      }),
      () => document.removeEventListener('visibilitychange', onPageVisibility),
      () => netLink.events.delete('presence'),
      () => netLink.events.delete('look'),
    );
    // The crewmate's coat colour.
    netLink.events.set('look', (event) => {
      const index = Number(event.color);
      if (Number.isInteger(index) && index >= 0 && index < CREW_COLORS.length && index !== this.remoteColor) {
        this.recolorRemote(index);
      }
    });
    // Spike S10: tell the crewmate when this player stops seeing the game
    // (headset off, Meta button, tab hidden). These events still fire while
    // the page's frames are paused.
    const onPageVisibility = () => this.sendPresence();
    document.addEventListener('visibilitychange', onPageVisibility);
    netLink.events.set('presence', (event) => {
      this.crewAway = event.away === true;
    });
    // The lobby only knows four-letter codes; anything else in the link is ignored.
    const code = settings.room ? normaliseRoomCode(settings.room) : null;
    if (code) {
      crewControls.join(code);
    }
  }

  /** Hidden page, headset off or asleep, or a system menu over the game. */
  private isAway(): boolean {
    const v = this.world.visibilityState.peek();
    return document.visibilityState === 'hidden' || v === VisibilityState.Hidden || v === VisibilityState.VisibleBlurred;
  }

  private sendPresence(): void {
    if (this.session?.state !== 'connected') {
      return;
    }
    const away = this.isAway();
    if (away !== this.sentAway) {
      this.sentAway = away;
      this.session.sendEvent({ t: 'presence', away });
    }
  }

  private join(room: string): void {
    this.room = room;
    crewControls.room = room;
    const name = settings.name || (settings.bot ? 'Practice crewmate' : `Crew ${Math.floor(Math.random() * 900 + 100)}`);
    this.session.join(lobbyBaseUrl(), room, name, this.color);
    this.voice.resume();
    void this.voice.startMic().then(() => this.showMic());
  }

  private toggleMute(): void {
    this.voice.setMuted(!this.voice.muted);
    this.showMic();
    console.info(`[Voice] ${this.voice.muted ? 'muted' : 'unmuted'}`);
  }

  private showMic(): void {
    const v = this.voice;
    this.ui?.setMic({ muted: v.muted, error: v.micError, on: v.micTrack !== null, permitted: v.permitted || !v.enabled });
    crewControls.micOn = v.micTrack !== null;
    crewControls.micMuted = v.muted;
    crewControls.micError = v.micError;
    crewControls.changed();
  }

  /** This player's coat colour, kept in the browser and shown to the crewmate. */
  private setColor(index: number): void {
    this.color = index;
    crewLook.color = index;
    crewControls.color = index;
    crewControls.changed();
    try {
      localStorage.setItem(COLOR_KEY, String(index));
    } catch {
      // Private browsing: the colour lasts for this visit only.
    }
    if (this.session.state === 'connected') {
      this.session.sendEvent({ t: 'look', color: index });
    } else {
      // The computer paddler steps out of this player's colour.
      this.recolorRemote(otherColor(index));
    }
  }

  /** Dress the crewmate in coat colour `index`. */
  private recolorRemote(index: number): void {
    this.remoteColor = index;
    this.figure.setColor(index);
  }

  private async logStats(): Promise<void> {
    await this.session.updateReport();
    const s = this.session.clock.stats;
    const r = this.session.report;
    console.info(
      `[Net] rtt ${s.srtt.toFixed(1)} ms (jitter ${s.jitter.toFixed(1)}), avatar delay ${this.delayMs.toFixed(0)} ms, ` +
        `pose packets ${r.received} lost ${r.lost}, voice buffer ${r.audioJitterBufferMs.toFixed(0)} ms lost ${r.audioLost} ` +
        `concealed ${(r.audioConcealed * 100).toFixed(1)}%, route ${r.candidates}`,
    );
  }

  private leave(): void {
    this.session.close();
    this.room = '';
    crewControls.room = '';
    crewControls.changed();
  }

  private createRemoteAvatar(): void {
    // Until the crewmate says which coat colour they picked.
    this.figure = new PaddlerFigure(this.remoteColor, 'Crewmate');
    for (const mesh of this.figure.meshes) {
      mesh.visible = false;
      this.world.createTransformEntity(mesh);
    }
  }

  private onPacket(view: DataView): void {
    if (!decodePose(view, this.header, this.incoming)) {
      netLink.handlers.get(view.getUint8(0))?.(view);
      return;
    }
    this.accept(this.header.seq, this.header.timeMs, this.incoming);
  }

  private accept(seq: number, peerTimeMs: number, pose: AvatarPose): void {
    const report = this.session.report;
    if (this.lastSeq >= 0) {
      if (!seqNewer(seq, this.lastSeq)) {
        return; // late duplicate or reordered packet: the buffer already has newer
      }
      report.lost += ((seq - this.lastSeq) & 0xffff) - 1;
    }
    this.lastSeq = seq;
    report.received++;
    this.received++;
    if (this.session.clock.stats.samples === 0) {
      return; // no clock offset yet, so the timestamp can't be placed
    }
    const now = performance.now();
    const sentLocal = this.session.clock.toLocal(peerTimeMs);
    const transit = now - sentLocal;
    this.transit = Number.isNaN(this.transit) ? transit : this.transit + (transit - this.transit) / 16;
    if (!Number.isNaN(this.lastArrival)) {
      this.packetInterval += (Math.min(now - this.lastArrival, 500) - this.packetInterval) / 16;
      this.arrivalJitter += (Math.abs(transit - this.lastTransit) - this.arrivalJitter) / 16;
    }
    this.lastArrival = now;
    this.lastTransit = transit;
    this.buffer.push(sentLocal, pose);
  }

  /** Whether the crewmate is here, from the session's state and how long ago anything arrived from them. */
  private updatePresence(state: SessionState, now: number): void {
    crewPresence.update(
      state,
      // The session reports its first state while it is still being made.
      this.session ? this.session.reconnecting : false,
      this.crewAway,
      Number.isNaN(this.lastArrival) ? now - this.connectedAt : now - this.lastArrival,
    );
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const session = this.session;
    netLink.connected = session.state === 'connected';
    netLink.isHost = session.isHost || !netLink.connected;
    netLink.haveRemote = false;
    netLink.clockSynced = netLink.connected && session.clock.stats.samples > 0;
    const now = performance.now();
    this.updatePresence(session.state, now);
    if (session.state !== 'connected') {
      netLink.crewDrawn = netLink.puppet !== null;
      if (netLink.puppet) {
        netLink.puppet(this.remote);
        this.applyRemote();
      } else if (this.figure.head.visible) {
        this.figure.setVisible(false, false, false);
      }
      return;
    }
    const stats = session.clock.stats;
    perf.rttMs = stats.srtt;

    // Send this player's pose at 45 Hz.
    this.sendAccumulator += delta;
    if (this.sendAccumulator >= 1 / SEND_HZ) {
      this.sendAccumulator = Math.min(this.sendAccumulator - 1 / SEND_HZ, 1 / SEND_HZ);
      const now = performance.now();
      const test = this.testPose;
      const pose = test === null ? this.readLocalPose() : this.local;
      if (test !== null) {
        copyAvatar(withFingers(typeof test === 'function' ? test(now) : test), this.local);
      }
      if (test === null) {
        pose.holds = holdKindOf(handUse.left) | (holdKindOf(handUse.right) << 4);
        netLink.script?.(pose);
      }
      const length = encodePose(this.sendBuffer, this.seq, now, pose);
      this.seq = (this.seq + 1) & 0xffff;
      session.sendUnreliable(this.sendBuffer, length);
      this.sent++;
    }

    // Draw the crewmate a little in the past.
    netLink.crewDrawn = false;
    this.delayMs = Math.max(0, this.transit) + bufferDelayMs(this.packetInterval, this.arrivalJitter);
    if (this.buffer.count > 0 && this.buffer.sample(performance.now() - this.delayMs, this.remote)) {
      this.haveRemote = true;
      netLink.haveRemote = true;
      netLink.crewDrawn = true;
      netLink.remoteAtMs = performance.now() - this.delayMs;
      this.applyRemote();
      this.placeVoice();
    }
  }

  /** Hear the crewmate's voice from their mouth, relative to this player's head. */
  private placeVoice(): void {
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const head = immersive ? this.player.head : this.camera;
    head.updateWorldMatrix(true, false);
    head.matrixWorld.decompose(this.listenerPos, this.listenerQuat, this.tmpScale);
    this.forward.set(0, 0, -1).applyQuaternion(this.listenerQuat);
    this.up.set(0, 1, 0).applyQuaternion(this.listenerQuat);
    this.voice.setListener(this.listenerPos, this.forward, this.up);
    const h = this.remote.head;
    this.tmpQuat.set(h.qx, h.qy, h.qz, h.qw);
    this.mouth.set(0, -0.08, -0.06).applyQuaternion(this.tmpQuat);
    this.mouth.x += h.px;
    this.mouth.y += h.py;
    this.mouth.z += h.pz;
    this.voice.setSource(this.mouth);
  }

  private readLocalPose(): AvatarPose {
    const player = this.player;
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    readWorldPose(immersive ? player.head : this.camera, this.local.head, this.tmpPos, this.tmpQuat, this.tmpScale);
    const xr = this.input.xr;
    let flags = 0;
    if (immersive && xr.getPrimaryInputSource('left') && grip.left.unseen === 0) {
      readWorldPose(player.gripSpaces.left, this.local.left, this.tmpPos, this.tmpQuat, this.tmpScale);
      flags |= FLAG_LEFT_TRACKED;
    }
    if (immersive && xr.getPrimaryInputSource('right') && grip.right.unseen === 0) {
      readWorldPose(player.gripSpaces.right, this.local.right, this.tmpPos, this.tmpQuat, this.tmpScale);
      flags |= FLAG_RIGHT_TRACKED;
    }
    this.local.flags = flags;
    copyCurls(handCurls.left, this.local.leftFingers);
    copyCurls(handCurls.right, this.local.rightFingers);
    return this.local;
  }

  /** Draw the crewmate at `this.remote`: head and body now, hands and arms once they are locked to what they hold. */
  private applyRemote(): void {
    const r = this.remote;
    const f = this.figure;
    f.seat = crewSeat();
    f.swimming = game.sim.overboard === f.seat;
    setFromPose(f.head, r.head);
    this.tmpQuat.set(r.head.qx, r.head.qy, r.head.qz, r.head.qw);
    this.tmpEuler.setFromQuaternion(this.tmpQuat, 'YXZ');
    f.poseBody(this.tmpEuler.y);
    setFromPose(f.hands.left.mesh, r.left);
    setFromPose(f.hands.right.mesh, r.right);
    // A hand their headset has lost sight of is still drawn while it holds the paddle, which says where it is.
    f.setVisible(
      true,
      (r.flags & FLAG_LEFT_TRACKED) !== 0 || onPaddle(r.holds & 15),
      (r.flags & FLAG_RIGHT_TRACKED) !== 0 || onPaddle(r.holds >> 4),
    );
  }

  /**
   * Draw the crewmate's hands on whatever they hold (grip locking), and the
   * arms that reach them. Run late in the frame (OwnHandsSystem calls it),
   * once the paddle has moved.
   */
  lockCrewHands(dt: number): void {
    if (!netLink.crewDrawn) {
      return;
    }
    const r = this.remote;
    for (const side of SIDES) {
      const hand = this.figure.hands[side];
      if (!hand.mesh.visible) {
        continue;
      }
      const kind = (r.holds >> (side === 'left' ? 0 : 4)) & 15;
      const p = side === 'left' ? r.left : r.right;
      this.tmpPos.set(p.px, p.py, p.pz);
      this.tmpQuat.set(p.qx, p.qy, p.qz, p.qw);
      const curls = copyCurls(side === 'left' ? r.leftFingers : r.rightFingers, this.crewCurls[side]);
      this.crewLocks[side].update(dt, kind, this.tmpPos, this.tmpQuat, hand.mesh.position, hand.mesh.quaternion, curls);
      hand.pose(curls, this.crewLocks[side].eased);
    }
    this.figure.reach();
  }
}

const SIDES = ['left', 'right'] as const;

/** A test pose from a script may leave out the fingers: draw those hands as fists. */
function withFingers(pose: AvatarPose): AvatarPose {
  const p = pose as Partial<Pick<AvatarPose, 'leftFingers' | 'rightFingers' | 'holds'>> & AvatarPose;
  p.leftFingers ??= setCurls({} as FingerCurls, 1, 1, 1);
  p.rightFingers ??= setCurls({} as FingerCurls, 1, 1, 1);
  p.holds ??= 0;
  return p;
}

function readWorldPose(object: Object3D, out: PoseSample, pos: Vector3, quat: Quaternion, scale: Vector3): void {
  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(pos, quat, scale);
  out.px = pos.x;
  out.py = pos.y;
  out.pz = pos.z;
  out.qx = quat.x;
  out.qy = quat.y;
  out.qz = quat.z;
  out.qw = quat.w;
}

function setFromPose(object: Object3D, p: PoseSample): void {
  object.position.set(p.px, p.py, p.pz);
  object.quaternion.set(p.qx, p.qy, p.qz, p.qw);
}
