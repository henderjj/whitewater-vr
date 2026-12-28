import { createSystem } from '@iwsdk/core';
import { type Best, buildRun, crewSeat, crewWork, game, readConfig, type RunConfig } from '../game-state.js';
import { BOAT_PACKET_BYTES, createBoatPacket, decodeBoat, encodeBoat } from '../net/boat-codec.js';
import { crewPresence } from '../net/crew-presence.js';
import { PacketType } from '../net/pose-codec.js';
import { saveSettings, settings } from '../settings.js';
import { otherSeat, type Seat } from '../sim/canoe.js';
import { SHOVE_MOST, WATER_FULL } from '../sim/canoe-sim.js';
import { frameDelta } from '../sim/frame-clock.js';
import { BAIL_RATE } from '../sim/paddler-ai.js';
import { Reconciler } from '../sim/reconcile.js';
import { GhostTrack, PACK_ABOARD, type Phase, runKey } from '../sim/run.js';
import { netLink } from './net-system.js';

const SEND_HZ = 45;
/** Longest step the canoe takes in one frame, s. */
const MAX_STEP = 0.25;
/** Fading out before the world changes, s. */
const FADE_SECONDS = 0.35;
/** Nobody stays in the water longer than this, whoever is or isn't pulling, s. */
const CLIMB_BACK_SECONDS = 12;
const PHASES: readonly Phase[] = ['ready', 'running', 'capsized', 'finished'];
const BEST_KEY = 'whitewater.best.';

/** What the menu, the keyboard and the tests can ask for. The host does it; a guest's page asks the host. */
export type Ask = 'restart' | 'config' | 'eddy' | 'bank' | 'pin' | 'fall' | 'fill' | 'capsize' | 'bail' | 'pack';

let active: RunSystem | null = null;

/** Ask for something to happen to the shared run. */
export function askRun(what: Ask, arg?: unknown): void {
  active?.ask(what, arg);
}

/** Change what this player would like: their seat, comfort mode. In a crew, seats change when both agree. */
export function wishFor(wish: Partial<{ seat: Seat; comfort: boolean }>): void {
  active?.wish(wish);
}

/**
 * Runs the river: moves the canoe on each frame, keeps the rules, and keeps
 * two players' canoes together (docs/networking.md).
 *
 * The host's canoe is the real one. It sends where the canoe is 45 times a
 * second, and a `run` event with everything else whenever any of it changes.
 * The guest moves its own copy with the same sums, so its strokes are felt
 * at once, and is eased to the host's (src/sim/reconcile.ts). Runs after
 * PaddleSystem, which puts both paddles in the simulation.
 */
export class RunSystem extends createSystem({}) {
  private reconciler = new Reconciler();
  private packet = createBoatPacket();
  private incoming = createBoatPacket();
  private buffer = new ArrayBuffer(BOAT_PACKET_BYTES);
  private sinceSent = 0;
  private wasConnected = false;
  private wasHost = true;
  /** Waiting for the dark before changing the world. */
  private next: RunConfig | null = null;
  private darkFor = 0;
  private ghost = new GhostTrack();
  private inWaterFor = 0;
  private lastOverboard: Seat | null = null;
  private lastPinned = -1;
  /** Packets used, and the last one's age and correction, for tests and the HUD. */
  private stats = {
    received: 0,
    snaps: 0,
    error: 0,
    worstError: 0,
    /** When the canoe last moved (ms, this page's clock), and the game time it has moved for in all (s). */
    movedAt: 0,
    movedFor: 0,
  };

