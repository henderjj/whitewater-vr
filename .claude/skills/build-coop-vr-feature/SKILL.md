---
name: build-coop-vr-feature
description: Use when adding or changing a gameplay feature, control, prop, model or shared system in this co-op VR game, or fixing a headset playtest note. Holds the house rules for networking, VR performance and comfort, tests and the feature PR checklist.
---

# Building a feature in this co-op VR game

This repository is Whitewater, a two-player co-op canoe game in VR that runs in the browser, built on IWSDK (see `AGENTS.md` for how IWSDK projects differ from plain Vite, and the IWSDK skills it names for models, scenes, UI and physics). It targets 90 Hz on Meta Quest 3 and PC VR through Meta Horizon Link from the same URL. The rules below were learnt building Patchwork Airship VR and Track & Barrel VR, a two-crew tank game, over two months of headset play-tests; each one cost at least one headset round trip or a red CI run to find. Follow them unless the person asks otherwise, and say when you depart from one.

Explain VR terms in plain language when they first come up: XR (an immersive session), IWER (IWSDK's browser XR emulator, which the tests drive), ECS (entity-component system), and grip versus target-ray poses.

## The shape of every feature

One feature is one pull request against `main` (never stacked on another PR branch), built in this order:

1. **Design note** in `docs/<feature>.md`: what the players experience, the numbers (sizes, speeds, timings), how both players share it, what one player can do alone, what the host decides, and what goes over the network. Put any real design choice to the person with a recommendation, and carry on with the recommended one while they decide. For anything the person will judge by eye (a level's layout, a model, a menu), show pictures of two or three options before building one: rebuilding a layout after the person sees it costs far more than a picture. Where it copies something real, look up the real numbers (heights, layouts, how a control works) rather than guess them.
2. **Engine-free logic** in `src/sim/<feature>.ts`: plain TypeScript with no IWSDK, DOM or renderer imports, so it is unit-tested in `test/<feature>.test.ts` and could move to a server. Shared dimensions go in `src/sim/canoe.ts` (or a sibling) so the model, the systems, the bot and the tests use one set of numbers.
3. **Model** in `src/scene-assets/<feature>.scene-asset.ts` (low-poly, vertex-coloured, merged with `mergeParts` into as few meshes as possible, deterministic) and registered in `test/z-fighting.test.ts` in the same PR, in every pose it is drawn in.
4. **System** in `src/systems/<feature>-system.ts`, registered in `src/index.ts` in the right order (comments there say why each system is where it is). Systems that hold a hand set `handUse[side]` while they do and clear it on letting go.
5. **Network** messages for anything both players must agree on (see below).
6. **Practice shortcut** in the game menu's Practice section (`public/ui/menu.uikitml`, `src/systems/game-menu-system.ts`) that jumps straight to the situation a headset check needs, so the person never plays five minutes to test one thing.
7. **Computer paddler** (`ComputerPaddler` in `src/sim/paddler-ai.ts`): teach it its half of any two-player job. It fills the empty seat in solo play and is also the practice crewmate (`?bot=1`), so one person can test everything. It works the same paddle and blade as a player's hands.
8. **Test hook** `window.__<feature>` (state, actions, any sign text), then a step in `scripts/xr-smoke-test.mjs` and, for anything shared, a check in `scripts/net-test.mjs` (clean link and 150 ms RTT). Once the XR test passes 15 minutes on CI, split it into parts that run on separate runners at once (Track & Barrel VR's `XR_PART=1` to `6`), and put each new step in the shortest part.
9. **Headset check** at the end of the design note: a short numbered list naming the Practice shortcut, what to do, and what should happen. The person runs it after the deploy (with the cache cleared: Ctrl+Shift+R).
10. **Records**: update the running record of progress and plans (`docs/progress.md`; start it if there is none) and, if the project keeps them, project memory and the roadmap card.

## Networking model

Design for 50 ms round trip and stay playable at 150 ms with 20 ms jitter and 1% loss. Test that with `?netlag=60&netjitter=20&netloss=0.01`; Chrome's DevTools throttling doesn't touch WebRTC.

- **The host is the authority.** The player who started the crew runs the simulation; the guest runs the same code as a replica and only shows what the host sends. Playing solo, the page is the host (`netLink.isHost` is true when not connected). See `src/systems/run-system.ts` for the pattern: `lead` runs the canoe and rules on the host, `follow` predicts and eases on the guest, and a guest's request goes through `askRun`.
- **Two channels.** Things that change every frame (a shared control's angle, a vehicle's pose, the guest's hands on a control) go as small binary packets on the unreliable channel at about 45 Hz: add a `PacketType` in `src/net/pose-codec.ts` with `encode`/`decode` functions packed by hand with `DataView`, and a round-trip unit test. Things that happen once (grabbed, scored, delivered, a setting the host decides) go as reliable events: `netLink.sendEvent({ t: 'name', ... })` and `netLink.events.set('name', handler)`, removed in `cleanupFuncs`.
- **Keep packets backward compatible.** When a packet grows, decode the old length too, so a page still on the previous build works.
- **Shared controls** (something both players can hold at once): each client sends its own hands' contribution, the host combines them and broadcasts the result, and each client draws its own hand on the control at once while blending the control towards the host's state.
- **Loose objects** (none yet): let the holder own it and a thrower keep simulating until the catcher grabs it, so catches work at 150 ms. The template repository has that code.
- **Shared clock.** Use `netLink.toLocal()` and the clock sync for anything timed together (a beat both must hear, a countdown), never each page's own clock.
- **A moving vehicle**: keep the vehicle still at the origin and move the world by its inverse pose, as RiverViewSystem does, so the hull and the crewmate stay smooth relative to each other, and send everything aboard in canoe space.
- **Presence.** `crewPresence.paused` is true while the crewmate stepped away, went quiet or is reconnecting. Freeze the host's simulation while it is true; the sign saying why is already drawn.
- **Hands on controls.** Add a `HoldKind` (`src/systems/hand-lock.ts`, up to 15) per handle, register its resolver in the owning system, and map its `handUse` name in `holdKindOf` (`src/systems/net-system.ts`), so both players see the hand closed on the handle (grip locking).
- **Numbers that must not clash.** When several features are built at once (in parallel threads or branches), hand out their `PacketType` and `HoldKind` numbers in the plan, before anyone starts, and list the shared files every feature edits (`src/index.ts`, `pose-codec.ts`, the menu, the test scripts) so each merges `main` before it merges itself.
- **A late page is not a gone player.** Anything the host treats as let go or stale when packets stop (a guest's hands on a control) must allow for the guest's own packet gap, not a fixed time: at 400 ms frames a 500 ms limit dropped a guest's held starter every other packet. Use the larger of the fixed limit and three of that guest's packet gaps, capped at a couple of seconds.
- **A stall pauses the game.** A page that stops for over a second and a half reads as silent to its crewmate, and the shared game pauses. Anything judged between frames (crossing a line, entering a zone) compares with the last position it judged, not the last frame's, or a move made during the pause is never seen.
- **Whole-world changes carry a generation.** When the host can swap what everything stands on (a new level, a new map), stamp events with that generation and drop ones about an older one, so a late event can't land on the new world.
- **Moving the other player needs both.** Anything that moves the crewmate's body (swapping places, a respawn) is asked by one and agreed by the other; the host decides and both pages move at once.

## VR rules

Performance (90 Hz on Quest 3 is 11.1 ms a frame):

| Budget | Target | Hard limit |
| --- | --- | --- |
| Game JavaScript per frame | 2 ms | 3 ms |
| Draw calls | 100 | 150 |
| Triangles | 300k | 500k |
| Real-time lights | 1 directional + ambient | 1 directional + 1 point |
| Allocations in `update()` | 0 | 0 |

- Allocate in `init()` or as class fields; treat any allocation in `update()` as a bug. Use `signal.peek()` in `update()`. `npm run lint` catches what is written in `update()` itself, not what the functions it calls allocate. The garbage a Quest drops frames over (a 25 to 50 ms collection now and then) came in Track & Barrel VR from: `Math.hypot` (it boxes its arguments: use `Math.sqrt` of the sum), calls too big to inline that take or return numbers in a hot loop, destructuring in hot loops, and emptying an array with `length = 0` then pushing (keep a count in a fixed array). Measure a simulation's garbage in Node (bundle `src/sim` with esbuild, run with `--trace-gc-nvp`): a headless browser at 10 frames a second shows a tenth of what 90 Hz makes.
- Time a system by `frameDelta(iwsdkDelta, time)` from `src/sim/frame-clock.ts`, never IWSDK's `delta` (capped at 0.1 s since IWSDK 1.2.0, so a long frame loses game time against the wall clock packets go by), then cap it yourself: 0.25 s for game clocks, 0.1 s for easing and movement. `test/frame-clock.test.ts` checks every system starts that way.
- Dropped frames on a Quest are usually spikes, not steady load (Track & Barrel VR ran at 63 % GPU and still dropped frames). Hunt them in this order: garbage (above), texture uploads, shader compiles, then bursts of work. Never redraw text that changes every second on a big `CanvasTexture`: one 1024 × 768 board re-uploaded for its clock cost a dropped frame a second. Give changing text its own small canvas.
- Shader compiles: compile a new view's programs before it is first shown (`renderer.compile` on the meshes that will show; it compiles hidden ones too), and never let the number of lights change: three.js compiles every lit program again and keeps both versions. A light parented to something that gets hidden does exactly that.
- A second view (a scope, a mirror, a screen showing a camera) is a whole extra scene render: draw it only while someone looks into it, at the smallest size that reads, and leave out what it can't see.
- `npm run test:budget` counts draw calls, triangles, programs, geometries, textures and objects in fixed scenes against `test/perf-budget.json` on every pull request ([docs/testing.md](../../../docs/testing.md#performance-budget)). Add a scene for each new part of the game that draws a lot; raise a budget on purpose in the pull request that needs it.
- Two IWSDK 1.2.0 per-frame costs are patched in `src/index.ts`: `patchPanelUiScan` (its panel system walked the whole scene every frame) and `patchSyncedAccessors` (every entity's position read made garbage). Re-check both on each IWSDK upgrade and drop them once IWSDK fixes its own. The controller rays are turned off while no panel shows (`MenuPointerSystem`), as IWSDK tests them against every panel element each frame: if you add a `RayInteractable` out in the world, turn the ray on while it is in reach.
- Merge static parts into one mesh, instance repeated scenery, two LOD levels for distant things, no post-processing, no real-time shadows by default, opaque clouds. Change the mood (weather, time of day) by retinting the existing lights, fog and sky rather than adding lights.
- Check the perf HUD (X on the left controller, H on a PC page) after each feature and quote the numbers.

Rendering traps:

- **Z-fighting.** Two differently coloured faces facing the same way must be at least 3 mm apart near the player and 8 mm out in the world, or they flicker in the headset; the emulator rarely shows it. `test/z-fighting.test.ts` checks every registered model. Make trim stand proud, end parts inside one another, or give the faces one colour. Don't lower the 5 cm near plane.
- **No camera-facing sprites or `Points` for world objects**: they read as odd orbs that swim as the head turns. Use real 3D geometry, with an emissive material for a glow.
- **Seams.** Weld a cylinder's seam before jittering vertices (`cornerKey` in `src/scene-assets/lowpoly.ts` rounds to integers so `-0` and `0` match); open-ended tubes need a ball at each sharp bend.
- **No CDN assets** (controller or hand models, fonts): the headless tests can't fetch them and the drawn gloves already replace the controllers.
- **T-junction cracks.** Where one face is split (a hole cut, a bake that subdivides near the player) beside a coplanar face that isn't, the shared edge gets a crack that sparkles with the sky behind it. Split the neighbours along the shared edge too, and build a big flat piece with holes in it as several plates rather than one shape: earcut fans long slivers from the holes to far corners.
- **The near plane.** Anything the player brings an eye up to (a sight, a scope, a map held close) vanishes nearer than `render.near` (5 cm). Move it back from the eye, drawn over what is behind it, rather than lowering the near plane.
- **Panels are drawn over the world** (depth test off), so they also paint over whatever is drawn before them, IWSDK's own ray included. Draw anything that must show on a panel after it (`PANEL_RENDER_ORDER` + 1), as `MenuPointerSystem` does.

Bodies, hands and comfort:

- The player's own body: hands only, no arms. Pose the gloves from trigger, grip and touch sensors (`src/sim/hand-pose.ts`); lock them onto handles while gripped; let go when the real hand strays 25 cm from the handle (never from the paddle, which goes with the hands: a hand dropped while it still squeezes takes hold again somewhere else, and the paddle flips). The crewmate can be drawn whole: in Track & Barrel VR a flat low-poly crewman made in code, its arms reaching into its gloves, read better than floating hands and better than a textured human model. Hang a seated crewmate's body from the seat, not the head, or it comes apart and stretches as they lean.
- WebXR grip space has its origin at the fist with −Z along the handle towards the thumb: align a held thing to the model's own fist axis (`FIST_AXIS`), not the controller's.
- Read grip state from `grip` in `src/systems/grip-system.ts`, not the gamepad, so controllers and tracked hands (fist or pinch) both work.
- The player sits with their eyes 1.0 m above the canoe floor. Put everything they use between hip and chest height, within arm's reach of the seat.
- Keep the player inside the walkable area by limiting where their head can go, not where the play space's origin is, so a step in the real room can't carry them through a wall or off an edge. Here the player is seated and nothing walks.
- Never move the view by itself because of where the head is. Track & Barrel VR put a player back in their seat when they leaned too far, and the view jumped there and back as they leaned. When a head goes where it shouldn't (into a wall, out of a seat), fade the whole view to black with a sign saying how to get back, and move the player only when they ask (a menu button) or recentre the headset (the reference space's `reset` event). Fade the view, don't push the head.
- Whenever the game moves the player somewhere new (a seat swap, a respawn, a new level), close any open panel or move it with them: a menu left behind at the old place kept its ray and left the trigger dead.
- Never judge an object's speed from its drawn position over one frame: after a slow frame several physics steps land at once. Read the physics body's velocity, and move held objects to the hand each frame.
- If players ride a moving vehicle, keep its floor under their feet and limit its lean to a few degrees. Whenever the game halts or pauses the vehicle by itself (the crewmate stepped away, a reconnect, a stop button), put a sign in front of the player saying why, so a sudden stop doesn't read as a bug.

Menus and input:

- Settings that apply at once live in the in-VR game menu (Y on the left controller, B or Y closes, M on a PC page); ones read at load go under Start-up settings on the page. Never ask the player to edit URL parameters, though every setting also reads from the URL for tests.
- Show every choice as a row of buttons; dropdowns don't work with a ray. Panels open about 1.3 m away and never block the view once the game is running.
- UIKitML `:hover` sticks under an XR ray; never use hover for a selected look.
- Keep the page's own Enter VR button and ask for the microphone on the 2D page before VR.
- Vibration: try WebXR haptic pulse, then Gamepad rumble (`src/systems/haptics.ts`); Chrome on PC may pass neither.
- Panel buttons go through `PanelUi.on`, which counts a press down and up anywhere on the same button ([docs/menu-pointer.md](../../../docs/menu-pointer.md)). Never listen for `click` on a panel element: the pointer library's click needs both on the very same child (a word or the card behind it) within 0.8 s, and squeezing the trigger slides the dot off a word, so presses were lost.
- Thumbsticks: under the `xr-standard` mapping the stick is axes 2 and 3, but some PC runtimes report a Rift Touch controller with only two axes or no standard mapping, and the stick then sits in axes 0 and 1, where IWSDK's reading never looks (Track & Barrel VR's `src/sim/stick.ts`). If a stick does nothing on one headset, show the raw axes on the perf HUD and fall back to them.
- Floating pop-up signs in front of the player wear thin fast. Keep them for setting up (calibration, waiting for the crewmate) and for what the player must act on now; put game news somewhere in the world (a board in the cabin) or in a voice, with game pop-ups off by default.

Sound:

- Never mix a dry copy of a sound with the output of an HRTF `PannerNode`: Chromium's HRTF comes out about 6 ms late, so the two comb-filter each other (notches every 160 Hz that sweep as the head turns). Send a placed sound's share through the panner and the all-round share through a reverb.
- Nobody can listen in the cloud. Render the game's own audio graph offline to WAV (an `OfflineAudioContext` in a headless page) and tune by measuring it (levels by third-octave, the envelope's modulation) against a real recording, then ask for a headset listen. Engines and machines built from even, regular pulses sound like an 8-bit game: real ones are a dense comb of tones with cylinders that differ.

PC VR over Link and Air Link: Chrome or Edge only, Meta Horizon Link as the active OpenXR runtime, and Chrome's "Use graphics acceleration when available" on (the game warns when it sees a software renderer). Link can take a minute to start a session and its permission bubble appears on the PC monitor, so say so on screen.

## Tests

Read `docs/testing.md` first. While developing:

1. Always `npm run typecheck` (type errors can stop systems initialising without a console error), `npm run lint`, `npm run format` and `npm test`.
2. Then the browser test that covers the change: `npm run test:xr` for one player's hands, controls, physics and flow; `npm run build && npm run test:net` for anything shared, narrowed with `ONLY_RIVER=1` (or `=lag`), `ONLY_BOT=1` or `ONLY_LIFECYCLE=1`.
3. Both browser tests before marking a PR ready.

A change to the rivers, the canoe or the paddles must keep `test/run.test.ts` green: scripted crews run every river at every level in both canoes.

Habits that kept CI green:

- Each check waits for the state it checks (boards redraw every 250 ms, a ray click needs about half a second); emulator frames take 15 to 45 ms here, and a frame every 0.2 to 1.2 s on GitHub's runners, changing by the hour. Read [docs/testing.md](../../../docs/testing.md#a-check-must-hold-at-any-frame-rate) before writing a check with a time in it.
- Wait for the state the next frame sets, not only the value an action sets at once; wait for something newer than the action (a message on a board since you pressed), not just any.
- An XR step starts from the state it needs (repair, put the player back, reset the clock), never from what the step before left: random effects and leftovers made steps fail only after other steps.
- A sign that fades in game time can be gone before a slow page is read: hooks keep the last sign's text (`lastSign`) for tests to check, not its visibility.
- Before blaming a pull request for a red browser test, compare the runner's speed with `main`'s (the net test's `packetIntervalMs` in `net-report.json`): the same code fails on a slow hour and passes on a fast one, and the fix is a check that holds at any speed.
- Random events (gusts, breakdowns, weather) get a URL switch to turn them off in tests and a Practice button to send one on purpose.
- When a check is flaky, log the moment it fails in the page and reproduce with `THROTTLE=6`. Never skip, disable or loosen a test to get green.
- Don't edit `src/` while the XR test runs: Vite reloads the page and the CLI fails.
- Stop a leftover dev runtime (`npx @iwsdk/cli dev down`) before `npm run test:net`: its browser takes cores and fails the pose checks. Always `npm run build` before it; a stale `dist` gives baffling errors.
- Checks too costly for every pull request (spike rigs, repeats of a section under lag, smoothness measurements) can run nightly instead, behind a `TEST_EXTRAS` switch, as Track & Barrel VR's do.
- In a cloud container the preinstalled Chromium may be a different build from the one Playwright expects: point `PLAYWRIGHT_BROWSERS_PATH` at a folder that links the expected `chromium-<rev>` and `chromium_headless_shell-<rev>` names to the installed ones, rather than downloading.

The pass marks the person cares about can't be proved in the cloud: feel, readability, flicker in stereo, comfort and platform quirks. That is what the headset check at the end of each design note is for; ask them to report what the screen or wrist HUD says, not only how it felt.

## Before you open the pull request

- [ ] Design note with a numbered headset check at the end
- [ ] `src/sim` logic unit-tested; packets round-trip tested
- [ ] New models in the z-fighting test; no sprites; no new real-time lights; controls reachable seated
- [ ] Practice menu shortcut, and the practice crewmate does its part
- [ ] `window.__<feature>` hook with an XR step, and a net check if it is shared
- [ ] Typecheck, lint, formatting, unit tests and the covering browser test pass locally; both browser tests before ready
- [ ] Perf HUD still within budget, and `npm run test:budget` passes (or its budget raised on purpose)
- [ ] Progress record updated

Then open the PR against `main`, merge `main` into it, turn on auto-merge if the project uses it, and drive CI to green. A conflict that appears after CI passes sends no notice: check the PR actually merged. A pull request that reformats the whole tree merges with a merge commit, not a squash, so the commit named in `.git-blame-ignore-revs` survives.
