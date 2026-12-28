#!/usr/bin/env node
/**
 * Two-player network test (spike S4). Builds nothing itself: run `npm run
 * build` first. Starts the local lobby and `vite preview` (which proxies
 * /parties to the lobby), opens the game in two separate browser profiles,
 * joins both to one crew, and checks:
 *
 * - both reach "connected" over a direct WebRTC data channel;
 * - a third player is turned away (two-player crews);
 * - a pose sent by one arrives intact at the other, fingers too;
 * - the crewmate moves smoothly while the sender walks in a circle;
 * - the same at about 150 ms RTT with jitter and 1% loss (simulated);
 * - when the host leaves, the other player becomes host and can be rejoined;
 * - voice (spike S5): Chromium's fake microphone (a periodic beep) reaches the
 *   crewmate, muting silences it, and the loopback route starts;
 * - one canoe for two: either player's strokes move it, both see it in the
 *   same place, and rescues, bailing, bags, capsizes, restarts and seat
 *   swaps reach both, on a clean link, after a rejoin and at 150 ms RTT;
 * - the crew lifecycle (spike S10): stepping away, going quiet and a broken
 *   connection;
 * - the practice crewmate paddles along, hauls the player in and bails.
 *
 * Add a check for each feature that two players share (see the building
 * skill in .claude/skills/): what the guest does reaches the host, and both
 * see the host's result, on a clean link and at 150 ms RTT.
 *
 * Writes measured RTT, packet rate and route to artifacts/net-report.json.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PREVIEW_PORT = 4173;
// The IWSDK Vite plugin serves HTTPS with a local development certificate.
const BASE = `https://localhost:${PREVIEW_PORT}/`;
const QUIET = 'hud=0&river=willow&tips=0';

/** How far apart the two players' canoes may be at the same moment, m and degrees, and how far the guest's may jump in a frame, m. */
const LOCAL = { median: 0.1, worst: 0.35, turn: 5, jump: 0.12 };
const LAGGED = { median: 0.15, worst: 0.5, turn: 8, jump: 0.15 };

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!pass && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Net check failed::${name}${detail ? ` (${detail})` : ''}`.replace(/\r?\n/g, ' '));
  }
}

const children = [];
function start(command, args, readyText) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env, detached: true });
    children.push(child);
    let output = '';
    const timer = setTimeout(() => reject(new Error(`${command} ${args.join(' ')} did not start:\n${output}`)), 30000);
    const onData = (data) => {
      output += data;
      if (output.includes(readyText)) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`${command} exited with ${code}:\n${output}`)));
  });
}

async function waitFor(label, fn, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

const state = (page) => page.evaluate(() => window.__net?.session.state ?? 'loading');

async function openPlayer(browser, query, initScript) {
  // A small window keeps software rendering of four pages fast enough for the
  // frame-by-frame motion checks.
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 320, height: 200 } });
  const page = await context.newPage();
  if (initScript) {
    await page.addInitScript(initScript);
  }
  if (process.env.THROTTLE) {
    // Slow the page's CPU, to see how the timing checks fare on a slow CI runner.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE) });
  }
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (/^\[(Net|Run|Bot)\]/.test(m.text())) console.log(`    ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?${QUIET}&${query}`);
  await waitFor('the game to load', async () => (await state(page)) !== 'loading', 60000);
  return { context, page, errors };
}

/** How late timers fire on `page` while it draws: the median, ms. */
const timerLateness = (page) =>
  page.evaluate(async () => {
    const late = [];
    for (let i = 0; i < 25; i++) {
      const start = performance.now();
      const wait = 60 + Math.random() * 20;
      await new Promise((resolve) => setTimeout(resolve, wait));
      late.push(performance.now() - start - wait);
    }
    return late.sort((a, b) => a - b)[12];
  });

/**
 * Sender walks its head around a 0.5 m circle at 1 rad/s; the receiver
 * records what it draws each frame. A visible backward step reads as judder.
 */
async function measureMotion(sender, receiver, seconds) {
  await sender.page.evaluate(() => {
    const pose = {
      head: { px: 0, py: 1.6, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      left: { px: -0.2, py: 1.1, pz: -0.3, qx: 0, qy: 0, qz: 0, qw: 1 },
      right: { px: 0.2, py: 1.1, pz: -0.3, qx: 0, qy: 0, qz: 0, qw: 1 },
      flags: 3,
    };
    const t0 = performance.now();
    // When each packet went out, by the sender's clock (the last few hundred).
    const sends = (window.__testSends = []);
    // Evaluated at send time, so each packet's timestamp matches its pose.
    window.__net.setTestPose((now) => {
      sends.push(now);
      if (sends.length > 400) sends.shift();
      const t = (now - t0) / 1000;
      pose.head.px = 0.5 * Math.cos(t);
      pose.head.pz = 0.5 * Math.sin(t);
      return pose;
    });
  });
  await new Promise((r) => setTimeout(r, 600)); // fill the jitter buffer
  // Until then the receiver can still be drawing its way from the last pose
  // onto the circle: on a slow runner with 150 ms RTT, 600 ms isn't always
  // enough. Start once three frames in a row are on the circle (or after 3 s).
  await receiver.page.evaluate(
    () =>
      new Promise((resolve) => {
        let onCircle = 0;
        const end = performance.now() + 3000;
        const frame = () => {
          const p = window.__net.remotePose();
          onCircle = p && Math.abs(Math.hypot(p.head.px, p.head.pz) - 0.5) < 0.01 ? onCircle + 1 : 0;
          if (onCircle >= 3 || performance.now() > end) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
  );
  const before = await netStats(receiver.page);
  const sentFrom = await sender.page.evaluate(() => performance.now());
  // At least `seconds`, and on a slow runner (from six frames a second down to two) on until there are enough
  // frames to judge, up to ten times as long: the checks need 20 of them.
  const samples = await receiver.page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const out = [];
        const start = performance.now();
        const frame = () => {
          const p = window.__net.remotePose();
          if (p) out.push([p.head.px, p.head.pz, performance.now(), window.__net.remoteAtMs, window.__net.lateFrames]);
          const took = performance.now() - start;
          if (took < ms || (out.length < 25 && took < ms * 10)) requestAnimationFrame(frame);
          else resolve(out);
        };
        frame();
      }),
    seconds * 1000,
  );
  // Angle along the circle for each drawn frame; it should only ever advance,
  // at an even speed (1 rad/s) against the time the drawn pose describes.
  // That time, not when this callback ran: the test's frame callback can run
  // before or after the game's in a frame, and on a slow page frames take
  // 100 ms or more, so callback times would make even motion look jerky.
  const angles = samples.map(([x, z]) => Math.atan2(z, x));
  let backwards = 0;
  const backSteps = [];
  let maxRate = 0;
  let maxGapMs = 0;
  const rates = [];
  let last = 0;
  let lastFrom = 0;
  let starved = 0;
  for (let i = 1; i < angles.length; i++) {
    let d = angles[i] - angles[last];
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    // Ignore backward steps under 15 mm: a sender frame hitch or a lost packet
    // can make the brief extrapolation overshoot by about a centimetre.
    if (d < -0.03) {
      backwards++;
      backSteps.push(`${i}:${d.toFixed(4)}`);
    }
    const dt = samples[i][3] - samples[last][3];
    maxGapMs = Math.max(maxGapMs, samples[i][2] - samples[i - 1][2]);
    if (dt < 8) continue; // the same game frame read twice; measure over the next
    // A frame drawn with no packet to draw towards (late: the pose buffer ran dry and held the last pose) and
    // the catch-up once one comes judge the sender's stall, not the drawing: on slow runners the sender's page has
    // stopped for one to three seconds (packets 3.6 s apart under the simulated lag), longer than any buffer can
    // hide, and the next frame jumps to where it should be (fastest 4 to 12 rad/s, nine nightly failures from
    // 2026-11-24 to 12-13). Speed is judged over the frames the buffer could draw smoothly; backward steps and the
    // circle over every frame.
    if (samples[i][4] > samples[lastFrom][4]) {
      starved++;
    } else {
      rates.push((d * 1000) / dt);
      maxRate = Math.max(maxRate, (d * 1000) / dt);
    }
    lastFrom = last;
    last = i;
  }
  const radiusError = Math.max(...samples.map(([x, z]) => Math.abs(Math.hypot(x, z) - 0.5)));
  rates.sort((a, b) => a - b);
  const median = rates[Math.floor(rates.length / 2)] ?? 0;
  // How far off the circle a drawn pose may be. The receiver draws straight lines between the poses it was sent,
  // and a straight line between two points of a circle cuts inside it: by 0.03 mm for packets 22 ms apart (45 Hz,
  // a headset), by 9 mm for packets 375 ms apart (a page sends one with each frame, and a slow runner draws a
  // frame that seldom), by 35 mm when one of those is lost. That much is geometry, not judder, so the 20 mm
  // allowance grows with the widest gap between the packets the receiver had to draw from: the sender's own
  // record of when it sent them, a lost packet joining the gaps on either side of it.
  const after = await netStats(receiver.page);
  const sends = await sender.page.evaluate(() => window.__testSends);
  const lost = Math.max(0, after.lost - before.lost);
  // The receiver draws the past, so the first frames were drawn from packets sent before the sampling began.
  const from = sentFrom - Math.max(before.renderDelayMs, after.renderDelayMs) - 100;
  let first = sends.findIndex((t) => t > from);
  first = Math.max(0, (first < 0 ? sends.length : first) - 1);
  let packetGapMs = 0;
  for (let i = first; i + 1 + lost < sends.length; i++) {
    packetGapMs = Math.max(packetGapMs, sends[i + 1 + lost] - sends[i]);
  }
  const chord = 0.5 * (1 - Math.cos(packetGapMs / 2000)); // 0.5 m circle at 1 rad/s
  const radiusAllowed = Math.max(0.02, chord + 0.01);
  return {
    frames: samples.length,
    backwards,
    backSteps,
    maxRate,
    median,
    maxGapMs,
    radiusError,
    radiusAllowed,
    packetGapMs,
    lost,
    starved,
  };
}

/** What a motion check found, for its line in the log. */
function motionDetail(m) {
  return (
    `${m.frames} frames, ${m.backwards} backward steps ${m.backSteps.join(' ')}, fastest ${m.maxRate.toFixed(2)} rad/s vs median ${m.median.toFixed(2)} ` +
    `(${m.starved} steps after a dry buffer not judged), ` +
    `longest frame ${m.maxGapMs.toFixed(0)} ms, off circle by ${(m.radiusError * 1000).toFixed(1)} mm ` +
    `(${(m.radiusAllowed * 1000).toFixed(0)} mm allowed: packets up to ${m.packetGapMs.toFixed(0)} ms apart, ${m.lost} lost)`
  );
}

/** Loudest level of the crewmate's voice over `ms`. */
function peakVoiceLevel(page, ms) {
  return page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        let peak = 0;
        const end = performance.now() + duration;
        const tick = () => {
          peak = Math.max(peak, window.__net.voice.remoteLevel());
          if (performance.now() < end) setTimeout(tick, 10);
          else resolve(peak);
        };
        tick();
      }),
    ms,
  );
}

/**
 * Wait until pose packets flow both ways. A freshly loaded page connects
 * before its first frames, so on a slow runner it can be seconds before it
 * sends poses or picks anything up.
 */
async function waitForPoses(pages, count = 30) {
  const received = () => Promise.all(pages.map((p) => p.page.evaluate(() => window.__net.received)));
  const start = await received();
  await waitFor('pose packets both ways', async () => (await received()).every((n, i) => n - start[i] >= count), 20000);
}

/** The canoe and the run as `page` has them. */
const run = (page) => page.evaluate(() => window.__run.state());
const both = (pages) => Promise.all(pages.map((p) => run(p.page)));

/** Paddle `page`'s own seat by script (null stops). */
const stroke = (page, kind, side = 'right', lean = 0) => page.evaluate((a) => window.__paddle.stroke(...a), [kind, side, lean]);

/**
 * Both pages write down where their canoe is, by the wall clock, for
 * `seconds`; returns how far apart the two were at the same moments (m and
 * degrees), and the largest step the guest's canoe took beyond its own
 * speed (m), which a player would see as a jump.
 */
async function compareCanoes(host, guest, seconds) {
  const record = (page) =>
    page.evaluate(
      (ms) =>
        new Promise((resolve) => {
          const out = [];
          const end = performance.now() + ms;
          const tick = () => {
            // Stamped with when the canoe moved, not when this callback runs: whether that is before or
            // after the game's turn differs from page to page, and at 4 frames a second it is half a metre.
            const { sim } = window.__run.game;
            const { movedAt, movedFor } = window.__run.stats;
            const at = performance.timeOrigin + movedAt;
            if (out.at(-1)?.[0] !== at) out.push([at, sim.x, sim.z, sim.heading, sim.speed, movedFor]);
            if (performance.now() < end) requestAnimationFrame(tick);
            else resolve(out);
          };
          tick();
        }),
      seconds * 1000,
    );
  const [h, g] = await Promise.all([record(host.page), record(guest.page)]);
  const gaps = [];
  let turn = 0;
  let j = 0;
  for (const [t, x, z, heading] of g) {
    while (j + 1 < h.length && h[j + 1][0] < t) j++;
    if (j + 1 >= h.length || h[j][0] > t) continue;
    const k = (t - h[j][0]) / (h[j + 1][0] - h[j][0]);
    const at = (i) => h[j][i] + (h[j + 1][i] - h[j][i]) * k;
    gaps.push(Math.hypot(at(1) - x, at(2) - z));
    turn = Math.max(turn, (Math.abs(at(3) - heading) * 180) / Math.PI);
  }
  let jump = 0;
  for (let i = 1; i < g.length; i++) {
    const moved = Math.hypot(g[i][1] - g[i - 1][1], g[i][2] - g[i - 1][2]);
    jump = Math.max(jump, moved - Math.max(g[i][4], g[i - 1][4]) * (g[i][5] - g[i - 1][5]));
  }
  gaps.sort((a, b) => a - b);
  // How far the canoe goes between two frames, on the slower page: the host moves it a whole frame at a time, so
  // the guest can't agree with it more closely than a part of that. 4 cm at 50 frames a second, 50 cm at 4.
  const strides = (rows) =>
    rows
      .slice(1)
      .map((r, i) => ((r[0] - rows[i][0]) / 1000) * r[4])
      .sort((x, y) => x - y);
  const [hs, gs] = [strides(h), strides(g)];
  const stride = Math.max(hs[hs.length >> 1] ?? 0, gs[gs.length >> 1] ?? 0);
  const longest = Math.max(hs.at(-1) ?? 0, gs.at(-1) ?? 0);
  return { stride, longest, frames: gaps.length, median: gaps[gaps.length >> 1] ?? Infinity, worst: gaps.at(-1) ?? Infinity, turn, jump };
}

/**
 * One canoe for two: both paddles push it, both players see it in the same
 * place, and what one does (a restart, a rescue, a bag, a seat) reaches the
 * other. The host decides (docs/networking.md).
 */
async function riverChecks(host, guest, label, allowed) {
  const pages = [host, guest];
  // Poses set by the checks before would hide the paddlers' own.
  await Promise.all(pages.map((p) => p.page.evaluate(() => window.__net.setTestPose(null))));
  const gen = (await run(host.page)).gen;
  await guest.page.evaluate(() => window.__run.ask('restart'));
  const fresh = await waitFor(
    'a new run on both pages',
    async () => {
      const s = await both(pages);
      return s.every((r) => r.gen !== gen) && s[0].gen === s[1].gen && s.every((r) => r.phase === 'ready' && r.moored && r.darkness < 0.05)
        ? s
        : null;
    },
    15000,
  ).catch(() => both(pages));
  check(
    `The guest's Restart puts both players at the start of the same run, in different seats (${label})`,
    fresh[0].gen === fresh[1].gen &&
      fresh[0].seat !== fresh[1].seat &&
      fresh[0].config.river === fresh[1].config.river &&
      fresh.every((r) => r.moored),
    `${fresh[0].config.river}: host ${fresh[0].seat}, guest ${fresh[1].seat}, runs ${fresh[0].gen} and ${fresh[1].gen}`,
  );

  // The guest alone pushes off: it has to reach the host's canoe to count.
  await stroke(guest.page, 'forward', 'left');
  const off = await waitFor("the guest's strokes to move the canoe", async () => {
    const s = await both(pages);
    return s.every((r) => !r.moored && r.speed > 0.3) ? s : null;
  }).catch(() => both(pages));
  check(
    `The guest's strokes push the shared canoe off (${label})`,
    off.every((r) => !r.moored && r.speed > 0.3),
    `host ${off[0].speed.toFixed(2)} m/s, guest ${off[1].speed.toFixed(2)} m/s`,
  );
  await stroke(host.page, 'forward', 'right');
  await host.page.waitForTimeout(2000);
  const sync = await compareCanoes(host, guest, 5);
  const now = await both(pages);
  check(
    `Both players see the canoe in the same place, without jumps (${label})`,
    sync.frames > 15 &&
      sync.median < allowed.median + sync.stride / 4 &&
      sync.worst < allowed.worst + sync.longest &&
      sync.turn < allowed.turn &&
      sync.jump < allowed.jump + sync.stride / 4,
    `apart by ${(sync.median * 100).toFixed(1)} cm (worst ${(sync.worst * 100).toFixed(1)}), ${sync.turn.toFixed(1)}°, biggest jump ${(sync.jump * 100).toFixed(1)} cm, over ${sync.frames} frames of ${(sync.stride * 100).toFixed(0)} cm (longest ${(sync.longest * 100).toFixed(0)}) at ${now[0].speed.toFixed(1)} m/s`,
  );
  // Each sees the other's paddle in their hands.
  const paddles = await Promise.all(pages.map((p, i) => p.page.evaluate((seat) => window.__paddle.paddle(seat), now[1 - i].seat)));
  check(
    `Each player sees the other's paddle at work (${label})`,
    paddles.every((p) => p.held),
    JSON.stringify(paddles.map((p) => p.held)),
  );
  await Promise.all(pages.map((p) => stroke(p.page, null)));

  // The host falls in; the guest pulls them out.
  await host.page.evaluate(() => window.__run.ask('fall'));
  const inWater = await waitFor(
    'the host in the water, on both pages',
    async () => {
      const s = await both(pages);
      return s.every((r) => r.overboard === now[0].seat) ? s : null;
    },
    8000,
  ).catch(() => null);
  await guest.page.evaluate(() => window.__paddle.chore('haul'));
  const pulled = await waitFor('the host pulled in', async () => (await both(pages)).every((r) => r.overboard === null), 8000).catch(
    () => false,
  );
  await guest.page.evaluate(() => window.__paddle.chore(''));
  check(
    `A player who falls in is pulled out by their crewmate (${label})`,
    inWater !== null && pulled,
    `fell ${inWater !== null}, pulled in ${pulled}`,
  );

  // Bailing by the guest lowers the water both have aboard.
  await host.page.evaluate(() => window.__run.ask('fill'));
  await waitFor('water aboard', async () => (await both(pages)).every((r) => r.water > 60), 8000).catch(() => null);
  await guest.page.evaluate(() => window.__paddle.chore('bail'));
  const bailed = await waitFor('the water to go down', async () => (await both(pages)).every((r) => r.water < 65), 15000).catch(
    () => false,
  );
  await guest.page.evaluate(() => window.__paddle.chore(''));
  check(
    `The guest bails the canoe for both (${label})`,
    bailed,
    `host ${(await run(host.page)).water.toFixed(0)}, guest ${(await run(guest.page)).water.toFixed(0)} litres`,
  );

  // A bag the guest takes counts for both.
  await guest.page.evaluate(() => window.__run.ask('pack', 0));
  const bag = await waitFor('the bag aboard', async () => (await both(pages)).every((r) => r.packs[0] === 1), 5000).catch(() => false);
  check(`A bag the guest picks up is aboard for both (${label})`, bag);

  // A capsize takes both under and back to the same eddy.
  await guest.page.evaluate(() => window.__run.ask('capsize'));
  const under = await waitFor('the dark on both pages', async () => (await both(pages)).every((r) => r.darkness > 0.9), 8000).catch(
    () => false,
  );
  const up = await waitFor(
    'both upright again',
    async () => {
      const s = await both(pages);
      return s.every((r) => r.phase === 'running' && r.darkness < 0.05) ? s : null;
    },
    15000,
  ).catch(() => both(pages));
  const gap = Math.hypot(up[0].x - up[1].x, up[0].z - up[1].z);
  check(
    `A capsize goes dark for both, and both come up in the same place (${label})`,
    under && up.every((r) => r.phase === 'running' && r.capsizes === up[0].capsizes) && gap < 0.5,
    `${gap.toFixed(2)} m apart, ${up[0].capsizes} and ${up[1].capsizes} capsizes`,
  );
}