  init(): void {
    active = this;
    buildRun(game.config);
    this.loadBest();
    netLink.handlers.set(PacketType.Boat, (view) => this.onBoat(view));
    netLink.events.set('run', (e) => this.onRun(e));
    netLink.events.set('ask', (e) => {
      if (netLink.isHost) this.act(String(e.what) as Ask, e.arg, true);
    });
    netLink.events.set('wish', (e) => this.onWish(e));
    this.cleanupFuncs.push(() => {
      if (active === this) active = null;
      netLink.handlers.delete(PacketType.Boat);
      for (const name of ['run', 'ask', 'wish']) netLink.events.delete(name);
    });
    (window as unknown as { __run: unknown }).__run = {
      game,
      ask: askRun,
      wish: wishFor,
      stats: this.stats,
      /** The canoe and the run in a few plain numbers. */
      state: () => {
        const { sim, run, river, config } = game;
        return {
          gen: game.gen,
          config: { ...config },
          seat: game.mySeat,
          s: sim.s,
          n: sim.n,
          x: sim.x,
          z: sim.z,
          heading: sim.heading,
          speed: sim.speed,
          roll: sim.roll,
          water: sim.water,
          pinned: sim.pinned,
          overboard: sim.overboard,
          moored: game.moored,
          phase: run.phase,
          clock: run.clock,
          capsizes: run.capsizes,
          checkpoint: run.checkpoint,
          gates: run.gates.slice(),
          packs: run.packs.slice(),
          length: river.length,
          darkness: game.darkness,
          result: game.result,
        };
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, MAX_STEP);
    this.meet();
    if (this.next) {
      game.dark = 1;
      this.darkFor += dt;
      if (this.darkFor > FADE_SECONDS) this.change();
      return;
    }
    const { sim, run } = game;
    game.dark = run.phase === 'capsized' ? 1 : 0;
    const frozen = crewPresence.paused || game.holding || (game.menuOpen && !netLink.connected);
    if (!frozen) {
      if (netLink.isHost) this.lead(dt);
      else this.follow(dt);
      this.stats.movedAt = performance.now();
      this.stats.movedFor += dt;
      if (run.phase === 'running') this.ghost.record(run.clock, sim);
    }
    if (netLink.connected && netLink.isHost) {
      this.sinceSent += dt;
      if (this.sinceSent >= 1 / SEND_HZ) {
        this.sinceSent = Math.min(this.sinceSent - 1 / SEND_HZ, 1 / SEND_HZ);
        this.sendBoat();
      }
    }
  }

  /** The host's canoe: the sums, the rules and what comes of them. */
  private lead(dt: number): void {
    const { sim, run } = game;
    if (run.phase !== 'capsized') {
      if (game.moored) {
        this.holdMoored(dt, true);
      } else {
        sim.advance(dt, run.phase === 'running' || run.phase === 'ready');
      }
      if (crewWork.bailing) sim.water = Math.max(0, sim.water - BAIL_RATE * dt);
      if (sim.overboard !== null) {
        this.inWaterFor += dt;
        if (sim.pullIn(crewWork.hauling, dt)) this.say('hauled in');
        else if (this.inWaterFor > CLIMB_BACK_SECONDS) {
          sim.overboard = null;
          sim.haul = 0;
        }
      } else {
        this.inWaterFor = 0;
      }
    }
    const changed = run.update(sim, dt);
    if (changed || sim.overboard !== this.lastOverboard || sim.pinned !== this.lastPinned) {
      this.lastOverboard = sim.overboard;
      this.lastPinned = sim.pinned;
      if (run.phase === 'finished' && game.result === null) this.finish();
      this.sendRun();
    }
  }

  /** The guest's copy: the same sums, no rules, eased to the host's word. */
  private follow(dt: number): void {
    const { sim, run } = game;
    if (run.phase === 'capsized') {
      run.downFor += dt;
      return;
    }
    if (game.moored) {
      this.holdMoored(dt, false);
      return;
    }
    if (run.phase === 'running') run.clock += dt;
    sim.advance(dt, false);
    this.reconciler.ease(dt, sim);
    this.reconciler.record(performance.now(), sim);
  }

  /** At the bank with the paddles working but going nowhere, until a stroke pushes off. */
  private holdMoored(dt: number, rules: boolean): void {
    const { sim } = game;
    const { x, z, heading } = sim;
    sim.advance(dt, false);
    sim.x = x;
    sim.z = z;
    sim.heading = heading;
    sim.vx = sim.vz = sim.spin = 0;
    sim.water = 0;
    const { bow, stern } = sim.crew;
    if (rules && (pushes(bow.blade) || pushes(stern.blade))) {
      game.moored = false;
      this.say('pushed off');
      this.sendRun();
    }
  }

  private finish(): void {
    const { run, config } = game;
    const result = run.result();
    game.result = result;
    const better = !game.best || result.total < game.best.total;
    game.newBest = better && !game.practised;
    this.say(`finished in ${result.total.toFixed(1)} s, ${result.medal}`);
    if (game.newBest) {
      const best = { total: result.total, medal: result.medal, ghost: this.ghost.points.slice() };
      try {
        localStorage.setItem(BEST_KEY + runKey(config.river, config.level, config.boat), JSON.stringify(best));
      } catch {
        // Private browsing: the best lasts for this visit only.
      }
    }
  }

  private loadBest(): void {
    const { config } = game;
    game.best = null;
    try {
      const raw = localStorage.getItem(BEST_KEY + runKey(config.river, config.level, config.boat));
      const best = raw ? (JSON.parse(raw) as Best) : null;
      if (best && Number.isFinite(best.total) && Array.isArray(best.ghost)) game.best = best;
    } catch {
      // Nothing kept, or nothing readable.
    }
  }

  // --- Asking and doing ---

  ask(what: Ask, arg?: unknown): void {
    if (netLink.isHost) this.act(what, arg, false);
    else netLink.sendEvent({ t: 'ask', what, arg } as { t: string });
  }

  /** Host: do what a player asked. `byGuest`: the crewmate did. */
  private act(what: Ask, arg: unknown, byGuest: boolean): void {
    const { sim, run, river } = game;
    const seat = byGuest ? crewSeat() : game.mySeat;
    switch (what) {
      case 'restart':
        this.begin({ ...game.config });
        return;
      case 'config': {
        const next = readConfig({ ...game.config, ...(arg as object), hostSeat: game.config.hostSeat, comfort: game.config.comfort });
        if (next) this.begin(next);
        return;
      }
      case 'bail':
        sim.water = Math.max(0, sim.water - Math.min(12, Math.max(0, Number(arg) || 0)));
        return;
      case 'pack':
        if (run.takePack(Number(arg))) this.sendRun();
        return;
      case 'eddy':
        game.practised = true;
        game.moored = false;
        if (run.phase === 'ready') run.phase = 'running';
        run.jumpTo(run.checkpoint + 1 < river.checkpoints.length ? run.checkpoint + 1 : 0, sim);
        break;
      case 'bank':
        this.besideBank();
        break;
      case 'pin':
        if (!this.pinOnRock()) return;
        break;
      case 'fall':
        game.practised = true;
        game.moored = false;
        sim.overboard = seat;
        sim.overboardSide = 1;
        sim.haul = 0;
        break;
      case 'fill':
        game.practised = true;
        game.moored = false;
        sim.water = WATER_FULL * 0.6;
        break;
      case 'capsize':
        game.practised = true;
        game.moored = false;
        run.capsize('tipped');
        break;
      default:
        return;
    }
    this.say(`practice: ${what}`);
    this.sendRun();
  }

  /** Practice: still, alongside the right bank, near enough to shove off it. */
  private besideBank(): void {
    const { sim, run, river } = game;
    game.practised = true;
    game.moored = false;
    if (run.phase !== 'running') run.phase = 'running';
    const s = Math.min(river.spec.finish - 10, Math.max(river.spec.start + 5, sim.s));
    const at = { x: 0, z: 0 };
    river.toWorld(s, river.halfAt(s) - 1, at);
    sim.reset(at.x, at.z, river.headingAt(s));
  }

  /** Practice: broadside on the first rock that stands out of the water. */
  private pinOnRock(): boolean {
    const { sim, run, river } = game;
    const index = river.obstacles.findIndex((o) => !o.strainer && o.r > 0.8);
    const rock = river.obstacles[index];
    if (!rock) return false;
    game.practised = true;
    game.moored = false;
    if (run.phase === 'ready') run.phase = 'running';
    const at = { s: 0, n: 0, i: 0 };
    river.locate(rock.x, rock.z, -1, at);
    const back = rock.r + 0.44;
    sim.reset(rock.x - river.tx[at.i] * back, rock.z - river.tz[at.i] * back, river.headingAt(at.s) + Math.PI / 2);
    sim.pinned = index;
    sim.pinSide = -1;
    return true;
  }

  /** Fade out, set up a new run, fade in. */
  private begin(next: RunConfig): void {
    this.next = next;
    this.darkFor = 0;
    if (netLink.connected) netLink.sendEvent({ t: 'run', gen: game.gen, dark: true } as { t: string });
  }

  private change(): void {
    const next = this.next!;
    this.next = null;
    game.gen = (game.gen + 1) & 255;
    this.setUp(next);
    this.sendRun();
  }

  private setUp(next: RunConfig): void {
    buildRun(next);
    this.takeSeat();
    this.reconciler.clear();
    this.ghost.clear();
    this.lastOverboard = null;
    this.lastPinned = -1;
    this.loadBest();
    this.say(`${game.river.spec.name}, ${next.level} water`);
  }

  private takeSeat(): void {
    game.mySeat = netLink.isHost ? game.config.hostSeat : otherSeat(game.config.hostSeat);
  }

  // --- The crew ---

  /** Meeting or losing a crewmate. */
  private meet(): void {
    const { connected, isHost } = netLink;
    if (connected === this.wasConnected && isHost === this.wasHost) return;
    if (connected && !this.wasConnected) {
      this.reconciler.clear();
      if (isHost) {
        // The host keeps the seat they were in; the guest gets the other.
        game.gen = (game.gen + 1) & 255;
        game.wish.seat = game.config.hostSeat;
        this.sendRun();
      }
      this.sendWish();
    } else if (!connected) {
      // On their own again: this page's canoe is the real one, whichever seat they were in.
      game.crewWish = null;
      // oxlint-disable-next-line house/no-update-allocation -- once, when the crew parts
      game.config = { ...game.config, hostSeat: game.mySeat };
    }
    this.wasConnected = connected;
    this.wasHost = isHost;
  }

  wish(wish: Partial<{ seat: Seat; comfort: boolean }>): void {
    Object.assign(game.wish, wish);
    if (wish.seat) saveSettings({ seat: wish.seat });
    if (wish.comfort !== undefined) {
      settings.comfort = wish.comfort;
      saveSettings({ comfort: wish.comfort ? '1' : null });
    }
    if (netLink.connected) this.sendWish();
    if (netLink.isHost) this.settle();
  }

  private sendWish(): void {
    netLink.sendEvent({ t: 'wish', seat: game.wish.seat, comfort: game.wish.comfort } as { t: string });
  }

  private onWish(e: Record<string, unknown>): void {
    if (e.seat !== 'bow' && e.seat !== 'stern') return;
    game.crewWish = { seat: e.seat, comfort: e.comfort === true };
    // The practice crewmate sits wherever it is wanted.
    if (settings.bot && e.seat === game.mySeat) this.wish({ seat: otherSeat(e.seat) });
    if (netLink.isHost) this.settle();
  }

  /** Host: give both players what they agree on. Comfort needs only one of them. */
  private settle(): void {
    const crew = netLink.connected ? game.crewWish : null;
    const comfort = game.wish.comfort || crew?.comfort === true;
    const agreed = !crew || crew.seat !== game.wish.seat;
    const hostSeat = agreed ? game.wish.seat : game.config.hostSeat;
    if (comfort !== game.config.comfort) {
      this.begin({ ...game.config, comfort, hostSeat });
    } else if (hostSeat !== game.config.hostSeat) {
      // Swapping seats doesn't end the run.
      game.config = { ...game.config, hostSeat };
      this.takeSeat();
      game.darkness = 1;
      this.sendRun();
    }
  }

  // --- The wire ---

  private sendRun(): void {
    if (!netLink.connected || !netLink.isHost) return;
    const { sim, run } = game;
    netLink.sendEvent({
      t: 'run',
      gen: game.gen,
      config: game.config,
      moored: game.moored,
      practised: game.practised,
      phase: run.phase,
      clock: run.clock,
      capsizes: run.capsizes,
      why: run.why,
      checkpoint: run.checkpoint,
      gates: run.gates,
      packs: run.packs,
      overboard: sim.overboard,
      side: sim.overboardSide,
      pinSide: sim.pinSide,
    } as { t: string });
  }

  private onRun(e: Record<string, unknown>): void {
    if (netLink.isHost) return;
    if (e.dark === true) {
      game.dark = 1;
      return;
    }
    const config = readConfig(e.config);
    if (!config) return;
    const { config: had } = game;
    if (
      e.gen !== game.gen ||
      config.river !== had.river ||
      config.level !== had.level ||
      config.boat !== had.boat ||
      config.comfort !== had.comfort
    ) {
      game.gen = Number(e.gen);
      this.setUp(config);
    } else if (config.hostSeat !== had.hostSeat) {
      game.config = config;
      this.takeSeat();
      game.darkness = 1;
    }
    if (game.crewWish === null) game.wish.seat = game.mySeat;
    const { sim, run } = game;
    game.moored = e.moored === true;
    game.practised = e.practised === true;
    const phase = e.phase as Phase;
    if (PHASES.includes(phase)) {
      if (phase === 'capsized' && run.phase !== 'capsized') run.downFor = 0;
      run.phase = phase;
    }
    run.clock = Number(e.clock) || 0;
    run.capsizes = Number(e.capsizes) || 0;
    run.why = e.why === 'tipped' || e.why === 'swamped' ? e.why : '';
    run.checkpoint = Number(e.checkpoint);
    copyList(e.gates, run.gates);
    copyList(e.packs, run.packs);
    sim.overboard = e.overboard === 'bow' || e.overboard === 'stern' ? e.overboard : null;
    sim.overboardSide = e.side === -1 ? -1 : 1;
    sim.pinSide = Number(e.pinSide) || 0;
    if (run.phase === 'finished' && game.result === null) this.finish();
  }

  private sendBoat(): void {
    const { sim, run } = game;
    const b = this.packet;
    b.gen = game.gen;
    b.timeMs = performance.now();
    b.x = sim.x;
    b.z = sim.z;
    b.heading = sim.heading;
    b.vx = sim.vx;
    b.vz = sim.vz;
    b.spin = sim.spin;
    b.roll = sim.roll;
    b.rollRate = sim.rollRate;
    b.water = sim.water;
    b.clock = run.clock;
    b.waves = sim.time;
    b.pinned = sim.pinned;
    b.freeing = sim.freeing;
    b.haul = sim.haul;
    b.tipping = sim.tipping;
    netLink.send(this.buffer, encodeBoat(this.buffer, b));
  }

  private onBoat(view: DataView): void {
    const b = this.incoming;
    if (netLink.isHost || !netLink.clockSynced || !decodeBoat(view, b) || b.gen !== game.gen) return;
    const { sim, run } = game;
    if (game.moored || run.phase === 'capsized') return;
    const at = netLink.toLocal(b.timeMs);
    this.stats.received++;
    if (this.reconciler.correct(at, b, sim)) this.stats.snaps++;
    this.stats.error = this.reconciler.error;
    this.stats.worstError = Math.max(this.stats.worstError, this.reconciler.error);
    const age = Math.min(0.5, Math.max(0, (performance.now() - at) / 1000));
    sim.water = b.water;
    sim.time = (b.waves + age) % 600;
    if (run.phase === 'running') run.clock = b.clock + age;
    sim.pinned = b.pinned;
    sim.freeing = b.freeing;
    sim.haul = b.haul;
    sim.tipping = b.tipping;
  }

  private say(what: string): void {
    console.info(`[Run] ${what}`);
  }
}

const pushes = (blade: { kind: string; strength: number; shove: number }): boolean =>
  blade.shove > SHOVE_MOST * 0.4 || (blade.strength > 0.25 && blade.kind !== 'hold' && blade.kind !== 'rudder' && blade.kind !== 'none');

function copyList(from: unknown, to: number[]): void {
  if (!Array.isArray(from)) return;
  for (let i = 0; i < to.length; i++) to[i] = Number(from[i]) || 0;
}

/** Packs lashed in the canoe now. */
export function packsLashed(): number {
  let n = 0;
  for (let i = 0; i < game.run.packs.length; i++) if (game.run.packs[i] === PACK_ABOARD) n++;
  return n;
}
