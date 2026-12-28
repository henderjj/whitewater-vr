# Testing

## What there is

| Command | What it checks | Time on CI |
| --- | --- | --- |
| `npm run typecheck` | TypeScript for the game (and `npm run --prefix lobby typecheck` for the lobby) | seconds |
| `npm run lint`, `npm run format:check` | oxlint with type-aware rules and the house rules, and oxfmt's formatting ([below](#lint-and-format)) | seconds |
| `npm test` | Unit tests in `test/` (Vitest): simulation, networking, perf stats, and the geometry check for faces that flicker ([below](#z-fighting)); no browser | seconds |
| `npm run build` | The production build | 15 s |
| `npm run test:xr` | `scripts/xr-smoke-test.mjs`: one emulated Quest 3 in the IWSDK dev runtime, driven through the IWSDK CLI (kept loaded in a worker thread with one open browser connection, `scripts/iwsdk-worker.mjs`; `IWSDK_SPAWN=1` starts a process per call as before): start screen and menu, posed hands, sitting down, taking the paddle, paddling off, bailing, a pin, a fall, a capsize, the result and Start again, tracked hands, PC VR without the frame-rate API | about 2 min |
| `npm run test:net` | `scripts/net-test.mjs`: two Playwright browsers against `vite preview` and the local lobby: connection, poses and fingers, voice and muting, one canoe moved by both, rescues, bags, capsizes, restarts and seat swaps, the start screen, menu and start-up settings, presence, reconnects, 150 ms lag, the practice crewmate (run `npm run build` first) | about 3 min, the longest job |
| `npm run test:budget` | `scripts/perf-budget.mjs`: the built game (`vite preview`) in fixed scenes, its draw calls, triangles, shader programs, geometries, textures and scene objects counted against `test/perf-budget.json` ([below](#performance-budget)); run `npm run build` first | about 2 min |

## How CI runs them

`.github/workflows/ci.yml` runs on every pull request, every push to `main` and by hand (Actions → CI → Run workflow):

- **plan** decides what to run (below).
- **quick** (typecheck, unit tests, build, lobby typecheck, lint, formatting), **xr**, **net** and **budget** (the [performance budget](#performance-budget)) run at the same time, each on its own runner, so a run takes as long as the slowest of them instead of all of them in a row. If the emulated browser stops answering (a command or evaluation times out, a reply comes back empty or garbled) before any check has failed, the XR test exits with 75 and CI runs it once more on a fresh dev runtime; a failed check, or a second stop, fails the job. Each run clears the game's saved settings first, so a rerun starts from the defaults.
- **check** passes only if every test job passed (or was skipped on purpose). It is the status check the `main` ruleset requires, so auto-merge waits for it. Keep the job's name.
- On `main`, **lobby** and **deploy** then publish the lobby Worker and the game.

What gets skipped, and why it is safe. "Docs" here means Markdown files, `docs/` and `LICENSE`: no test, build or page loads them.

- A change that touches only docs skips **xr**, **net** and **budget**: a pull request whose files differ from its base only in docs, and a push to `main` whose files differ only in docs from the `main` it replaced (a docs pull request merged). **quick** still runs, and `main` still deploys.
- When a pull request passes, **check** records the exact code it tested (a fingerprint of every file but the docs, in the pull request merged into `main`) as an artifact named `tested-code-<fingerprint>`. When that pull request is merged, `main` skips the tests and deploys straight away if its code has the same fingerprint: nothing but docs merged in between. If another pull request changed code on `main` first, the fingerprints differ and `main` runs everything before it deploys.

The **xr** job sets `IWSDK_GPU=swiftshader`. Runners have a display device in `/dev/dri` but no GPU, and IWSDK takes any such device for a GPU: Chromium then runs on hardware GL and dies on the start-up reload or a screenshot. Software rendering on some runners draws a frame or two a second. A press shorter than a frame is never seen, so the test holds the trigger for two and a half of the slowest recent frames. The emulator's own clock (IWER, as bundled by `@iwsdk/vite-plugin-dev` 1.2.0) moves on by at most 100 ms a frame, so a hold asked of it in seconds lasts far longer on a slow page; the ray click's hold is converted to the emulator's time (`emulatorSeconds`) so it still spans those frames. Its waits stretch with the frame time too, and screenshots are skipped once the page is drawing slower than a frame every 0.4 s (one through a slow view has hung the page).

The Chromium download for the browser tests is kept in the Actions cache, keyed on the Playwright version. The first run after a Playwright update downloads it again, which can take ten minutes or more.

When you add something random (a gust, a breakdown, weather), give it a URL switch that turns it off and load the browser tests with it off, so it can't push their other checks about; their own checks for it then send one on purpose, the way a Practice button does.

Each step in the browser tests drives the game through a `window.__<feature>` hook (`window.__run`, `__paddle`, `__aboard`, `__seat`, `__view`, `__signs`, `__sound`, `__gameMenu`, `__net` and so on) the way a player would, and waits for the state it checks rather than sleeping a fixed time: emulator frames take 15 to 45 ms and a ray click needs about half a second.

## While developing

Run what covers the change, cheapest first, and leave the full run to CI:

1. Always: `npm run typecheck`, `npm run lint`, `npm run format` and `npm test`. Add or update a unit test in `test/` for logic in `src/sim/` or `src/net/`; it runs in seconds.
2. Then the browser test whose checks touch what changed:
   - one player's hands, controls, physics or a feature's flow: `npm run test:xr`;
   - anything sent between players, the lobby or the practice crewmate: `npm run build && npm run test:net`, narrowed while iterating with `ONLY_RIVER=1` (or `=lag`), `ONLY_BOT=1` or `ONLY_LIFECYCLE=1`;
   - a change that only touches docs needs neither.
3. Before marking a pull request ready, run both browser tests if the change could reach either; CI runs them anyway, but a red run costs a full cycle.

### A check must hold at any frame rate

The browser tests' pages are drawn in software, and how fast depends on the machine: about six frames a second in a cloud container, and from five down to under one on GitHub's runners, changing from hour to hour (the network test's report gives it as `packetIntervalMs`: 160 ms on a good day, 390 ms on a bad one). A page sends a pose packet and looks at its connection once a frame, so everything a check sees happens in steps that long. These are from Track & Barrel VR, another two-player game with the same tests, whose network test grew to several hundred checks and failed on slow afternoons until each was fixed:

- **Wait for the thing, not for a time.** "Head and hand poses arrive intact" read the crewmate's pose 800 ms after sending it; at 390 ms a frame the sender's frame, the buffer's delay and the receiver's frame come to more. It now waits until the pose is drawn (`waitFor`) and then judges it as before.
- **Give a wait the time a slow page needs.** A game clock moves on by no more than a frame's worth at a time (0.25 s), so a countdown of 8 s can take 30 s of the wall clock. The motion check samples until it has its 25 frames, for up to ten times its three seconds. A longer limit costs nothing when the thing is quick.
- **Don't sample what can pass between frames.** A reconnect takes about 0.4 s, so a page could miss it between two frames and its status history never show the pause. `CrewPresence` keeps the history itself and hears of the session's changes at once (`NetSystem.updatePresence`), not at the next frame.
- **A page's reading is as old as its last frame.** A page steps its simulation once a frame, so at 400 ms a frame it says where something was up to 400 ms ago, while the other page carries it on between packets and is rightly further on. Allow for the age of the frame that was read.
- **Take the geometry of sparse packets out of a tolerance.** The crewmate is drawn along straight lines between the poses sent, and a straight line between two points of a circle cuts inside it: 0.03 mm for packets 22 ms apart, 9 mm at 375 ms, 35 mm when one of those is lost. "Crewmate moves smoothly" allows 20 mm off the circle, or that cut plus 10 mm where the packets were further apart (`measureMotion` reads when each one was sent).
- **Key a script to the game's clock, not the wall clock.** A scripted hand whose keys are seconds of `performance.now()` passes a half-second key by in one 0.4 s frame. Hand scripts the feature's own clock, which moves on by at most a capped step a frame, so a slow page plays the script slower instead of skipping it.
- **A slow page stalls, and a stall pauses the game.** On a runner a page can stop for a second or more, and its crewmate then reads it as silent (no packets for 1.5 s) and pauses the shared game. A system that judges movement between frames keeps the last position it judged, not the last it saw, or a move made during the pause is never seen.
- **Judge smoothness only where the code had something to draw.** When the sender stalls longer than the pose buffer's delay, the receiver holds its last pose and then catches up: that jump is the stall, not judder. "Crewmate moves smoothly" leaves the frames after a dry buffer (`__net.lateFrames` going up) out of its speed check, and fails if they are over half.
- **Two software pages share one GPU process.** In the network test a page can draw no frame at all for 10 s while the other draws, with its main thread idle. Give waits that follow an action on one page room for that.

To see how a check fares on a slow machine, run the test on two cores (`taskset -c 0,1 npm run test:net`) or slow the XR test's page (`THROTTLE=6 npm run test:xr`). To see a red run's cause, compare its `packetIntervalMs` with `main`'s last run before suspecting the change.

## Performance budget

The headset has 11 to 14 ms a frame, and the runners can't time one: they draw in software, several times slower than a Quest and by a different amount each hour. So CI checks what a frame costs by counting instead. `npm run test:budget` (`scripts/perf-budget.mjs`) loads the built game in a 640 × 360 page in each scene listed in the script (`start`, the start screen over the lake; `willow` and `thunder`, those rivers under way with both paddlers at work). Once the scene has run for 3 s it samples for 6 s and keeps each count's highest:

- **drawCalls**, **triangles**: what the renderer drew in the main view (`renderer.info`, which counts the frame's last render);
- **sceneTriangles**, **visibleMeshes**: every visible mesh's triangles and count, wherever the camera looks, so a model added behind the player still counts;
- **programs**, **geometries**, **textures**: shader programs compiled and what the GPU holds (a new material type, a light that comes and goes, or a leaked geometry shows here);
- **objects**: the scene graph's size, which every scene walk pays for.

Each count must stay at or under its scene's budget in `test/perf-budget.json`: the count when the budget was last set plus 15 %, and never over the house limits of 150 draw calls and 500,000 triangles (the `build-coop-vr-feature` skill). A console error in the page fails the check too. The report is `artifacts/perf-budget-report.json` (a CI artifact named `perf-budget-report`).

When a change needs more on purpose (a new model, a new scene), raise the budget in the same pull request: `npm run build && npm run test:budget -- --update` rewrites the file from that run's counts, so the diff shows what grew and by how much. When a change makes the game cheaper, update the budget too, so the saving can't be lost unnoticed. Add a scene to `SCENES` for each part of the game that draws a lot (a level, a battle), set up through its test hook. Counts don't tell you what a frame costs in milliseconds on the headset; for that use the perf HUD on the headset and, on a Quest, the OVR Metrics Tool (the Quest browser has no GPU timer).

Locally, `CHROMIUM_PATH` names the Chromium to use if Playwright's own isn't installed (in a cloud container, `/opt/pw-browsers/chromium`).

## Lint and format

`npm run lint` runs [oxlint](https://oxc.rs/docs/guide/usage/linter) with its type-aware rules (`oxlint-tsgolint`, built on the same native TypeScript 7 as `tsc`; typescript-eslint doesn't support TypeScript 7). `.oxlintrc.json` turns on oxlint's correctness rules, promises that are never awaited or handled (`no-floating-promises`, `no-misused-promises`, `await-thenable`), unused code, and the house rules from AGENTS.md that a tool can see:

| Rule | What it stops |
| --- | --- |
| `no-restricted-imports` | importing `three` or `three/*` instead of `@iwsdk/core` (a second copy of Three breaks `instanceof`); `import type` from `three/addons` is allowed |
| `house/no-update-allocation` | `new`, array and object literals and closures written in a system's `update()`, which runs every frame |
| `house/no-entity-destroy` | `entity.destroy()`, which leaks GPU memory (use `dispose()`) |
| `house/no-scene-add` | `scene.add()` instead of `world.createTransformEntity()` |
| `house/no-raw-raycaster`, `house/no-raw-gltf-loader` | a `Raycaster` or `GLTFLoader` of our own instead of `RayInteractable` and the asset manifest |

The house rules are an oxlint JS plugin in `scripts/lint/house-rules.mjs`, checked by `test/lint-rules.test.ts`. oxlint's JS plugins are still young, so oxlint and oxfmt are worth pinning if an update breaks them. `house/no-update-allocation` sees only what is written in `update()` itself, not what the functions it calls allocate. When an allocation there happens only on a rare event (a message when something changes), say so on the line before: `// oxlint-disable-next-line house/no-update-allocation -- only when the crewmate joins`. Scripts and tests may allocate freely. The `frameDelta()` rule is checked by `test/frame-clock.test.ts`.

`npm run format` formats the code with [oxfmt](https://oxc.rs/docs/guide/usage/formatter) (Prettier's output; `.oxfmtrc.json`: 140 columns, single quotes); `npm run format:check` is what CI runs. Docs, `public/`, `index.html` and `iwsdk.config.json` are left alone. The whole tree was formatted in a formatting-only commit, listed in `.git-blame-ignore-revs` so `git blame` skips it (GitHub does this on its own; locally, `git config blame.ignoreRevsFile .git-blame-ignore-revs`). A pull request that reformats the tree must merge with a merge commit, not a squash, or the listed commit disappears. Editors can format on save with the oxc extension (VS Code: `oxc.oxc-vscode`).

## Z-fighting

Two faces of different colours that face the same way, lie in (nearly) the same plane and overlap flicker through each other in the headset as the head moves: the depth buffer can't tell which is in front. It happened often in earlier games, and an emulator screenshot rarely shows it. `test/z-fighting.test.ts` looks for such pairs in the built geometry (the helper is `test/support/coplanar.ts`): the canoe and what is in it, the gate poles, every river's banks, and the paddlers. A failure lists each pair: how far apart, how much overlaps, where (in the mesh's own space) and which way it faces.

The rule it checks: keep faces like that at least 3 mm apart in and around the canoe (seen from 0.3 to 3 m), and 8 mm in the world (seen from 5 m on). Make the trim stand proud (a batten 4 mm out from the planks, a band 4 mm out from the battens), end one part inside another rather than flush with its face, or give the two faces the same colour.

When you add a new model, add it to that test. The camera's near plane (`render.near` in `iwsdk.config.json`) is 5 cm: the depth buffer's precision goes with it, so don't lower it to fix clipping close to the face without rerunning the test with smaller gaps in mind.

## Inside-out and open models

Models are drawn from the outside only. A piece whose triangles run the wrong way round shows its far inside wall instead of its front, which looks nearly right in a screenshot and plainly wrong in a headset, where each eye sees the wrong depth. An open end or a missing rim shows whatever is behind it. The first headset run found both: every tube made with `MeshWriter.log` (paddle shafts, gunwales, gate poles, driftwood) was inside out, and the bailer had no rim. `test/solid-models.test.ts` checks that pieces enclose a positive volume and, for things held in the hand, that every edge has a face on both sides (`test/support/solid.ts`). Add anything new that is held or seen from all round. `MeshWriter.loft` makes closed skins; give `log` its `caps` where an end shows.

## In a cloud container

The browser tests need Playwright's Chromium. A cloud container may have a different Chromium build installed from the one this Playwright version expects (`npx playwright --version`; the expected revision is in `node_modules/playwright-core/browsers.json`). Rather than downloading, make a folder that links the expected names to the installed ones and point `PLAYWRIGHT_BROWSERS_PATH` at it, for example `chromium-1248 -> /opt/pw-browsers/chromium-1243` and `chromium_headless_shell-1248 -> /opt/pw-browsers/chromium_headless_shell-1243`. The IWSDK dev runtime brings its own Playwright, which may want yet another build and tidies the folder it is pointed at, removing links it didn't make: give the network test a folder of its own. The headless browser can't reach CDNs, so scenes must not load assets from one. Port 8081 must be free for `npx @iwsdk/cli dev up` (a stale Vite blocks it), and don't edit `src/` while the XR test runs: Vite reloads the page and the CLI fails. Stop a leftover dev runtime (`npx @iwsdk/cli dev down`) before the network test: its browser takes most of the container's cores. Software rendering here is slow enough to reproduce most slow-runner failures; set `IWSDK_GPU=swiftshader` for the XR test, as CI does.

To look at the game without a headset (a model, a layout, what a view shows), build it, open `vite preview` with Playwright (`executablePath: '/opt/pw-browsers/chromium'`, `--use-angle=swiftshader`), and render from a camera of your own through `window.__debug.world`: hide the camera's children (flat-page panels hang under it), set `renderer.xr.enabled = false` around the render, and read the canvas or a `WebGLRenderTarget`. IWER's emulated canvas is a fixed 780 × 493, so render bigger pictures into a render target.