/** Changing seats needs both to want it, and comfort mode either. */
async function wishChecks(host, guest) {
  const pages = [host, guest];
  const was = await both(pages);
  await guest.page.evaluate((seat) => window.__run.wish({ seat }), was[0].seat);
  await host.page.waitForTimeout(1000);
  const one = await both(pages);
  await host.page.evaluate((seat) => window.__run.wish({ seat }), was[1].seat);
  const swapped = await waitFor(
    'the swap',
    async () => {
      const s = await both(pages);
      return s[0].seat === was[1].seat && s[1].seat === was[0].seat ? s : null;
    },
    8000,
  ).catch(() => both(pages));
  check(
    'The paddlers swap seats once both want to, and not before',
    one[0].seat === was[0].seat && one[1].seat === was[1].seat && swapped[0].seat === was[1].seat && swapped[1].seat === was[0].seat,
    `host ${was[0].seat}, still ${one[0].seat} with one asking, then ${swapped[0].seat}`,
  );
  await guest.page.evaluate(() => window.__run.wish({ comfort: true }));
  const gentle = await waitFor(
    'the gentle river',
    async () => {
      const s = await both(pages);
      return s.every((r) => r.config.comfort) ? s : null;
    },
    10000,
  ).catch(() => null);
  await guest.page.evaluate(() => window.__run.wish({ comfort: false }));
  const back = await waitFor(
    'the usual river',
    async () => {
      const s = await both(pages);
      return s.every((r) => !r.config.comfort && r.darkness < 0.05) ? s : null;
    },
    10000,
  ).catch(() => null);
  check('A gentle river needs only one of them to ask', gentle !== null && back !== null);
}

