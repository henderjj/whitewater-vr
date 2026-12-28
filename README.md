# Whitewater

A two-player co-op VR game: paddle a tandem canoe down a river together, from flat water up to serious rapids. There is no wheel. The canoe goes only where both players' strokes take it. It runs in the browser on Meta Quest 3 and on PC VR through Meta Horizon Link from the same address, and is built with [IWSDK](https://iwsdk.dev) (Immersive Web SDK).

- **What is in it and what is untested:** [docs/progress.md](docs/progress.md)
- **What comes next:** [docs/roadmap.md](docs/roadmap.md)
- **Why it is the way it is:** [docs/decisions.md](docs/decisions.md)

## Features

| Feature | Note |
| --- | --- |
| Paddling with two hands on one paddle, leaning, and a computer paddler when alone | [docs/paddling.md](docs/paddling.md) |
| A lake and three rivers, water levels, gates, bags, medals, ghosts and rescues | [docs/rivers.md](docs/rivers.md) |
| One canoe shared by two players, and who decides what | [docs/networking.md](docs/networking.md) |
| Comfort: level horizon, turning caps, Gentle river, recentring | [docs/comfort.md](docs/comfort.md) |
| Low-poly rivers and moving water | [docs/graphics.md](docs/graphics.md) |
| Sound made in the browser | [docs/sound.md](docs/sound.md) |
| Start screen, crews by four-letter code, and the game menu | [docs/start-and-menu.md](docs/start-and-menu.md) |
| Posed gloves that close on what they hold | [docs/hands.md](docs/hands.md) |
| Tests, and how CI runs them | [docs/testing.md](docs/testing.md) |

## Controls

| In VR | |
| --- | --- |
| Take the paddle | Squeeze both grips; let go to clip it to the canoe (or **Press once** in the menu) |
| Paddle | Move it as you would a real one, its flat side facing the way you pull (or **Blade angle: Doesn't count** in the menu) |
| Lean | Move your head to the side |
| Bail | Grab the yellow jug ahead of your left knee, scoop low, tip it over the side |
| Take a bag, or pull in your crewmate | Reach out and squeeze |
| Game menu | Y on the left controller; Y or B closes it |
| Performance numbers on the wrist | X |

On a page without a headset: A and D paddle, S with them goes backwards, Q and E draw, Z and C pry, R and T rudder, Space brakes, the left and right arrows lean, B bails, F grabs, V changes the view, drag looks round, and M opens the menu.

## Putting it online

One-time steps for the repository's owner:

1. **Settings → Pages**: set the source to **GitHub Actions**. Pages on a private repository needs a paid GitHub plan.
2. For playing with a friend, set up the crew lobby: a free Cloudflare account and two repository secrets, step by step in [lobby/README.md](lobby/README.md). Never paste the secrets into a chat. Solo play works without it.
3. **Actions → CI → Run workflow** on `main`, or merge anything. Every merge to `main` then tests, deploys the lobby and publishes the game.

## Run it on your own computer

```sh
npm install
npm run dev         # dev server and a browser with an emulated Quest 3
npm run lobby       # the crew lobby, for two players (the dev server passes /parties to it)
npm run typecheck && npm run lint && npm run format && npm test
npm run test:xr     # one player in an emulated headset (pictures in artifacts/)
npm run build && npm run test:net     # two players over a bad network
npm run test:budget # draw calls and triangles (after a build)
```

**On a Quest 3** by USB: turn developer mode on, run `adb reverse tcp:8081 tcp:8081`, and open `https://localhost:8081/` in the Quest Browser. On the same Wi-Fi, open the network address from `npx iwsdk dev status` and accept the certificate warning. After a deploy, Ctrl+Shift+R clears an old build.

**On PC VR**: make Meta Horizon Link the active OpenXR runtime, connect by Link or Air Link, and use Chrome or Edge on Windows with graphics acceleration on ([docs/spikes/s8-pcvr.md](docs/spikes/s8-pcvr.md)).

**Testing two-player parts alone:** choose **Two pages: practice crewmate** on the start screen and open the link it shows on a PC. That page plays the second paddler. Keep it showing, because a hidden tab counts as a player who stepped away.

## Settings

Everything a player needs is in the game menu and is remembered. The page's **Start-up settings** hold the ones that need a reload. Any of them can also go in the address, which wins:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `river` | lake | `lake`, `willow`, `granite` or `thunder` |
| `level` | medium | Water: `low`, `medium` or `high` |
| `boat` | steady | `steady` or `swift` |
| `seat` | bow | `bow` or `stern` |
| `comfort` | 0 | `1` is the menu's Gentle river |
| `vignette` | standard | `standard`, `spray` or `off` |
| `grip` | hold | `hold`, or `toggle` to press once |
| `blade` | real | `real`: a blade turned edge-on slips through the water; `easy`: its angle doesn't count |
| `sound` | 1 | 0 to 1 |
| `tips` | 1 | `0` hides them |
| `hud` | 0 | `1` shows performance numbers from the start |
| `hz` | 90 | Refresh rate to ask for |
| `foveation`, `fbscale` | 1, 1 | Fixed foveation (0 to 1) and framebuffer scale |
| `room`, `lobby`, `name` | | Crew to join, lobby address, your name |
| `voice`, `voiceloop` | spatial, 0 | `spatial`, `plain` or `off`; echo-cancelling loopback |
| `fist`, `pinch` | 0.6, 2 | When tracked hands count as gripping |
| `bot` | 0 | `1` makes this page the practice crewmate |
| `netlag`, `netjitter`, `netloss` | 0 | Testing: a worse network |
| `label` | | A tag for the performance CSV |

## How the code is laid out

```
src/sim/            the game without graphics, unit-tested: river, rivers, canoe-sim, paddle, paddler-ai, run, reconcile, tips
src/net/            lobby, WebRTC, packets, clock sync, voice, presence
src/systems/        IWSDK systems: run, paddle, aboard, seat, river view, signs, sound, hands, menus, network
src/scene-assets/   models made in code: scenery, water, canoe, props, paddlers, hands
src/game-state.ts   the canoe, run and choices the systems share
src/index.ts        starts the world and lists the systems in order
public/             the scene and the menu panels
lobby/              the crew lobby (Cloudflare Worker, and a local server)
test/, scripts/     unit tests; headset, two-player and budget tests
docs/               a note for each feature, decisions, progress, road map
```

Working on it: [AGENTS.md](AGENTS.md) holds the conventions and `.claude/skills/build-coop-vr-feature` the steps for a new feature.

## License

[MIT](LICENSE). What comes from others, and under what terms, is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
