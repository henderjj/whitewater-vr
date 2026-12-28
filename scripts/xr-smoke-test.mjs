#!/usr/bin/env node
/**
 * Headless XR smoke test for the starter.
 *
 * Drives the IWSDK managed browser (an emulated Meta Quest 3, through IWER,
 * IWSDK's browser-based XR emulator) with the @iwsdk/cli surface:
 *
 *  0. enters an immersive session, picks Play solo on the start screen with
 *     a controller ray, and works the game menu (Y) with the ray;
 *  1. checks this player's own hands are drawn and posed by the controller
 *     (open and closed; pointing and thumbs-up are unit-tested), and that
 *     sitting down puts the eyes over the seat, facing the bow;
 *  2. checks the 90 Hz request ran and the platform report (spike S8);
 *  3. takes the paddle with both grips and checks the gloves are on it;
 *  3b. turns the top hand and checks the blade turns with it;
 *  4. paddles off from the bank with the controllers, the computer paddler
 *     joining in;
 *  5. bails with the jug;
 *  6. to 8. is pinned on a rock, thrown out and capsized (the menu's
 *     Practice buttons), and recovers from each;
 *  9. finishes a run, reads the result and restarts from the menu;
 *  10. takes the paddle with tracked hands (spike S9);
 *  11. and 12. checks the perf CSV has rows, then re-enters XR with the
 *     frame-rate API removed, as desktop Chrome and Edge over Link may have
 *     it, and checks the game measures the refresh rate instead; IWSDK's
 *     controller models never loaded and no console errors were logged.
 *
 * Add a numbered step for each feature you add (see the building skill in
 * .claude/skills/), with a screenshot where it helps a review.
 *
 * Usage: npm run test:xr   (starts the dev runtime headless if needed)
 * Exit code 0 = all checks passed. Screenshots go to artifacts/.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const CLI = fileURLToPath(new URL('../node_modules/@iwsdk/cli/dist/cli.js', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

// CLI calls and page evaluations go through a worker thread that keeps the
// CLI loaded and one browser connection open (see scripts/iwsdk-worker.mjs);
// a fresh process per call cost about a second each. IWSDK_SPAWN=1 goes back
// to a process per call.
const shared = new SharedArrayBuffer(8 + 32 * 1024 * 1024);
const header = new Int32Array(shared, 0, 2);
const worker = process.env.IWSDK_SPAWN
  ? null
  : new Worker(new URL('./iwsdk-worker.mjs', import.meta.url), { workerData: { root: ROOT, shared } });
worker?.unref();

/**
 * An error from the emulated browser no longer answering (a command timing
 * out, an empty or garbled reply, the page gone), as opposed to a check
 * failing. If one stops the test before any check has failed, the script
 * exits with STALLED, and CI runs it once more (.github/workflows/ci.yml).
 */
const STALLED = 75;
const BROWSER_GONE =
  /evaluation timed out|browser_command_timeout|browser_not_launched|browser_relaunched|outcome_unknown|automation is not available|managed application page|frame is unavailable|has been closed|Target closed/i;
function stalled(message) {
  return Object.assign(new Error(message), { stalled: true });
}

/** Sends a request to the worker and waits for its answer: { stdout } or { error }. */
function ask(request) {
  Atomics.store(header, 0, 0);
  worker.postMessage(request);
  if (Atomics.wait(header, 0, 0, 300000) === 'timed-out') throw stalled(`no answer to ${JSON.stringify(request)} in 300 s`);
  const text = new TextDecoder().decode(new Uint8Array(shared, 8, Atomics.load(header, 1)).slice());
  return JSON.parse(text);
}

// Mirrors src/sim/canoe.ts: the bow paddler's eyes (a new player sits in the bow).
const SEAT = { y: 1.0, z: -1.35 };
const SQUEEZE = 1; // gamepad button index for proximity grab

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function iwsdk(args, input) {
  // A screenshot waits for the page to draw; on a runner drawing a frame or
  // more a second, one has outlasted the browser's 27 s limit and left the
  // page stuck (Track & Barrel VR, 31 October 2026). Screenshots are
  // pictures, not checks: skip them well before the page is that slow.
  if (args[1] === 'screenshot' && slowestFrameMs() > 400) {
    console.log(`      (no screenshot for ${args.at(-1)}: the page is drawing a frame every ${Math.round(slowestFrameMs())} ms)`);
    return null;
  }
  const argv = [CLI, ...args];
  if (input !== undefined) argv.push('--input-json', JSON.stringify(input));
  let stdout;
  let stderr = '';
  if (worker) {
    const reply = ask({ kind: 'cli', argv: argv.slice(1) });
    if (reply.error) {
      const message = `iwsdk ${args.join(' ')}: ${reply.error}`;
      throw BROWSER_GONE.test(reply.error) ? stalled(message) : new Error(message);
    }
    stdout = reply.stdout;
    stderr = reply.stderr ?? '';
  } else
    try {
      stdout = execFileSync(process.execPath, argv, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 32 * 1024 * 1024,
      });
    } catch (error) {
      stdout = error.stdout ?? '';
      stderr = error.stderr ?? '';
    }
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    // A screenshot is a picture for people to look at, not a check: on a slow
    // runner one has failed with the page still working, so say so and go on.
    if (args[1] === 'screenshot') {
      console.log(`      (no screenshot for ${args.at(-1)}: ${`${stdout}${stderr}`.replace(/\s+/g, ' ').slice(0, 600)})`);
      return null;
    }
    throw stalled(`iwsdk ${args.join(' ')}: unparseable output\n${stdout}${stderr ? `\nstderr: ${stderr.slice(0, 2000)}` : ''}`);
  }
  if (!parsed.ok) {
    if (args[1] === 'screenshot') {
      console.log(`      (no screenshot for ${args.at(-1)}: ${JSON.stringify(parsed.error).slice(0, 600)})`);
      return null;
    }
    const message = `iwsdk ${args.join(' ')} failed: ${JSON.stringify(parsed.error)}`;
    throw BROWSER_GONE.test(message) ? stalled(message) : new Error(message);
  }
  return parsed.data;
}

/** Evaluate an expression in the app frame (needs --allow-browser-automation). */
function evalInApp(expression) {
  if (worker) {
    let reply = ask({ kind: 'eval', expression });
    // Straight after a screenshot that timed out, the page can still be busy
    // and an evaluation through the CLI comes back empty: try again.
    for (let retry = 0; retry < 6 && !reply.error && !reply.stdout; retry++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
      reply = ask({ kind: 'eval', expression });
    }
    if (reply.error) {
      const message = `evaluating ${expression.slice(0, 80)}: ${reply.error}`;
      throw BROWSER_GONE.test(reply.error) ? stalled(message) : new Error(message);
    }
    if (!reply.stdout) throw stalled(`evaluating ${expression.slice(0, 80)}: no answer`);
    const data = JSON.parse(reply.stdout);
    if (!data.ok) throw new Error(`iwsdk browser run failed: ${JSON.stringify(data.error)}`);
    return data.data.result?.value ?? data.data.result;
  }
  const file = 'artifacts/.eval.mjs';
  writeFileSync(
    `${ROOT}/${file}`,
    `export default async function run({ page, frame }) {\n` +
      `  const target = frame ?? page;\n` +
      `  return await target.evaluate(() => (${expression}));\n}\n`,
  );
  try {
    const data = iwsdk(['browser', 'run', file, '--timeout', '20000']);
    return data.result?.value ?? data.result;
  } finally {
    rmSync(`${ROOT}/${file}`, { force: true });
  }
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!pass && process.env.GITHUB_ACTIONS) {
    // An annotation shows on the run summary without needing the full log.
    console.log(`::error title=XR check failed::${name}${detail ? ` (${detail})` : ''}`.replace(/\r?\n/g, ' '));
  }
}