async function lobbyChecks(browser, host, guest) {
  // Coat colours: each player's pick, told on connecting and on changing.
  const colors = async () =>
    Promise.all([host, guest].map((p) => p.page.evaluate(() => ({ mine: window.__net.color, theirs: window.__net.remoteColor }))));
  const [h0, g0] = await colors();
  // The game menu's coat swatches pick a colour.
  const pick = (g0.mine + 1) % 8;
  await guest.page.evaluate((i) => window.__gameMenu.click(`coat-${i}`), pick);
  const recolored = await waitFor(
    'the host to see the new coat',
    async () => {
      const [h] = await colors();
      return h.theirs === pick ? h : null;
    },
    3000,
  ).catch(() => null);
  check(
    'Each player sees the coat colour the other picked',
    h0.theirs === g0.mine && g0.theirs === h0.mine && recolored !== null,
    `host sees ${h0.theirs} (guest wears ${g0.mine}), guest sees ${g0.theirs} (host wears ${h0.mine}), then ${recolored ? `host sees ${recolored.theirs}` : 'no change seen'}`,
  );

  // Microphone up front, on a page that hasn't joined a crew. This page also
  // pretends to have a VR headset, for the Enter VR button.
  const solo = await openPlayer(browser, 'name=Di', () => {
    const xr = navigator.xr ?? {};
    window.__vrRequests = 0;
    xr.isSessionSupported = async (mode) => mode === 'immersive-vr';
    xr.requestSession = async (mode, options) => {
      window.__vrRequests++;
      window.__vrOptions = options;
      throw new DOMException('No headset in this test', 'NotSupportedError');
    };
    if (!navigator.xr) {
      Object.defineProperty(navigator, 'xr', { value: Object.assign(xr, { addEventListener() {}, removeEventListener() {} }) });
    }
  });
  const mic = (page) =>
    page.evaluate(() => ({
      text: document.getElementById('crew-mic').textContent,
      button: getComputedStyle(document.getElementById('crew-allow-mic')).display !== 'none',
      open: window.__net.voice.micTrack !== null,
    }));
  const before = await mic(solo.page);
  if (before.button) {
    await solo.page.evaluate(() => document.getElementById('crew-allow-mic').click());
  }
  const after = await waitFor(
    'the microphone to be allowed',
    async () => {
      const m = await mic(solo.page);
      return m.text.startsWith('Microphone allowed') ? m : null;
    },
    5000,
  ).catch(() => null);
  check(
    'A page asks for the microphone up front without keeping it open',
    after !== null && !after.button && !after.open,
    `before: "${before.text}"${before.button ? ' with the Allow button' : ''}; after: ${after ? `"${after.text}", mic ${after.open ? 'open' : 'closed'}` : 'never allowed'}`,
  );

  // The page's own Enter VR button stays once a crew is joined (the browser's
  // offer can be withdrawn then), and asks for a VR session.
  const enterVr = () =>
    solo.page.evaluate(() => {
      const b = document.getElementById('crew-enter-vr');
      return b !== null && getComputedStyle(b).display !== 'none';
    });
  const shownSolo = await waitFor('the Enter VR button', enterVr, 5000).catch(() => false);
  // Di joins a crew of her own by typing its code on the start screen's keypad.
  await solo.page.evaluate(() => {
    const s = window.__startScreen;
    s.click('start-join');
    for (const key of ['S', 'V', 'del', 'W', 'R', 'T']) {
      s.click(`key-${key}`);
    }
    s.click('start-join-go');
  });
  const typed = await waitFor(
    'Di waiting in the lobby',
    async () =>
      (await state(solo.page)) === 'waiting'
        ? solo.page.evaluate(() => ({
            page: window.__startScreen.page,
            status: window.__startScreen.text('start-crew-status'),
            title: window.__startScreen.text('start-crew-title'),
            url: location.search,
          }))
        : null,
    10000,
  ).catch(() => null);
  check(
    'The start screen joins a crew typed on its keypad',
    typed !== null &&
      typed.page === 'crew' &&
      typed.title === 'Crew SWRT' &&
      typed.status === 'Waiting for your crewmate.' &&
      typed.url.includes('room=SWRT'),
    JSON.stringify(typed),
  );
  const shownInCrew = await enterVr();
  await solo.page.evaluate(() => document.getElementById('crew-enter-vr').click());
  const requests = await waitFor('a VR session request', () => solo.page.evaluate(() => window.__vrRequests), 3000).catch(() => 0);
  check(
    'The page has its own Enter VR button, kept after joining a crew',
    shownSolo && shownInCrew && requests > 0,
    `shown ${shownSolo ? 'solo' : 'not solo'}, ${shownInCrew ? 'and' : 'but not'} in a crew; ${requests} session request(s) on click`,
  );
  // A PC browser (this one) isn't asked for WebXR Layers (sessionInitFor in src/vr-messages.ts).
  const vrOptions = await solo.page.evaluate(() => window.__vrOptions ?? null);
  check(
    'A PC VR request leaves out WebXR Layers and keeps the floor',
    vrOptions !== null && !vrOptions.optionalFeatures.includes('layers') && vrOptions.optionalFeatures.includes('local-floor'),
    JSON.stringify(vrOptions),
  );
  // A refused request says why under the button, and the button can be pressed again.
  const vrNote = await waitFor(
    "the reason VR didn't start",
    () =>
      solo.page.evaluate(() => {
        const note = document.getElementById('crew-vr-status');
        const b = document.getElementById('crew-enter-vr');
        return note && getComputedStyle(note).display !== 'none' && note.textContent.startsWith("VR didn't start")
          ? { text: note.textContent, disabled: b.disabled }
          : null;
      }),
    3000,
  ).catch(() => null);
  check(
    'A refused VR request says why on the crew panel',
    vrNote !== null && vrNote.text.includes('No headset in this test') && !vrNote.disabled,
    vrNote ? `"${vrNote.text}", button ${vrNote.disabled ? 'disabled' : 'ready'}` : 'no reason shown',
  );

  // The game menu changes the frame rate straight away, and keeps the choice.
  const hz = await solo.page.evaluate(() => {
    const m = window.__gameMenu;
    m.toggle(true);
    const before = m.selected('row-hz-2');
    m.click('row-hz-0');
    return {
      label: m.text('row-hz-label'),
      lit90Before: before,
      lit72: m.selected('row-hz-0'),
      hz: window.__settings.hz,
      stored: localStorage.getItem('whitewater.settings'),
    };
  });
  check(
    'The game menu changes the frame rate straight away',
    hz.label === 'Frame rate (Hz)' && hz.lit90Before && hz.lit72 && hz.hz === 72 && hz.stored === 'hz=72',
    JSON.stringify(hz),
  );
  await solo.page.evaluate(() => window.__gameMenu.toggle(false));

  // The start-up settings on the page's panel: taking the voice's position away saves the
  // choice in the browser and reloads the page with it.
  await solo.page.evaluate(() => {
    document.getElementById('settings-menu').open = true;
    document.getElementById('setting-voice').value = 'plain';
  });
  await Promise.all([
    solo.page.waitForNavigation({ waitUntil: 'load' }),
    solo.page.evaluate(() => document.getElementById('settings-save').click()),
  ]);
  await waitFor('the game to reload', async () => (await state(solo.page).catch(() => 'loading')) !== 'loading', 60000);
  const saved = await solo.page.evaluate(() => ({
    voice: window.__settings.voice,
    hz: window.__settings.hz,
    url: location.search,
    stored: localStorage.getItem('whitewater.settings'),
    shown: document.getElementById('setting-voice').value,
  }));
  check(
    "The start-up settings save a choice and reload the game with it, keeping the game menu's",
    saved.voice === 'plain' && saved.shown === 'plain' && saved.hz === 72 && !saved.url.includes('voice') && saved.url.includes('name=Di'),
    `voice ${saved.voice} (menu shows ${saved.shown}), ${saved.hz} Hz, URL ${saved.url}, saved ${saved.stored}`,
  );
  await solo.context.close();
}

