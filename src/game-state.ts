import { type BoatId, BOATS, otherSeat, type Seat } from './sim/canoe.js';
import { CanoeSim, MAX_SPIN, MAX_SPIN_COMFORT } from './sim/canoe-sim.js';
import { River, WATER_LEVELS, type WaterLevel } from './sim/river.js';
import { riverById } from './sim/rivers.js';
import { Run, type RunResult } from './sim/run.js';
import { settings } from './settings.js';

/**
 * The run both players share, as this page has it: which river, where the
 * canoe is and how the run is going. RunSystem moves it on; the other
 * systems read it to draw, sound and buzz. The host's copy is the truth.
 */

/** What a run is set up with; the host decides, and tells the guest. */
export interface RunConfig {
  river: string;
  level: WaterLevel;
  boat: BoatId;
  /** Slower water and gentler turning, if either player wants it. */
  comfort: boolean;
  hostSeat: Seat;
}

/** Comfort mode's water runs at this share of its pace. */
export const COMFORT_PACE = 0.7;

export interface Best {
  total: number;
  medal: RunResult['medal'];
  /** The path of that run (GhostTrack). */
  ghost: number[];
}

function firstConfig(): RunConfig {
  return {
    river: riverById(settings.river).id,
    level: settings.level,
    boat: settings.boat,
    comfort: settings.comfort,
    hostSeat: settings.seat,
  };
}

const config = firstConfig();
const river = new River(riverById(config.river), config.level, config.comfort ? COMFORT_PACE : 1);

export const game = {
  config,
  river,
  sim: new CanoeSim(river),
  run: new Run(river),
  /** Goes up with every new run: packets and events about an older one are dropped. */
  gen: 1,
  /** Goes up when the river itself changes, so its scenery is built again. */
  riverVersion: 1,
  mySeat: config.hostSeat,
  /** Held at the bank until the first stroke. */
  moored: true,
  /** The start screen is up: nothing moves. */
  holding: true,
  /** The game menu is open: tips step aside, and playing solo the river waits. */
  menuOpen: false,
  /** A practice shortcut was used: this run sets no best. */
  practised: false,
  /** Dark, 0 to 1, that the view should fade to (SeatSystem does). */
  dark: 1,
  /** How dark it is now. */
  darkness: 1,
  /** The finished run's result, and the best before it. */
  result: null as RunResult | null,
  best: null as Best | null,
  newBest: false,
  /** Seat each player would like, and whether they asked for comfort mode. */
  wish: { seat: config.hostSeat, comfort: settings.comfort },
  crewWish: null as { seat: Seat; comfort: boolean } | null,
};

/**
 * Jobs under way that need the host's sums: the computer paddler bailing,
 * and somebody pulling the swimmer in (PaddleSystem works them out).
 */
export const crewWork = { bailing: false, hauling: false };

/** Set up a new run in `next`, keeping the river if it is the same one. */
export function buildRun(next: RunConfig): void {
  const pace = next.comfort ? COMFORT_PACE : 1;
  const spec = riverById(next.river);
  if (game.river.spec !== spec || game.river.level !== next.level || game.river.pace !== pace) {
    game.river = new River(spec, next.level, pace);
    game.riverVersion++;
  }
  game.config = next;
  const sim = new CanoeSim(game.river);
  sim.boat = BOATS[next.boat];
  sim.maxSpin = next.comfort ? MAX_SPIN_COMFORT : MAX_SPIN;
  game.sim = sim;
  game.run = new Run(game.river);
  game.run.place(sim);
  game.moored = true;
  game.practised = false;
  game.result = null;
  game.newBest = false;
}

export function crewSeat(): Seat {
  return otherSeat(game.mySeat);
}

/** A config that came over the network, or null if it makes no sense. */
export function readConfig(raw: unknown): RunConfig | null {
  const c = raw as Partial<RunConfig> | null;
  if (!c || typeof c.river !== 'string' || riverById(c.river).id !== c.river) return null;
  if (!WATER_LEVELS.includes(c.level as WaterLevel) || !(String(c.boat) in BOATS)) return null;
  if (c.hostSeat !== 'bow' && c.hostSeat !== 'stern') return null;
  return { river: c.river, level: c.level as WaterLevel, boat: c.boat as BoatId, comfort: c.comfort === true, hostSeat: c.hostSeat };
}