async function waitFor(label, fn, timeoutMs = 60000, intervalMs = 500) {
  // Timeouts are set for a page drawing a few frames a second; on a runner
  // drawing slower than that (software rendering, up to a second a frame),
  // allow proportionally longer.
  const deadline = Date.now() + timeoutMs * Math.min(4, Math.max(1, slowestFrameMs() / 300));
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  const message = `Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`;
  throw lastError?.stalled ? stalled(message) : new Error(message);
}

/**
 * Controller poses are in the XR origin's space; the origin can drift from the
 * world origin (locomotion), so convert world targets into it.
 */
function toOrigin(p) {
  const o = evalInApp('window.__debug.world.player.position.toArray()');
  return { x: p[0] - o[0], y: p[1] - o[1], z: p[2] - o[2] };
}

const fmt = (p) => p.map((v) => v.toFixed(3)).join(', ');

async function ensureRuntime() {
  console.log('Starting (or attaching to) the headless dev runtime...');
  iwsdk(['dev', 'up', '--headless', '--allow-browser-automation', '--timeout', '120000']);
  await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
  try {
    evalInApp('1');
  } catch (error) {
    if (!String(error.message).includes('automation')) throw error;
    console.log('Restarting the runtime with browser automation enabled...');
    iwsdk(['dev', 'down']);
    iwsdk(['dev', 'up', '--headless', '--allow-browser-automation', '--timeout', '120000']);
    await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
  }
}

/** World position of element `id` on scene panel `panel`. */
function elementPosition(panel, id) {
  return evalInApp(
    `(() => { const w = window.__debug.world; const p = w.getSceneObject('${panel}').getElementById('${id}').getWorldPosition(w.player.head.position.clone()); return [p.x, p.y, p.z]; })()`,
  );
}

/** Set once XR has started, so the app's frame times can be read. */
let appRunning = false;

/** The slowest frame a ray click has had to wait for so far, to log when it grows. */
let slowestClickFrameMs = 400;

/** Point the right controller's ray at `target` from a little in front of the head, and pull the trigger. */
async function rayClick(target) {
  const from = [target[0] + 0.2, target[1] - 0.45, target[2] + 0.55];
  iwsdk(['xr', 'set-transform'], { device: 'controller-right', position: toOrigin(from) });
  const o = toOrigin(target);
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: o });
  // Clicks closer together than the slow CLI calls used to space them (a
  // couple of seconds) were sometimes lost on CI runners, so aim, wait,
  // click and wait about as long as before. Software rendering can drop to a
  // frame or two a second with the menu open, and a press shorter than a
  // frame is never seen, so the trigger is held for two and a half of the
  // slowest recent frames (at least half a second), the waits stretched to
  // match. The panels count a press however long it is held
  // (src/sim/button-press.ts), so the pointer library's 0.8 s click window
  // doesn't drop these.
  const frameMs = slowestFrameMs();
  const holdMs = Math.min(4000, Math.max(500, 2.5 * frameMs));
  const settleMs = Math.max(1000, 3 * frameMs);
  if (frameMs > slowestClickFrameMs + 100) {
    slowestClickFrameMs = frameMs;
    console.log(`      (ray clicks: frames up to ${Math.round(frameMs)} ms, so the trigger is held ${Math.round(holdMs)} ms)`);
  }
  await sleep(settleMs);
  iwsdk(['xr', 'select'], { device: 'controller-right', duration: emulatorSeconds(holdMs, frameMs) });
  await sleep(holdMs + settleMs);
}

/**
 * The emulator's own clock moves on by a frame's time, but by no more than
 * 100 ms a frame (IWER as bundled by @iwsdk/vite-plugin-dev 1.2.0). A hold
 * of `wallMs` on a page drawing a frame every `frameMs` is then this many of
 * the emulator's seconds: at 600 ms a frame a 1.5 s hold is 250 ms of its
 * time. Asked for 1.5 s instead, it holds for 15 frames, 9 s.
 */
function emulatorSeconds(wallMs, frameMs) {
  const EMULATOR_FRAME_CAP_MS = 100;
  return (wallMs * Math.min(1, EMULATOR_FRAME_CAP_MS / Math.max(frameMs, 1))) / 1000;
}

/** The slowest frame the page drew in its last full second, in ms (0 if not known yet). */
function slowestFrameMs() {
  // Not before the app is up: an evaluation during a reload can wait 20 s.
  if (!appRunning) return 0;
  try {
    const ms = Number(evalInApp('window.__perf?.recorder.latest.frameMax ?? 0'));
    // A frame over 2 s is a stall (a reload, a screenshot), not the pace to click at.
    return Number.isFinite(ms) ? Math.min(ms, 2000) : 0;
  } catch {
    return 0;
  }
}

/**
 * The controller pointer on the open game menu (docs/menu-pointer.md): aimed
 * at a button, the beam reaches it and the reticle sits on it, both drawn
 * over the panel with IWSDK's own short ray and dot hidden, and the button is
 * named as hovered; aimed off the panel, the beam is a short one and the
 * reticle goes.
 */
async function menuPointer() {
  const target = elementPosition('menu-panel', 'row-hud-1');
  const from = [target[0] + 0.2, target[1] - 0.45, target[2] + 0.55];
  iwsdk(['xr', 'set-transform'], { device: 'controller-right', position: toOrigin(from) });
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: toOrigin(target) });
  const want = Math.hypot(target[0] - from[0], target[1] - from[1], target[2] - from[2]);
  const pointer = () => evalInApp('window.__menuPointer.state("right")');
  const on = await waitFor(
    'the pointer on a menu button',
    () => {
      const p = pointer();
      return p.hover === 'row-hud-1' && p.reticleShown && p;
    },
    8000,
  ).catch(pointer);
  const off = Math.hypot(on.reticleAt[0] - target[0], on.reticleAt[1] - target[1], on.reticleAt[2] - target[2]);
  check(
    'Aimed at a menu button, the beam reaches it and the reticle sits on it, drawn over the panel, the button hovered',
    on.look === 'hit' &&
      on.beamShown &&
      Math.abs(on.length - want) < 0.03 &&
      on.reticleShown &&
      off < 0.03 &&
      on.hover === 'row-hud-1' &&
      on.drawnOver &&
      on.iwsdkHidden,
    `${on.look}, beam ${on.length.toFixed(3)} m of ${want.toFixed(3)}, reticle ${(off * 100).toFixed(1)} cm off, hover ${on.hover}, over ${on.drawnOver}, IWSDK's hidden ${on.iwsdkHidden}`,
  );
  // Aimed up past the panel's top: a short beam to find it with, no reticle.
  iwsdk(['xr', 'look-at'], { device: 'controller-right', target: toOrigin([target[0], target[1] + 3, target[2]]) });
  const miss = await waitFor(
    'the pointer off the panel',
    () => {
      const p = pointer();
      return p.look === 'search' && p;
    },
    8000,
  ).catch(pointer);
  check(
    'Aimed off the open menu, the pointer draws a short beam and no reticle',
    miss.look === 'search' && miss.beamShown && !miss.reticleShown && miss.hover === null && miss.length < 1,
    `${miss.look}, beam ${miss.length.toFixed(2)} m, reticle ${miss.reticleShown}, hover ${miss.hover}`,
  );
}