/** Spike S10: what one player sees of the crewmate. */
const crew = (page) =>
  page.evaluate(() => ({
    status: window.__crew.status,
    paused: window.__crew.paused,
    signVisible: window.__crew.signVisible,
    message: window.__crew.message,
  }));

/** Make `page` look hidden (headset off or tab switched), or visible again, through the real visibilitychange path. */
function setPageHidden(page, hidden) {
  return page.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Wait for `page`'s crew status to become `status`; returns what it saw then. */
function waitForCrew(page, status, timeoutMs = 10000) {
  return waitFor(
    `crew status ${status}`,
    async () => {
      const c = await crew(page);
      return c.status === status ? c : null;
    },
    timeoutMs,
  ).catch(() => null);
}

/**
 * Spike S10: the game pauses when the crewmate can't play and carries on
 * when they're back. `host` and `guest` are connected players.
 */
async function lifecycleChecks(host, guest) {
  // The guest takes off the headset: the host's game waits.
  await setPageHidden(guest.page, true);
  const away = await waitForCrew(host.page, 'away');
  if (process.env.SHOT_DIR) {
    await host.page.setViewportSize({ width: 960, height: 600 });
    await host.page.evaluate(() =>
      document.querySelectorAll('body > div:not(#scene-container)').forEach((e) => {
        e.style.display = 'none';
      }),
    );
    await host.page.waitForTimeout(500);
    await host.page.screenshot({ path: `${process.env.SHOT_DIR}/crew-away.png` });
  }
  check(
    'A crewmate who steps away pauses the game, with a sign saying so',
    away !== null && away.paused && away.signVisible,
    away ? `"${away.message}"` : 'host never saw the crewmate away',
  );
  await setPageHidden(guest.page, false);
  const back = await waitForCrew(host.page, 'together');
  check(
    'The game carries on when the crewmate is back',
    back !== null && !back.paused && !back.signVisible,
    back ? `status ${back.status}` : 'never back',
  );

  // Nothing arrives from the guest for 3 s (a frozen page or a dying network).
  await host.page.evaluate(() => window.__net.session.blackout(3000));
  const silent = await waitForCrew(host.page, 'silent', 5000);
  const recovered = await waitForCrew(host.page, 'together', 8000);
  check(
    'A crewmate who goes quiet pauses the game until packets flow again',
    silent !== null && silent.paused && recovered !== null,
    silent ? `"${silent.message}"` : 'never reported silent',
  );

  // The guest's connection fails: both get back into the room on their own.
  // Reconnecting can take under a second, so look at each side's status history.
  // It keeps only the last 16, so count from the total ever seen, not its length.
  const started = Date.now();
  const mark = (page) => page.evaluate(() => window.__crew.changes);
  const [hostMark, guestMark] = [await mark(host.page), await mark(guest.page)];
  const since = (page, from) =>
    page.evaluate((n) => {
      const { history, changes } = window.__crew;
      return history.slice(Math.max(0, history.length - (changes - n)));
    }, from);
  await guest.page.evaluate(() => window.__net.session.breakConnection());
  let reconnected = true;
  await waitFor(
    'both reconnected',
    async () => (await state(host.page)) === 'connected' && (await state(guest.page)) === 'connected',
    30000,
  ).catch(() => {
    reconnected = false;
  });
  const seconds = (Date.now() - started) / 1000;
  const rejoins = await guest.page.evaluate(() => window.__net.session.rejoins);
  const after = reconnected ? await waitForCrew(host.page, 'together') : null;
  await waitForCrew(guest.page, 'together');
  const hostSaw = await since(host.page, hostMark);
  const guestSaw = await since(guest.page, guestMark);
  const pausedOn = (seen) => seen.some((st) => st === 'reconnecting' || st === 'waiting');
  check(
    'A failed connection reconnects by itself and the game carries on',
    reconnected && rejoins >= 1 && pausedOn(hostSaw) && pausedOn(guestSaw) && after !== null,
    `guest saw ${guestSaw.join(' > ')}, host saw ${hostSaw.join(' > ')}, back in ${seconds.toFixed(1)} s after ${rejoins} rejoin(s)`,
  );
}

/**
 * The practice crewmate: one scripted player (the host) and a page set to
 * play as the bot, which paddles with the player, hauls them in and bails.
 * Add a check here for each two-player job the bot learns.
 */
async function botChecks(browser) {
  const me = await openPlayer(browser, 'room=BOTS&name=Fay');
  await waitFor('Fay waiting in the lobby', async () => (await state(me.page)) === 'waiting');
  const bot = await openPlayer(browser, 'room=BOTS&bot=1');
  await waitFor('the bot to join', async () => (await state(me.page)) === 'connected' && (await state(bot.page)) === 'connected');
  await waitForPoses([me, bot]);
  await stroke(me.page, 'forward', 'right');
  const together = await waitFor(
    'the bot to paddle too',
    async () => {
      const s = await run(me.page);
      const seat = s.seat === 'bow' ? 'stern' : 'bow';
      const b = await me.page.evaluate((k) => window.__paddle.blade(k), seat);
      return s.speed > 0.8 && b.strokes > 2 ? { speed: s.speed, strokes: b.strokes } : null;
    },
    20000,
  ).catch(() => null);
  check('Practice crewmate: paddles along with the player', together !== null, JSON.stringify(together));
  await stroke(me.page, null);
  await me.page.evaluate(() => window.__run.ask('fall'));
  await waitFor('the player in the water', async () => (await run(me.page)).overboard !== null, 5000).catch(() => null);
  const from = Date.now();
  const saved = await waitFor('the bot to haul the player in', async () => (await run(me.page)).overboard === null, 11000).catch(
    () => false,
  );
  check('Practice crewmate: hauls the player back in', saved, `${((Date.now() - from) / 1000).toFixed(1)} s`);
  await me.page.evaluate(() => window.__run.ask('fill'));
  const dry = await waitFor('the bot to bail', async () => (await run(me.page)).water < 30, 40000).catch(() => false);
  check('Practice crewmate: bails', dry, `${(await run(me.page)).water.toFixed(0)} litres left`);

  const errors = [...me.errors, ...bot.errors].filter((m) => !m.includes('net::ERR_') && !m.includes('Failed to load resource'));
  await me.context.close();
  await bot.context.close();
  return errors;
}

async function netStats(page) {
  return page.evaluate(() => {
    const n = window.__net;
    return {
      srtt: n.session.clock.stats.srtt,
      jitter: n.session.clock.stats.jitter,
      received: n.received,
      sent: n.sent,
      lost: n.session.report.lost,
      route: n.session.report.candidates,
      connectMs: n.session.connectMs,
      renderDelayMs: n.renderDelayMs,
      packetIntervalMs: n.packetIntervalMs,
      arrivalJitterMs: n.arrivalJitterMs,
      lateFrames: n.lateFrames,
      host: n.session.isHost,
      audioJitterBufferMs: n.session.report.audioJitterBufferMs,
      audioLost: n.session.report.audioLost,
      audioConcealed: n.session.report.audioConcealed,
      audioBytesReceived: n.session.report.audioBytesReceived,
      audioContext: n.voice.audioState,
    };
  });
}

async function main() {
  console.log('Starting the local lobby and the preview server...');
  await start(process.execPath, ['--experimental-strip-types', '--no-warnings', 'lobby/dev-server.ts'], 'listening');
  await start('npx', ['vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort'], 'Local');

  const browser = await chromium.launch({
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      // A fake microphone that beeps, granted without a prompt, and audio without a click.
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const report = {};
  try {
    if (process.env.ONLY_BOT) {
      // Quick loop for the practice crewmate.
      const botErrors = await botChecks(browser);
      check('No console errors', botErrors.length === 0, botErrors.slice(0, 3).join(' | '));
      return;
    }
    const room = 'TEST';
    // ONLY_RIVER=lag runs the shared canoe's checks alone at about 150 ms RTT, ONLY_RIVER=1 on a clean link.
    const quickLag = process.env.ONLY_RIVER === 'lag' ? '&netlag=60&netjitter=20&netloss=0.01' : '';
    const a = await openPlayer(browser, `room=${room}&name=Ann${quickLag}`);
    await waitFor('Ann waiting in the lobby', async () => (await state(a.page)) === 'waiting');
    const b = await openPlayer(browser, `room=${room}&name=Bo${quickLag}`);
    await waitFor('both connected', async () => (await state(a.page)) === 'connected' && (await state(b.page)) === 'connected');
    check('Two players connect over WebRTC', true);
    // Opened from a link with the crew code, each page's start screen shows
    // the crew and gets out of the way once the crewmate is aboard.
    const startScreens = () =>
      Promise.all(
        [a, b].map((p) =>
          p.page.evaluate(() => ({
            page: window.__startScreen.page,
            mode: window.__startScreen.mode,
            visible: window.__startScreen.visible,
          })),
        ),
      );
    const stepped = await waitFor(
      'the start screens to step aside',
      async () => {
        const s = await startScreens();
        return s.every((x) => x.page === null && !x.visible) ? s : null;
        // A cold CI runner can take over 5 s to load the panels on the first pages.
      },
      10000,
    ).catch(() => null);
    check(
      "A crew link's start screen steps aside once the crewmate is aboard",
      stepped !== null && stepped.every((x) => x.mode === 'link'),
      JSON.stringify(stepped ?? (await startScreens())),
    );
    if (process.env.ONLY_LIFECYCLE) {
      // Quick loop for spike S10: just pausing and reconnecting.
      await lifecycleChecks(a, b);
      return;
    }
    if (process.env.ONLY_RIVER) {
      await waitForPoses([a, b]);
      await riverChecks(a, b, 'only', quickLag ? LAGGED : LOCAL);
      if (!quickLag) await wishChecks(a, b);
      return;
    }

    const c = await openPlayer(browser, `room=${room}&name=Cy`);
    const cState = await waitFor('the third player to be refused', async () => {
      const s = await state(c.page);
      return s === 'full' ? s : null;
    });
    check('A third player is turned away', cState === 'full');
    await c.context.close();

    // A still pose arrives intact.
    const sent = {
      head: { px: 0.3, py: 1.52, pz: -0.45, qx: 0, qy: Math.sin(Math.PI / 12), qz: 0, qw: Math.cos(Math.PI / 12) },
      left: { px: 0.05, py: 1.1, pz: -0.7, qx: 0.2, qy: 0, qz: 0, qw: Math.sqrt(0.96) },
      right: { px: 0.55, py: 1.05, pz: -0.7, qx: 0, qy: 0, qz: -0.3, qw: Math.sqrt(0.91) },
      flags: 3,
      // Posed hands: the left flat, the right pointing.
      leftFingers: { index: 0.12, grip: 0.1, thumb: 0 },
      rightFingers: { index: 0.12, grip: 1, thumb: 1 },
    };
    await a.page.evaluate((pose) => window.__net.setTestPose(pose), sent);
    // How far what Bo's page draws is from what Ann's sent.
    const poseError = (got) => {
      let posErr = Infinity;
      let rotDot = 0;
      if (got) {
        posErr = 0;
        rotDot = 1;
        for (const k of ['head', 'left', 'right']) {
          posErr = Math.max(posErr, Math.hypot(got[k].px - sent[k].px, got[k].py - sent[k].py, got[k].pz - sent[k].pz));
          const dot = Math.abs(got[k].qx * sent[k].qx + got[k].qy * sent[k].qy + got[k].qz * sent[k].qz + got[k].qw * sent[k].qw);
          rotDot = Math.min(rotDot, dot);
        }
      }
      return { posErr, rotDot, intact: posErr < 0.002 && rotDot > 0.9999 && got?.flags === 3 };
    };
    // Wait for it rather than a fixed time: Ann's page sends the pose with its next frame and Bo's draws it a
    // buffer's delay later, on a frame of its own. With a frame every 400 ms (a slow runner) that is over a
    // second, and Bo's page would be read while still drawing its way over from the last pose.
    const remotePose = () => b.page.evaluate(() => window.__net.remotePose());
    const got = await waitFor(
      'the still pose to be drawn',
      async () => {
        const pose = await remotePose();
        return poseError(pose).intact ? pose : null;
      },
      10000,
    ).catch(remotePose);
    const { posErr, rotDot, intact } = poseError(got);
    check(
      'Head and hand poses arrive intact',
      intact,
      `position error ${(posErr * 1000).toFixed(2)} mm, rotation error ${((Math.acos(Math.min(1, rotDot)) * 2 * 180) / Math.PI).toFixed(3)}°`,
    );
    const fingers = await b.page.evaluate(() => {
      const pose = window.__net.remotePose();
      const hand = window.__debug.world.scene.getObjectByName('Crewmate Right Hand');
      // Bone 1 is the index finger's first bone; bone 4 the middle finger's.
      return {
        left: pose?.leftFingers,
        right: pose?.rightFingers,
        index: hand?.skeleton.bones[1].rotation.x,
        middle: hand?.skeleton.bones[4].rotation.x,
      };
    });
    const near = (a, b) => a !== undefined && Math.abs(a - b) < 0.01;
    check(
      "Finger poses arrive and pose the crewmate's hands",
      near(fingers.left?.index, 0.12) &&
        near(fingers.left?.thumb, 0) &&
        near(fingers.right?.grip, 1) &&
        near(fingers.right?.index, 0.12) &&
        fingers.index > -0.3 &&
        fingers.middle < -1.3,
      `left ${JSON.stringify(fingers.left)}, right ${JSON.stringify(fingers.right)}, drawn index bend ${fingers.index?.toFixed(2)}, middle ${fingers.middle?.toFixed(2)} rad`,
    );
    const visible = await b.page.evaluate(() =>
      ['Crewmate Head', 'Crewmate Torso', 'Crewmate Left Hand', 'Crewmate Right Hand'].every(
        (name) => window.__debug.world.scene.getObjectByName(name)?.visible,
      ),
    );
    check('Crewmate avatar is drawn', visible);
    if (process.env.SHOT_DIR) {
      // A picture of the crewmate facing this player, for checking the avatar by eye.
      const facing = { qx: 0, qy: 1, qz: 0, qw: 0 };
      await a.page.evaluate((pose) => window.__net.setTestPose(pose), {
        head: { px: 0, py: 1.62, pz: -1.3, ...facing },
        left: { px: -0.22, py: 1.05, pz: -1.0, ...facing },
        right: { px: 0.22, py: 1.05, pz: -1.0, ...facing },
        flags: 3,
      });
      const size = b.page.viewportSize();
      await b.page.setViewportSize({ width: 960, height: 600 });
      await b.page.evaluate(() =>
        document.querySelectorAll('body > div:not(#scene-container)').forEach((e) => {
          e.style.display = 'none';
        }),
      );
      await b.page.waitForTimeout(1500);
      await b.page.screenshot({ path: `${process.env.SHOT_DIR}/crewmate.png` });
      // Back to the small page: software rendering at full size slows the timing checks that follow.
      await b.page.setViewportSize(size);
    }

    // Voice: the fake microphone beeps about once a second.
    const voicePeak = await peakVoiceLevel(b.page, 2500);
    check('Crewmate voice arrives', voicePeak > 0.01, `peak level ${voicePeak.toFixed(3)}`);
    // The game menu's mute buttons: Ann mutes her microphone, then Bo turns Ann's voice off.
    await a.page.evaluate(() => window.__gameMenu.click('row-mic-1'));
    await new Promise((r) => setTimeout(r, 500));
    const mutedPeak = await peakVoiceLevel(b.page, 2500);
    const mutedLit = await a.page.evaluate(() => window.__gameMenu.selected('row-mic-1'));
    check(
      'Mute silences the microphone',
      mutedPeak < 0.002 && mutedLit,
      `peak level ${mutedPeak.toFixed(4)}, Muted ${mutedLit ? '' : 'not '}highlighted`,
    );
    await a.page.evaluate(() => window.__gameMenu.click('row-mic-0'));
    await b.page.evaluate(() => window.__gameMenu.click('row-crew-1'));
    await new Promise((r) => setTimeout(r, 500));
    const crewMutedPeak = await peakVoiceLevel(b.page, 2500);
    await b.page.evaluate(() => window.__gameMenu.click('row-crew-0'));
    await new Promise((r) => setTimeout(r, 500));
    const crewBackPeak = await peakVoiceLevel(b.page, 2500);
    check(
      'Muting the crewmate silences their voice, and unmuting brings it back',
      crewMutedPeak < 0.002 && crewBackPeak > 0.01,
      `peak level muted ${crewMutedPeak.toFixed(4)}, unmuted ${crewBackPeak.toFixed(3)}`,
    );

    // Spike S8: each player sees the other's platform report, with the microphone named.
    const crews = await waitFor(
      'platform reports',
      async () => {
        const r = await Promise.all([a, b].map((p) => p.page.evaluate(() => window.__platform?.crew)));
        return r.every((c) => c && c.mic !== 'not open') ? r : null;
      },
      10000,
    ).catch(() => null);
    check(
      'Players swap platform reports',
      crews !== null,
      crews ? `Ann sees "${crews[0].browser} on ${crews[0].os}, mic ${crews[0].mic}"` : '',
    );

    await riverChecks(a, b, 'local network', LOCAL);
    await wishChecks(a, b);
    await lobbyChecks(browser, a, b);

    const motion = await measureMotion(a, b, 3);
    report.local = { ...(await netStats(b.page)), motion };
    check(
      'Crewmate moves smoothly (local network)',
      motion.frames >= 20 &&
        motion.starved <= motion.frames / 2 &&
        motion.backwards === 0 &&
        motion.maxRate < Math.max(3, motion.median * 4) &&
        motion.radiusError < motion.radiusAllowed,
      motionDetail(motion),
    );
    const s = report.local;
    check(
      'Round trip measured',
      Number.isFinite(s.srtt) && s.srtt < 50,
      `RTT ${s.srtt?.toFixed(1)} ms, route ${s.route}, connected in ${s.connectMs.toFixed(0)} ms`,
    );
    check('Pose packets arrive at about 45 Hz with no loss', s.lost === 0 && s.received > 100, `${s.received} received, ${s.lost} lost`);

    // Host leaves: Bo becomes host and Ann can come back.
    await a.context.close();
    await waitFor('Bo to be told the crewmate left', async () => (await state(b.page)) === 'waiting');
    const boHost = await b.page.evaluate(() => window.__net.session.isHost);
    check('The remaining player becomes host', boHost);
    const left = await waitForCrew(b.page, 'waiting');
    check('The game waits for a crewmate who left', left !== null && left.paused && left.signVisible, left ? `"${left.message}"` : '');
    const a2 = await openPlayer(browser, `room=${room}&name=Ann`);
    await waitFor('reconnected', async () => (await state(a2.page)) === 'connected' && (await state(b.page)) === 'connected');
    check('A player can rejoin', true);
    await waitForPoses([a2, b]);

    await riverChecks(b, a2, 'after rejoining', LOCAL);
    await lifecycleChecks(b, a2);
    await a2.context.close();
    await b.context.close();

    // The plan's worst playable case: about 150 ms RTT (60 ms each way plus
    // 0 to 20 ms jitter on each side, which also reorders packets) and 1% loss.
    const lag = 'netlag=60&netjitter=20&netloss=0.01&voiceloop=1';
    const d = await openPlayer(browser, `room=LAGS&name=Di&${lag}`);
    const e = await openPlayer(browser, `room=LAGS&name=Ed&${lag}`);
    await waitFor('lagged pair connected', async () => (await state(d.page)) === 'connected' && (await state(e.page)) === 'connected');
    await waitForPoses([d, e]);
    await new Promise((r) => setTimeout(r, 2500)); // let RTT and jitter settle
    const lagMotion = await measureMotion(d, e, 3);
    report.lagged = { ...(await netStats(e.page)), motion: lagMotion };
    const l = report.lagged;
    const late = (await Promise.all([d, e].map((p) => timerLateness(p.page)))).reduce((x, y) => x + y);
    check(
      'RTT reflects simulated lag',
      // 120 to 160 ms simulated. The timers that simulate it fire late on a page busy drawing, once at each end.
      l.srtt > 115 && l.srtt < 200 + late,
      `RTT ${l.srtt.toFixed(1)} ms (timers ${late.toFixed(0)} ms late in all), arrival jitter ${l.arrivalJitterMs.toFixed(1)} ms, packet interval ${l.packetIntervalMs.toFixed(1)} ms, render delay ${l.renderDelayMs.toFixed(0)} ms`,
    );
    check(
      'Crewmate moves smoothly (simulated lag and jitter)',
      lagMotion.frames >= 20 &&
        lagMotion.starved <= lagMotion.frames / 2 &&
        lagMotion.backwards === 0 &&
        lagMotion.maxRate < Math.max(3, lagMotion.median * 4) &&
        lagMotion.radiusError < lagMotion.radiusAllowed,
      motionDetail(lagMotion),
    );

    const loopVoice = await peakVoiceLevel(e.page, 2500);
    const loopActive = await e.page.evaluate(() => window.__net.voice.loopbackActive);
    check('Voice through the loopback route', loopActive && loopVoice > 0.01, `loopback ${loopActive}, peak level ${loopVoice.toFixed(3)}`);

    await riverChecks(d, e, '150 ms RTT', LAGGED);

    await d.context.close();
    await e.context.close();
    const botErrors = await botChecks(browser);

    const errors = [...a.errors, ...b.errors, ...d.errors, ...e.errors, ...botErrors].filter(
      (m) => !m.includes('net::ERR_') && !m.includes('Failed to load resource'),
    );
    check('No console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    mkdirSync('artifacts', { recursive: true });
    writeFileSync('artifacts/net-report.json', JSON.stringify({ report, results }, null, 2));
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error(`ERROR  ${error.message}`);
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error title=Net test aborted::${error.message}`.replace(/\r?\n/g, ' '));
    }
    process.exitCode = 1;
  })
  .finally(() => {
    // Each server runs in its own process group so npx's children stop too.
    for (const child of children) {
      try {
        process.kill(-child.pid);
      } catch {
        // already gone
      }
    }
  });
