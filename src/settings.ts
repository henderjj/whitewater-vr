import type { BoatId, Seat } from './sim/canoe.js';
import type { SteerBy } from './sim/mate-aim.js';
import { WATER_LEVELS, type WaterLevel } from './sim/river.js';

/**
 * Runtime settings, read once when the page loads: first the ones saved from
 * the in-game menu (src/live-settings.ts) and the page's start-up settings
 * (src/settings-menu.ts), then any in the
 * page URL on top, so a test build can still be tuned from the address bar
 * without a rebuild. Example: `?hz=72&hud=1&netlag=75`.
 */
export interface Settings {
  /** Requested XR frame rate; the nearest supported rate at or below is used. */
  hz: number;
  /** Fixed foveation, 0 (off) to 1 (maximum). */
  foveation: number;
  /** WebXR framebuffer scale; 1 is the browser default. */
  framebufferScale: number;
  /** Show the perf HUD from the start. */
  hud: boolean;
  /** Crew room code to join on load (four letters), or '' to stay solo. */
  room: string;
  /** Lobby base URL (ws:// or wss://); '' uses the build default. */
  lobby: string;
  /** Player name shown to the crewmate. */
  name: string;
  /** Simulated extra one-way latency on received packets, ms (testing only). */
  netLag: number;
  /** Simulated random extra delay on received packets, 0 to this many ms. */
  netJitter: number;
  /** Simulated loss of received pose packets, 0 to 1. */
  netLoss: number;
  /** Crewmate voice: 'spatial' (HRTF at their head), 'plain' (not positioned) or 'off'. */
  voice: 'spatial' | 'plain' | 'off';
  /** Route spatial voice through a loopback peer connection so echo cancellation sees it. */
  voiceLoop: boolean;
  /** Tracked hands grip when the fingers' average curl falls below this (1 straight, about 0.4 a fist). */
  fist: number;
  /** Tracked hands grip when the thumb and index tips are closer than this, cm; 0 turns pinch-to-grip off. */
  pinch: number;
  /** A tag for this session (tester or variant) written into the perf log. */
  label: string;
  /**
   * This page plays as the practice crewmate, a bot that joins the crew as
   * the second player so one person can test the two-player parts.
   */
  bot: boolean;
  /** Which river to run (its id in src/sim/rivers.ts), how high the water is, and in which canoe. */
  river: string;
  level: WaterLevel;
  boat: BoatId;
  /** The seat this player likes. In a crew, the host's choice holds until both agree on another. */
  seat: Seat;
  /** Slower water and gentler turning. */
  comfort: boolean;
  /** What closes in round the view while the canoe spins: a dark ring, spray, or nothing. */
  vignette: 'standard' | 'spray' | 'off';
  /** The grip button holds the paddle while it is squeezed, or takes it and lets go with a press each. */
  grip: 'hold' | 'toggle';
  /** Whether a blade turned edge-on slips through the water ('real'), or pulls the same whichever way it faces ('easy'). Each player's own. */
  blade: 'real' | 'easy';
  /** How the computer paddler knows where to go: where this player looks (a thumbstick still overrules it), or a thumbstick only. */
  mate: SteerBy;
  /** The river's and paddles' loudness, 0 to 1. */
  sound: number;
  /** Short tips in front of the player when there is something to do about it. */
  tips: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  hz: 90,
  foveation: 1,
  framebufferScale: 1,
  hud: false,
  room: '',
  lobby: '',
  name: '',
  netLag: 0,
  netJitter: 0,
  netLoss: 0,
  voice: 'spatial',
  voiceLoop: false,
  fist: 0.6,
  pinch: 2,
  label: '',
  bot: false,
  river: 'lake',
  level: 'medium',
  boat: 'steady',
  seat: 'bow',
  comfort: false,
  vignette: 'standard',
  grip: 'hold',
  blade: 'real',
  mate: 'look',
  sound: 1,
  tips: true,
};

function num(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function bool(params: URLSearchParams, key: string, fallback: boolean): boolean {
  const raw = params.get(key);
  if (raw === null) {
    return fallback;
  }
  return raw === '1' || raw === 'true' || raw === 'on' || raw === '';
}

function oneOf<T extends string>(raw: string | null, options: readonly T[], fallback: T): T {
  return options.includes(raw as T) ? (raw as T) : fallback;
}

export function parseSettings(search: string): Settings {
  const params = new URLSearchParams(search);
  const d = DEFAULT_SETTINGS;
  return {
    hz: num(params, 'hz', d.hz, 60, 120),
    foveation: num(params, 'foveation', d.foveation, 0, 1),
    framebufferScale: num(params, 'fbscale', d.framebufferScale, 0.5, 1.5),
    hud: bool(params, 'hud', d.hud),
    room: params.get('room') ?? d.room,
    lobby: params.get('lobby') ?? d.lobby,
    name: (params.get('name') ?? d.name).slice(0, 24),
    netLag: num(params, 'netlag', d.netLag, 0, 2000),
    netJitter: num(params, 'netjitter', d.netJitter, 0, 1000),
    netLoss: num(params, 'netloss', d.netLoss, 0, 1),
    voice: oneOf(params.get('voice'), ['spatial', 'plain', 'off'], d.voice),
    voiceLoop: bool(params, 'voiceloop', d.voiceLoop),
    fist: num(params, 'fist', d.fist, 0.2, 0.95),
    pinch: num(params, 'pinch', d.pinch, 0, 6),
    label: (params.get('label') ?? d.label).slice(0, 40),
    bot: bool(params, 'bot', d.bot),
    river: (params.get('river') ?? d.river).slice(0, 24),
    level: oneOf(params.get('level'), WATER_LEVELS, d.level),
    boat: oneOf(params.get('boat'), ['steady', 'swift'], d.boat),
    seat: oneOf(params.get('seat'), ['bow', 'stern'], d.seat),
    comfort: bool(params, 'comfort', d.comfort),
    vignette: oneOf(params.get('vignette'), ['standard', 'spray', 'off'], d.vignette),
    grip: oneOf(params.get('grip'), ['hold', 'toggle'], d.grip),
    blade: oneOf(params.get('blade'), ['real', 'easy'], d.blade),
    mate: oneOf(params.get('mate'), ['look', 'stick'], d.mate),
    sound: num(params, 'sound', d.sound, 0, 1),
    tips: bool(params, 'tips', d.tips),
  };
}

/** Where the Settings menu keeps its choices, as a URL query string. */
export const SAVED_SETTINGS_KEY = 'whitewater.settings';

/** The saved settings with the URL's on top, as one query string. */
export function mergeSettings(saved: string, search: string): string {
  const params = new URLSearchParams(saved);
  new URLSearchParams(search).forEach((value, key) => params.set(key, value));
  return params.toString();
}

/**
 * Keep settings chosen while playing (null drops one, back to its default)
 * for the next load, as the Settings menu would. The URL still wins.
 */
export function saveSettings(changes: Readonly<Record<string, string | null>>): void {
  try {
    const params = new URLSearchParams(savedSettings());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    }
    localStorage.setItem(SAVED_SETTINGS_KEY, params.toString());
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
}

function savedSettings(): string {
  try {
    return localStorage.getItem(SAVED_SETTINGS_KEY) ?? '';
  } catch {
    return '';
  }
}

export const settings: Settings =
  typeof location === 'undefined' ? DEFAULT_SETTINGS : parseSettings(mergeSettings(savedSettings(), location.search));