/**
 * 0. The start screen stands in front of the player as VR starts, and a
 *    controller ray picks Play solo on it, after which nothing is left in
 *    front of them. Y on the left controller opens the game menu in front
 *    of them, the ray turns the perf HUD on and off again, picks a
 *    water level and a coat, and another press closes it.
 */
async function startScreenAndMenu() {
  const start = await waitFor(
    'the start screen in front of the player',
    () => {
      const s = evalInApp(
        '({ page: window.__startScreen.page, visible: window.__startScreen.visible, at: window.__startScreen.position() })',
      );
      return s.visible && s.at[2] < -0.5 ? s : null;
    },
    10000,
  ).catch(() =>
    evalInApp('({ page: window.__startScreen.page, visible: window.__startScreen.visible, at: window.__startScreen.position() })'),
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-start-screen.png'], {});
  await rayClick(elementPosition('start-panel', 'start-solo'));
  const after = evalInApp('({ page: window.__startScreen.page, mode: window.__startScreen.mode, visible: window.__startScreen.visible })');
  check(
    'The start screen stands in front of the player in VR, and a ray click on Play solo starts the game',
    start.page === 'home' && start.visible && after.page === null && after.mode === 'solo' && !after.visible,
    `shown ${start.page} at ${fmt(start.at)}, then ${after.page ?? 'closed'} (${after.mode})`,
  );

  const menuButton = async () => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 1 }] });
    await sleep(300);
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 0 }] });
    await sleep(300);
  };
  await menuButton();
  const opened = evalInApp(
    '({ open: window.__gameMenu.open, at: window.__gameMenu.position(), exit: window.__gameMenu.shown("menu-exit") })',
  );
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-game-menu.png'], {});
  await menuPointer();
  const hud = () => evalInApp('({ on: window.__settings.hud, offLit: window.__gameMenu.selected("row-hud-1") })');
  await rayClick(elementPosition('menu-panel', 'row-hud-0'));
  const on = hud();
  await rayClick(elementPosition('menu-panel', 'row-hud-1'));
  const off = hud();
  const config = () => evalInApp('({ level: window.__run.game.config.level, lit: window.__gameMenu.selected("row-level-2") })');
  await rayClick(elementPosition('menu-panel', 'row-level-2'));
  const high = await waitFor('high water', () => config().lit && config(), 8000).catch(config);
  await rayClick(elementPosition('menu-panel', 'row-level-1'));
  const medium = await waitFor('medium water', () => !config().lit && config(), 8000).catch(config);
  const swatches = () =>
    evalInApp(
      `(() => { const a = window.__debug.world.getSceneObject('menu-panel'); const out = []; for (let i = 0; i < 8; i++) { const e = a.getElementById('coat-' + i); const size = e.size.peek(); out.push({ ring: String(e.properties.peek().borderColor) !== 'rgba(0, 0, 0, 0)', round: Math.abs(size[0] - size[1]) < 0.5 }); } return out; })()`,
    );
  await rayClick(elementPosition('menu-panel', 'coat-2'));
  await rayClick(elementPosition('menu-panel', 'coat-5'));
  const coats = swatches();
  const ringed = coats.map((c, i) => (c.ring ? i : -1)).filter((i) => i >= 0);
  await menuButton();
  const closed = evalInApp('window.__gameMenu.open');
  check(
    'The coat swatches are round, and only the colour picked last has a ring',
    coats.every((c) => c.round) && ringed.length === 1 && ringed[0] === 5,
    `ringed ${ringed.join(', ') || 'none'}, ${coats.filter((c) => !c.round).length} not round`,
  );
  check(
    'Y opens the game menu in front of the player, its ray turns the perf HUD on and off, and it closes again',
    opened.open && opened.at[2] < -0.5 && opened.exit && !off.on && off.offLit && on.on && !on.offLit && !closed,
    `opened ${opened.open} at ${fmt(opened.at)}, HUD ${on.on ? 'on' : 'off'} then ${off.on ? 'on' : 'off'}, closed ${!closed}`,
  );
  check(
    'The game menu changes the water level, and lights the one in effect',
    high.level === 'high' && high.lit && medium.level === 'medium' && !medium.lit,
    `${JSON.stringify(high)} then ${JSON.stringify(medium)}`,
  );

  // B on the right controller closes the menu too.
  const bButton = async () => {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 4, value: 1 }] });
    await sleep(300);
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 4, value: 0 }] });
    await sleep(300);
  };
  await menuButton();
  const reopened = evalInApp('({ open: window.__gameMenu.open, restart: window.__gameMenu.shown("menu-restart") })');
  await bButton();
  const backedOut = evalInApp('window.__gameMenu.open');
  check(
    'B closes the game menu, which offers Restart',
    reopened.open && reopened.restart && !backedOut,
    `reopened ${JSON.stringify(reopened)}, open after B ${backedOut}`,
  );
  iwsdk(['xr', 'set-device-state'], {});
}

/** Press Y on the left controller: opens or closes the game menu. */
async function menuButtonPress() {
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 1 }] });
  await sleep(300);
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 4, value: 0 }] });
  await sleep(300);
}

async function main() {
  mkdirSync(`${ROOT}/artifacts`, { recursive: true });
  await ensureRuntime();
  const startedAt = Date.now();
  // Start from the game's defaults: settings a run saves stay in the managed
  // browser's profile, and the rerun after a stalled browser (or a local run
  // after one stopped part way) would start with them.
  evalInApp('(localStorage.clear(), true)');

  try {
    iwsdk(['browser', 'reload'], {});
  } catch (error) {
    // On CI the first reload after start-up has died with no output, and the managed browser has not come back by
    // itself (runtime status and wait never relaunch it): relaunch it explicitly, wait for its bridge, retry once.
    console.log(`Reload failed, relaunching the managed browser and retrying once: ${error.message}`);
    try {
      iwsdk(['runtime', 'recover'], {});
    } catch (recoverError) {
      console.log(`Recover: ${recoverError.message}`);
    }
    await waitFor('managed browser', () => iwsdk(['dev', 'status']).state?.browserCommandReady === true, 180000, 2000);
    iwsdk(['browser', 'reload'], {});
  }
  if (process.env.THROTTLE) {
    // Slow the page's CPU, to see how the checks fare on a slow CI runner.
    const file = 'artifacts/.throttle.mjs';
    writeFileSync(
      `${ROOT}/${file}`,
      `export default async function run({ cdp }) {\n  await cdp.send('Emulation.setCPUThrottlingRate', { rate: ${Number(process.env.THROTTLE)} });\n  return true;\n}\n`,
    );
    try {
      iwsdk(['browser', 'run', file]);
    } finally {
      rmSync(`${ROOT}/${file}`, { force: true });
    }
  }
  await waitFor('XR offer after reload', () => {
    const { result } = iwsdk(['xr', 'status'], {});
    return result.sessionOffered || result.sessionActive;
  });
  if (!iwsdk(['xr', 'status'], {}).result.sessionActive) {
    iwsdk(['xr', 'enter'], {});
  }
  // Reset the emulated headset and controllers (buttons, poses) left over
  // from any earlier session.
  iwsdk(['xr', 'set-device-state'], {});
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: SQUEEZE, value: 0 }] });
  appRunning = true;
  check('XR session active', iwsdk(['xr', 'status'], {}).result.sessionActive);
  await sleep(500);
  await startScreenAndMenu();
  const ownHands = evalInApp('({ shown: window.__ownHands.shown(), right: window.__ownHands.position("right") })');
  check(
    'This player sees their own hands',
    ownHands.shown.length === 2,
    `shown: ${ownHands.shown.join(', ') || 'none'}, right at ${fmt(ownHands.right)}`,
  );
  // 1a. Phase 3 posed hands: the fingers follow the controller's trigger,
  //     grip and touch sensors. A picture of each, held up in front
  //     of the face against the sky.
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0.5, y: 1.6, z: 0 } });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: 2, y: 1.75, z: 0 } });
  iwsdk(['xr', 'set-transform'], {
    device: 'controller-right',
    position: { x: 0.8, y: 1.6, z: 0.09 },
    orientation: { pitch: -45, yaw: 0, roll: 0 },
  });
  iwsdk(['xr', 'set-transform'], {
    device: 'controller-left',
    position: { x: 0.8, y: 1.6, z: -0.09 },
    orientation: { pitch: -45, yaw: 0, roll: 0 },
  });
  const handPoses = {
    // Trigger (0) and thumbstick (2) touch sensors, trigger and grip (1) pulls.
    flat: [
      { index: 0, value: 0, touched: false },
      { index: 1, value: 0 },
      { index: 2, value: 0, touched: false },
    ],
    fist: [
      { index: 0, value: 1, touched: true },
      { index: 1, value: 1 },
      { index: 2, value: 0, touched: true },
    ],
  };
  // Touch something first: until a controller reports a touch, its sensors
  // count as unknown and the hand rests on the controller.
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons: [{ index: 2, value: 0, touched: true }] });
  iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons: [{ index: 2, value: 0, touched: true }] });
  await sleep(200);
  const posesSeen = [];
  for (const [name, buttons] of Object.entries(handPoses)) {
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-right', buttons });
    iwsdk(['xr', 'set-gamepad-state'], { device: 'controller-left', buttons });
    const seen = await waitFor(
      `the ${name} pose`,
      () => {
        const p = evalInApp('[window.__ownHands.pose("left"), window.__ownHands.pose("right")]');
        return p[0] === name && p[1] === name && p;
      },
      5000,
    ).catch(() => evalInApp('[window.__ownHands.pose("left"), window.__ownHands.pose("right")]'));
    posesSeen.push(`${name}: ${seen.join('/')}`);
    iwsdk(['browser', 'screenshot', '--output-file', `artifacts/xr-hands-${name}.png`], {});
  }
  check(
    'The controllers pose the hands: open, and closed on what they squeeze',
    posesSeen.every((line) => {
      const [name, seen] = line.split(': ');
      return seen === `${name}/${name}`;
    }),
    posesSeen.join(', '),
  );
  for (const device of ['controller-right', 'controller-left']) {
    iwsdk(['xr', 'set-gamepad-state'], {
      device,
      buttons: [
        { index: 0, value: 0, touched: false },
        { index: 1, value: 0 },
        { index: 2, value: 0, touched: false },
      ],
    });
  }
  iwsdk(['xr', 'set-device-state'], {});

  // 1b. Sitting: wherever the player sits in their room and whichever way
  //     they face, Sit here again puts their eyes over the seat, facing the bow.
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0.7, y: 1.21, z: 0.5 }, orientation: { pitch: 0, yaw: 35, roll: 0 } });
  await sleep(300);
  evalInApp('(window.__seat.recentre(), true)');
  await sleep(300);
  await waitFor('the seat to be measured', () => !evalInApp('window.__seat.measuring'), 20000);
  const seated = evalInApp(
    '({ head: window.__seat.head(), ahead: window.__debug.world.player.head.getWorldDirection(window.__debug.world.player.position.clone()).toArray() })',
  );
  // An object's own forward is +Z in Three.js; the head looks along -Z.
  check(
    'Sitting down puts the eyes a metre above the canoe floor over the seat, facing the bow',
    Math.abs(seated.head[0]) < 0.02 &&
      Math.abs(seated.head[1] - SEAT.y) < 0.02 &&
      Math.abs(seated.head[2] - SEAT.z) < 0.02 &&
      Math.abs(seated.ahead[2]) > 0.99,
    `head at ${fmt(seated.head)}`,
  );
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.2, z: 0 }, orientation: { pitch: 0, yaw: 0, roll: 0 } });
  await sleep(300);
  evalInApp('(window.__seat.recentre(), true)');
  await sleep(300);
  await waitFor('the seat to be measured', () => !evalInApp('window.__seat.measuring'), 20000);
  await sleep(300);

  // 2. The frame-rate system ran when the session started.
  const rateLog = await waitFor(
    'frame-rate log',
    () => iwsdk(['browser', 'logs'], { count: 200, since: startedAt }).result.find((e) => e.message.includes('[FrameRate]')),
    15000,
  ).catch(() => null);
  check('90 Hz requested on session start', rateLog !== null, rateLog?.message);

  // 2b. The platform report (spike S8) describes the emulated Quest 3.
  const platform = await waitFor(
    'platform report',
    () => evalInApp('window.__platform.mine && window.__platform.mine.inputs.length > 0 ? window.__platform.mine : null'),
    10000,
  ).catch(() => null);
  check(
    'Platform report lists the session',
    platform !== null && platform.hzSource === 'reported' && platform.canSetRate && platform.inputs.some((i) => i.includes('controller')),
    platform
      ? `${platform.hz} Hz ${platform.hzSource}, multiview ${platform.multiview}, layers ${platform.layers}, ${platform.buffer}, [${platform.inputs.join('; ')}], features [${platform.features.join(', ')}]`
      : 'none',
  );

  // 3. Both hands squeezed take the paddle, and the gloves are drawn on it.
  const run = () => evalInApp('window.__run.state()');
  const moveTo = (side, target, duration) =>
    iwsdk(['xr', 'animate-to'], { device: `controller-${side}`, position: toOrigin(target), duration });
  const squeeze = (side, value) =>
    iwsdk(['xr', 'set-gamepad-state'], { device: `controller-${side}`, buttons: [{ index: SQUEEZE, value }] });
  /** Where the two hands go for the blade's tip to be at `tip`: the left on the grip, over the right side. */
  const handsFor = (tip) => {
    const top = [0.3, 0.98, SEAT.z - 0.42];
    const d = tip.map((v, i) => v - top[i]);
    const l = Math.hypot(...d);
    return { top, low: top.map((v, i) => v + (d[i] / l) * 0.62) };
  };
  const reachTip = [0.62, 0.45, SEAT.z - 1.0];
  const ready = handsFor(reachTip);
  moveTo('left', ready.top, 0.3);
  moveTo('right', ready.low, 0.3);
  await sleep(600);
  squeeze('left', 1);
  squeeze('right', 1);
  const seat = evalInApp('window.__run.game.mySeat');
  const held = await waitFor(
    'the paddle in both hands',
    () => {
      const p = evalInApp(
        `({ p: window.__paddle.paddle('${seat}'), power: window.__run.game.sim.crew['${seat}'].paddle.power, left: window.__ownHands.fist('left'), right: window.__ownHands.fist('right'), locked: [window.__ownHands.locked('left'), window.__ownHands.locked('right')] })`,
      );
      return p.p.held && p.power === 1 && p.locked.every((v) => v > 0.95) && p;
    },
    8000,
  ).catch(() => null);
  /** How far a point is from the paddle's shaft. */
  const offShaft = (at, p) => {
    const d = [at[0] - p.grip.x, at[1] - p.grip.y, at[2] - p.grip.z];
    const along = d[0] * p.dir.x + d[1] * p.dir.y + d[2] * p.dir.z;
    return Math.hypot(d[0] - along * p.dir.x, d[1] - along * p.dir.y, d[2] - along * p.dir.z);
  };
  check(
    'Squeezing both grips takes the paddle, and both gloves are drawn on its shaft',
    held !== null && offShaft(held.left, held.p) < 0.04 && offShaft(held.right, held.p) < 0.04,
    held
      ? `fists ${(offShaft(held.left, held.p) * 100).toFixed(1)} and ${(offShaft(held.right, held.p) * 100).toFixed(1)} cm off the shaft`
      : 'never held',
  );
  iwsdk(['xr', 'look-at'], { device: 'headset', target: toOrigin([0.3, 0.5, SEAT.z - 1.2]) });
  await sleep(300);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-paddle.png'], {});

  // 3b. Turning the hand on the T-grip turns the blade with it, and turning it back brings the blade back.
  const turnTop = (yaw) =>
    iwsdk(['xr', 'set-transform'], {
      device: 'controller-left',
      position: toOrigin(ready.top),
      orientation: { pitch: 0, yaw, roll: 0 },
    });
  const wide = () => evalInApp(`window.__paddle.wide('${seat}')`);
  const degreesFrom = (a, b) => (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;
  /** The blade's way once two readings agree. */
  const settled = async () => {
    let last = wide();
    return waitFor(
      'the blade to settle',
      async () => {
        await sleep(300);
        const now = wide();
        const still = degreesFrom(now, last) < 0.5;
        last = now;
        return still && now;
      },
      10000,
    );
  };
  turnTop(0);
  await sleep(300);
  const straight = await settled();
  turnTop(40);
  await waitFor('the blade to start turning', () => degreesFrom(wide(), straight) > 5, 8000).catch(() => null);
  const turned = await settled();
  turnTop(0);
  await waitFor('the blade to start back', () => degreesFrom(wide(), turned) > 5, 8000).catch(() => null);
  const returned = await settled();
  check(
    'Turning the top hand 40 degrees turns the blade with it, and back',
    degreesFrom(turned, straight) > 25 && degreesFrom(turned, straight) < 55 && degreesFrom(returned, straight) < 3,
    `turned ${degreesFrom(turned, straight).toFixed(0)}°, back to ${degreesFrom(returned, straight).toFixed(1)}°`,
  );

  // 3c. The hands stay where they took hold: a hand pulled far off along the shaft still holds on, the gloves stay on the paddle,
  //     and letting go and taking hold again with the blade a little above level doesn't turn the paddle end for end.
  const holding = () =>
    evalInApp(
      `({ p: window.__paddle.paddle('${seat}'), power: window.__run.game.sim.crew['${seat}'].paddle.power, left: window.__ownHands.fist('left'), right: window.__ownHands.fist('right'), top: window.__paddle.top('${seat}') })`,
    );
  const alongShaft = (at, p) => (at[0] - p.grip.x) * p.dir.x + (at[1] - p.grip.y) * p.dir.y + (at[2] - p.grip.z) * p.dir.z;
  const place = alongShaft(holding().right, holding().p);
  const pulled = ready.top.map((v, i) => v + ((ready.low[i] - v) / 0.62) * 1.25);
  moveTo('right', pulled, 0.3);
  const stretched = await waitFor(
    'the paddle to come with the hand',
    () => {
      const h = holding();
      return h.p.spread > 0.87 && h;
    },
    8000,
  ).catch(holding);
  check(
    'A hand pulled 63 cm further along the shaft still holds on, with both gloves on the paddle',
    stretched.power === 1 &&
      offShaft(stretched.left, stretched.p) < 0.04 &&
      Math.abs(alongShaft(stretched.right, stretched.p) - stretched.p.spread) < 0.04,
    `held ${(place * 100).toFixed(0)} cm down, then ${(stretched.p.spread * 100).toFixed(0)}; power ${stretched.power}`,
  );
  const levelLow = [ready.top[0] + 0.62, ready.top[1] + 0.06, ready.top[2]];
  moveTo('right', levelLow, 0.3);
  const level = await waitFor(
    'the paddle to come level',
    () => {
      const h = holding();
      return h.p.dir.x > 0.97 && h;
    },
    8000,
  ).catch(holding);
  squeeze('right', 0);
  await waitFor('one hand to let go', () => holding().power < 1, 8000).catch(() => null);
  squeeze('right', 1);
  await waitFor('it to take hold again', () => holding().power === 1, 8000).catch(() => null);
  await sleep(600);
  const retaken = holding();
  check(
    'Taking hold again with the lower hand the higher of the two leaves the paddle the same way round',
    level.top === 'left' && retaken.top === 'left' && retaken.power === 1 && retaken.p.dir.x > 0.9,
    `the blade's way ${level.p.dir.x.toFixed(2)}, then ${retaken.p.dir.x.toFixed(2)}; ${retaken.top} hand on the T-grip`,
  );
  // A controller the headset loses for a moment keeps hold, and the paddle is as it was once it is back.
  iwsdk(['xr', 'set-connected'], { device: 'controller-right', connected: false });
  const lost = await waitFor(
    'the headset to lose the right controller',
    () => {
      const h = evalInApp(
        `({ unseen: window.__grip.state.right.unseen, power: window.__run.game.sim.crew['${seat}'].paddle.power, shown: window.__ownHands.shown() })`,
      );
      return h.unseen > 0 && h;
    },
    8000,
  ).catch(() => null);
  iwsdk(['xr', 'set-connected'], { device: 'controller-right', connected: true });
  squeeze('right', 1);
  await waitFor('the right controller back', () => evalInApp('window.__grip.state.right.unseen') === 0, 8000).catch(() => null);
  await sleep(600);
  const found = holding();
  check(
    'A controller lost from sight for a moment keeps hold of the paddle, glove and all',
    lost?.power === 1 && lost.shown.includes('right') && found.power === 1 && found.top === 'left' && found.p.dir.x > 0.9,
    `${JSON.stringify(lost)}, then power ${found.power}, ${found.top} hand on the T-grip`,
  );
  moveTo('right', ready.low, 0.3);
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.2, z: 0 }, orientation: { pitch: 0, yaw: 0, roll: 0 } });

  // 4. Forward strokes with the controllers push off from the bank and get
  //    her going, and the computer paddler joins in on the other side.
  const earlier = run().gen;
  evalInApp("(window.__run.ask('restart'), true)");
  const before = await waitFor('a fresh run', () => run().gen !== earlier && run().darkness < 0.05 && run(), 15000);
  let mate = null;
  let strokes = 0;
  const strokeTo = async (tip, seconds) => {
    // The left hand stays where it is on the grip: only the lower one swings the blade. A blade that rests
    // in the water between moves is a brake, so go straight on.
    const from = Date.now();
    moveTo('right', handsFor(tip).low, seconds);
    await sleep(Math.max(0, seconds * 1000 - (Date.now() - from)));
  };
  let going = before;
  for (let i = 0; i < 12 && !(going.speed > 0.35 && !going.moored && mate?.kind === 'forward'); i++) {
    await strokeTo([0.62, 0.45, SEAT.z - 1.0], 0.4);
    await strokeTo([0.62, -0.32, SEAT.z - 0.95], 0.2);
    await strokeTo([0.62, -0.32, SEAT.z + 0.05], 0.8);
    mate = evalInApp('window.__paddle.computer()');
    await strokeTo([0.62, 0.45, SEAT.z + 0.05], 0.2);
    strokes++;
    going = run();
  }
  check(
    'Forward strokes with the controllers push off and get the canoe going',
    before.moored && !going.moored && going.speed > 0.35 && going.s > before.s,
    `${strokes} strokes: ${going.speed.toFixed(2)} m/s, ${(going.s - before.s).toFixed(1)} m down the river`,
  );
  check('The computer paddler joins in on the other side', mate?.kind === 'forward' && mate.side === 'left', JSON.stringify(mate));

  // 4b. The blade's angle counts: edge-on it slips through the water, unless the player turns that off.
  await strokeTo([0.62, 0.45, SEAT.z - 0.6], 0.3);
  turnTop(90);
  await waitFor('the blade to turn edge-on', () => degreesFrom(wide(), straight) > 80, 8000).catch(() => null);
  await strokeTo([0.62, -0.32, SEAT.z - 0.5], 0.3);
  const bite = () => evalInApp(`window.__paddle.blade('${seat}')`);
  const bites = (what, ok) =>
    waitFor(
      what,
      () => {
        const b = bite();
        return b.under > 0.5 && ok(b.bite) && b;
      },
      10000,
    ).catch(() => ({ missed: what, ...bite() }));
  const slipping = await bites('the edge-on blade to slip', (v) => v < 0.35);
  evalInApp('window.__gameMenu.click("row-blade-1")');
  const forgiving = await bites('it to pull whichever way it faces', (v) => v === 1);
  evalInApp('window.__gameMenu.click("row-blade-0")');
  const counting = await bites('the angle to count again', (v) => v < 0.35);
  check(
    'A blade turned edge-on slips through the water, unless the menu says its angle does not count',
    !slipping.missed && !forgiving.missed && !counting.missed,
    JSON.stringify([slipping, forgiving, counting]),
  );
  turnTop(0);

  // 4c. The hands go where the canoe's side is, and the paddle stops against it instead of cutting through.
  await strokeTo([0.75, -0.2, SEAT.z - 0.5], 0.3);
  const hull = () => evalInApp('window.__paddle.hull()');
  await waitFor('the paddle to be clear of the side', () => hull().where === 'right' && !hull().touching, 8000).catch(() => null);
  await strokeTo([0.36, -0.2, SEAT.z - 0.5], 0.4);
  const stopped = await waitFor('the paddle to meet the side', () => hull().touching && hull(), 8000).catch(hull);
  iwsdk(['xr', 'look-at'], { device: 'headset', target: toOrigin([0.4, 0.3, SEAT.z - 0.6]) });
  await sleep(300);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-paddle-on-gunwale.png'], {});
  check("The paddle stops against the canoe's side", stopped.touching && stopped.where === 'right', JSON.stringify(stopped));
  await strokeTo([0.75, 0.45, SEAT.z - 0.5], 0.3);

  // 4d. Beside a bank, setting the blade on it and pushing out moves the canoe off it.
  evalInApp("(window.__run.ask('bank'), true)");
  const fromBank = () => evalInApp('(() => { const s = window.__run.game.sim; return s.river.halfAt(s.s) - s.n; })()');
  await waitFor('the canoe to be beside the bank', () => fromBank() < 1.4, 8000).catch(() => null);
  const alongside = fromBank();
  // A shove is shorter than the time between two readings from here, so the page keeps the hardest.
  evalInApp(
    `(window.__hardest = 0, window.__watching = setInterval(() => { window.__hardest = Math.max(window.__hardest, window.__paddle.blade('${seat}').shove); }, 20), true)`,
  );
  for (let i = 0; i < 6 && !(evalInApp('window.__hardest') > 30 && fromBank() > alongside + 0.15); i++) {
    await strokeTo([0.75, -0.12, SEAT.z - 0.5], 0.3);
    await strokeTo([1.35, -0.12, SEAT.z - 0.5], 0.8);
    if (i === 0) iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-shove-off.png'], {});
    await strokeTo([0.75, 0.45, SEAT.z - 0.5], 0.3);
  }
  const hardest = evalInApp('(clearInterval(window.__watching), window.__hardest)');
  check(
    'Pushing the blade against the bank shoves the canoe off it',
    hardest > 30 && fromBank() > alongside + 0.15,
    `${hardest.toFixed(0)} N, from ${alongside.toFixed(2)} to ${fromBank().toFixed(2)} m off`,
  );
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.2, z: 0 }, orientation: { pitch: 0, yaw: 0, roll: 0 } });

  squeeze('left', 0);
  squeeze('right', 0);
  await sleep(500);
  const stowed = evalInApp(`window.__paddle.paddle('${seat}').held`);
  check('Letting go clips the paddle back on the gunwale', stowed === false);

  //    Paddling on and looking to one side brings her round that way: the computer paddler steers by the player's head.
  evalInApp("(window.__run.ask('restart'), true)");
  await waitFor('a new run to steer', () => run().gen !== going.gen && run().darkness < 0.05, 15000);
  const steerFrom = run();
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.2, z: 0 }, orientation: { pitch: 0, yaw: -40, roll: 0 } });
  evalInApp("(window.__paddle.stroke('forward', 'right'), true)");
  const rightwards = await waitFor('her to come round', () => run().heading > steerFrom.heading + 0.3, 40000).catch(() => false);
  check('Looking to the right brings the canoe round to the right', rightwards, JSON.stringify(evalInApp('window.__paddle.computer()')));
  iwsdk(['xr', 'set-transform'], { device: 'headset', position: { x: 0, y: 1.2, z: 0 }, orientation: { pitch: 0, yaw: 0, roll: 0 } });
  evalInApp('(window.__paddle.stroke(null), true)');
  going = run();

  // 5. Bailing by hand: take the jug ahead of the left knee, scoop low, tip it out over the side.
  evalInApp("(window.__run.ask('restart'), true)");
  await waitFor('a new run', () => run().gen !== going.gen && run().darkness < 0.05, 15000);
  evalInApp("(window.__run.ask('fill'), true)");
  await sleep(500);
  // Rocked, the hull carries the jug on its peg and the clipped-on paddle with it.
  evalInApp(`(() => {
    const w = (window.__rocked = { tilt: 0, jug: [], paddle: [] });
    let t = 0;
    w.timer = setInterval(() => {
      const { boat } = window.__view;
      const at = (o) => boat.worldToLocal(o.position.clone()).toArray();
      const paddle = window.__paddle.mesh('${seat}');
      w.tilt = Math.max(w.tilt, Math.abs(boat.rotation.z));
      w.jug.push(at(window.__aboard.mesh()));
      w.paddle.push(at(paddle));
      window.__run.game.sim.roll = 0.15 * Math.sin((t += 0.2));
    }, 20);
    return true;
  })()`);
  await sleep(2500);
  const rocked = evalInApp(
    '(clearInterval(window.__rocked.timer), { tilt: window.__rocked.tilt, jug: window.__rocked.jug, paddle: window.__rocked.paddle })',
  );
  const wander = (list) => Math.max(...list.map((p) => Math.hypot(...p.map((v, i) => v - list[0][i]))));
  check(
    'The jug on its peg and the stowed paddle rock with the canoe',
    rocked.tilt > 0.04 && wander(rocked.jug) < 0.001 && wander(rocked.paddle) < 0.001,
    `tilted ${((rocked.tilt * 180) / Math.PI).toFixed(1)}°, moved ${(wander(rocked.jug) * 1000).toFixed(1)} and ${(wander(rocked.paddle) * 1000).toFixed(1)} mm in her`,
  );
  const jug = evalInApp('window.__aboard.bailer()');
  moveTo('left', jug, 0.3);
  await sleep(600);
  squeeze('left', 1);
  const jugHeld = await waitFor('the jug in hand', () => evalInApp('window.__aboard.holder()') === 'left', 5000).catch(() => false);
  moveTo('left', [-0.1, 0.25, SEAT.z - 0.3], 0.3);
  const scooped = await waitFor('the jug to fill', () => evalInApp('window.__aboard.full()'), 5000).catch(() => false);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-bailing.png'], {});
  // A hand that goes through the canoe's side leaves the jug on the inside, a little way off.
  const outside = [-0.33, 0.3, SEAT.z - 0.3];
  moveTo('left', outside, 0.3);
  const inside = await waitFor(
    'the jug to be held back',
    () => {
      const at = evalInApp('window.__aboard.bailer()');
      return at[0] < -0.15 && at[0] > outside[0] + 0.03 && at;
    },
    5000,
  ).catch(() => null);
  check(
    "The jug stops against the inside of the canoe's side",
    inside !== null,
    inside ? `jug at ${fmt(inside)}, hand at ${fmt(outside)}` : 'never',
  );
  const wet = run().water;
  // Up over the gunwale, then out.
  moveTo('left', [-0.3, 0.7, SEAT.z - 0.3], 0.3);
  await sleep(500);
  moveTo('left', [-0.85, 0.7, SEAT.z - 0.3], 0.3);
  const thrownOut = await waitFor('water over the side', () => evalInApp('window.__aboard.bails()') > 0, 5000).catch(() => false);
  squeeze('left', 0);
  check(
    'The jug fills low in the canoe and empties over the side',
    jugHeld && scooped && thrownOut && run().water < wet - 4,
    `held ${jugHeld}, filled ${scooped}, emptied ${thrownOut}: ${wet.toFixed(0)} to ${run().water.toFixed(0)} litres`,
  );
  iwsdk(['xr', 'set-device-state'], {});

  // 6. Pinned on a rock: a tip says what to do, and leaning to it and
  //    shoving, with the computer paddler doing its half, gets her off.
  evalInApp("(window.__run.ask('config', { river: 'granite' }), true)");
  await waitFor('Granite Creek', () => run().config.river === 'granite' && run().darkness < 0.05, 30000);
  evalInApp("(window.__run.ask('pin'), true)");
  const pinned = await waitFor('the pin tip', () => (run().pinned >= 0 ? evalInApp('window.__signs.tip') : null), 8000).catch(() => '');
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-pinned.png'], {});
  evalInApp("(window.__paddle.stroke('pry', 'left', -0.28), true)");
  const freed = await waitFor('her to come free', () => run().pinned < 0, 25000).catch(() => false);
  evalInApp('(window.__paddle.stroke(null), true)');
  check(
    'Pinned on a rock, leaning to it and shoving together gets her off',
    pinned.includes('lean left') && freed,
    `"${pinned}", freed ${freed}`,
  );

  // 7. Thrown out: the view moves to the water beside the gunwale, and the
  //    computer paddler pulls the player back in.
  evalInApp("(window.__run.ask('fall'), true)");
  const swim = await waitFor(
    'the player in the water',
    () => {
      const h = evalInApp('window.__seat.head()');
      return run().overboard && Math.abs(h[0]) > 0.6 && h;
    },
    8000,
  ).catch(() => null);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-overboard.png'], {});
  const aboard = await waitFor('the player to be pulled in', () => run().overboard === null, 25000).catch(() => false);
  await sleep(500);
  const back = evalInApp('window.__seat.head()');
  check(
    'A player in the water is beside the canoe until their crewmate pulls them back in',
    swim !== null && aboard && Math.abs(back[0]) < 0.1,
    swim ? `in the water at ${fmt(swim)}, then at ${fmt(back)}` : 'never in the water',
  );

  // 8. A capsize goes dark and comes back upright at the last eddy.
  evalInApp("(window.__run.ask('eddy'), true)");
  await sleep(500);
  const atEddy = run();
  evalInApp("(window.__run.ask('capsize'), true)");
  const dark = await waitFor('the dark', () => run().darkness > 0.95, 8000).catch(() => false);
  const up = await waitFor('light again', () => run().phase === 'running' && run().darkness < 0.05 && run(), 20000).catch(run);
  check(
    'A capsize goes dark and comes back upright at the last eddy',
    dark && up.phase === 'running' && up.capsizes === atEddy.capsizes + 1 && Math.abs(up.s - atEddy.s) < 12 && up.water < 5,
    `dark ${dark}, back at ${up.s.toFixed(0)} m (eddy at ${atEddy.s.toFixed(0)} m)`,
  );

  // 9. The take-out: the result shows, and Restart in the menu starts again.
  evalInApp(`(() => {
    const { sim, river } = window.__run.game;
    const at = { x: 0, z: 0 };
    river.toWorld(river.spec.finish - 0.5, 0, at);
    sim.reset(at.x, at.z, river.headingAt(river.spec.finish));
    return true;
  })()`);
  const done = await waitFor('the result', () => evalInApp('window.__signs.result') && run(), 20000).catch(() => null);
  await sleep(500);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-result.png'], {});
  check(
    'Passing the take-out finishes the run and shows the result',
    done?.phase === 'finished' && done.result !== null,
    JSON.stringify(done?.result),
  );
  // Sent at the far shore as fast as anyone goes: she must stop at it, on the water.
  const movedBefore = evalInApp(`(() => {
    const { game, stats } = window.__run;
    const { sim, river } = game;
    const at = { x: 0, z: 0 };
    river.toWorld(river.length, 0, at);
    sim.reset(at.x, at.z, river.headingAt(river.length));
    sim.vx = Math.sin(sim.heading) * 3.5;
    sim.vz = -Math.cos(sim.heading) * 3.5;
    return stats.movedFor;
  })()`);
  await waitFor('ten seconds on the river', () => evalInApp('window.__run.stats.movedFor') > movedBefore + 10, 120000);
  const atEnd = evalInApp(`(() => {
    const { sim, river } = window.__run.game;
    river.locate(sim.x, sim.z, -1, river.loc);
    return { shore: river.halfAt(sim.s) - river.outBy(river.loc), speed: sim.speed };
  })()`);
  check(
    'The shore past the take-out stops the canoe on the water',
    atEnd.shore > 0 && atEnd.speed < 1.5,
    `${atEnd.shore.toFixed(1)} m of water left, ${atEnd.speed.toFixed(2)} m/s`,
  );
  await menuButtonPress();
  await sleep(500);
  await rayClick(elementPosition('menu-panel', 'menu-restart'));
  const again = await waitFor('the next run', () => run().phase === 'ready' && run().darkness < 0.05 && run(), 15000).catch(run);
  check(
    'Restart in the game menu puts the canoe back at the start with the clock at nought',
    again.phase === 'ready' && again.clock === 0 && again.moored && !evalInApp('window.__gameMenu.open'),
    `${again.phase}, clock ${again.clock}, menu ${evalInApp('window.__gameMenu.open') ? 'open' : 'closed'}`,
  );
  iwsdk(['xr', 'set-device-state'], {});

  // 10. Spike S9: tracked hands take the paddle by pinching (the emulator's
  //     hands can pinch but not make a fist; fists are unit-tested).
  iwsdk(['xr', 'set-input-mode'], { mode: 'hand' });
  await sleep(500);
  for (const side of ['left', 'right']) iwsdk(['xr', 'set-select-value'], { device: `hand-${side}`, value: 1 });
  const pinched = await waitFor(
    'a pinch on the paddle',
    () => evalInApp(`window.__run.game.sim.crew['${seat}'].paddle.power`) === 1,
    8000,
  ).catch(() => false);
  check('Tracked hands take the paddle by pinching', pinched);
  for (const side of ['left', 'right']) iwsdk(['xr', 'set-select-value'], { device: `hand-${side}`, value: 0 });
  iwsdk(['xr', 'set-input-mode'], { mode: 'controller' });
  await sleep(300);

  // 11. Perf log.
  const rows = evalInApp('window.__perf.recorder.rows.length');
  check('Perf CSV is recording', rows > 2, `${rows - 1} rows`);

  // 12. A runtime without the frame-rate API (desktop browsers over Link may
  //    lack it): the game skips the request and measures the rate instead.
  iwsdk(['xr', 'exit'], {});
  await waitFor('XR session to end', () => !iwsdk(['xr', 'status'], {}).result.sessionActive, 10000);
  await sleep(2500);
  const flatHz = evalInApp("window.__perf.recorder.rows.at(-1).split(',')[1]");
  check('Leaving VR stops budgeting frames at the headset rate', flatHz === '60', `latest perf row at ${flatHz} Hz`);
  evalInApp(`(() => {
    const proto = Object.getPrototypeOf(window.__debug.world.session ?? {}) ?? {};
    const target = window.XRSession?.prototype ?? proto;
    Object.defineProperty(target, 'frameRate', { configurable: true, get: () => undefined });
    Object.defineProperty(target, 'supportedFrameRates', { configurable: true, get: () => undefined });
    Object.defineProperty(target, 'updateTargetFrameRate', { configurable: true, value: undefined });
  })()`);
  const pcStart = Date.now();
  await waitFor('XR offer', () => iwsdk(['xr', 'status'], {}).result.sessionOffered, 10000);
  iwsdk(['xr', 'enter'], {});
  const pcRateLog = await waitFor(
    'frame-rate log',
    () => iwsdk(['browser', 'logs'], { count: 200, since: pcStart }).result.find((e) => e.message.includes('[FrameRate] supported')),
    15000,
  ).catch(() => null);
  check('No rate request without the frame-rate API', pcRateLog?.message.includes('requesting=none') === true, pcRateLog?.message);
  const pcPlatform = await waitFor(
    'measured platform report',
    () => evalInApp("window.__platform.mine && window.__platform.mine.hzSource === 'measured' ? window.__platform.mine : null"),
    // The measurement needs 30 frames (src/perf/refresh-rate.ts): at a second a frame, 12 s isn't enough.
    Math.max(12000, 40 * slowestFrameMs()),
  ).catch(() => null);
  check(
    'Refresh rate is measured instead',
    pcPlatform !== null && pcPlatform.hz > 0 && !pcPlatform.canSetRate,
    pcPlatform ? `~${pcPlatform.hz} Hz` : `report ${JSON.stringify(evalInApp('window.__platform.mine'))}`,
  );
  // Hold the left wrist up to see the HUD's platform lines.
  iwsdk(['xr', 'animate-to'], { device: 'controller-left', position: toOrigin([-0.03, 1.38, -0.3]), duration: 0.3 });
  iwsdk(['xr', 'look-at'], { device: 'headset', target: { x: -0.03, y: 1.4, z: -0.3 } });
  await sleep(800);
  iwsdk(['browser', 'screenshot', '--output-file', 'artifacts/xr-pcvr-hud.png'], {});

  // The game draws its own gloves; IWSDK's controller and hand models (from
  // a CDN, which CI's runners can reach) must not load behind them.
  const inputModels = evalInApp('window.__ownHands.inputModels()');
  check("IWSDK's controller and hand models stay unloaded", inputModels.length === 0, `loaded: ${inputModels.join(', ') || 'none'}`);

  // Console.
  const { result: logs } = iwsdk(['browser', 'logs'], { level: 'error', count: 20, since: startedAt });
  // Controller models come from a CDN the cloud test runner can't reach; a
  // headset can. Ignore only those fetch failures.
  const errors = logs
    .map((entry) => entry.message)
    .filter((m) => !(m.includes('ERR_TUNNEL_CONNECTION_FAILED') || m.includes('webxr-input-profiles')))
    // Module requests cancelled by the page reload at the start of the test.
    .filter((m) => !m.includes('net::ERR_ABORTED'));
  check('No console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`ERROR  ${error.message}`);
  // Stopped by the browser, not by a failed check: CI may run it again.
  const retry = error.stalled === true && results.every((r) => r.pass);
  if (retry) console.error(`The emulated browser stopped answering after ${results.length} passed checks (exit ${STALLED}).`);
  if (process.env.GITHUB_ACTIONS) {
    const title = retry ? 'XR test stopped: the emulated browser stopped answering' : 'XR test aborted';
    console.log(`::${retry ? 'warning' : 'error'} title=${title}::${error.message}`.replace(/\r?\n/g, ' '));
  }
  process.exitCode = retry ? STALLED : 1;
});
