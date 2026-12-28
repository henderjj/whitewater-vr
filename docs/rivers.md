# Rivers

Each river is one block of data in `src/sim/rivers.ts`. `src/sim/river.ts` turns it into something that can be asked, at any point, how fast the water goes, how high it stands and how much foam is on it. The same answers push the canoe, draw the water and place the rocks, so what players read is what moves them.

## The four rivers

| River | Grade | Run | What it teaches | Gold / silver / bronze (medium water) |
| --- | --- | --- | --- | --- |
| Mirror Lake | Flat water | 112 m | Going straight, turning, stopping. Tips teach each stroke | 1:25 / 1:55 / 2:45 |
| Willow Run | Class I to II | 366 m | Eddies, a few rocks, one wave train, one narrow canyon | 2:45 / 3:25 / 4:30 |
| Granite Creek | Class III | 418 m | Bags to bring to the camp, chutes, a ledge, a fallen tree | 2:55 / 3:40 / 5:00 |
| Thunder Gorge | Class IV to V | 468 m | Fast water, big holes, few eddies | 2:50 / 3:35 / 5:00 |

Each of the three rivers runs at three **water levels**. Low is 22 cm down and a fifth slower with more rocks showing. High is 35 cm up and a quarter faster: some rocks are drowned, and holes and waves are a third stronger. Two **canoes**: the Prospector (steady) and the Arrow (less drag, but about 40 % tippier).

## Reading the water

| Feature | Looks like | Does | What to do |
| --- | --- | --- | --- |
| Tongue | A smooth dark V pointing downstream | The clear way through | Aim for its point |
| Rock | Foam piled upstream, a wake pointing upstream | Stops you; side-on in fast water, pins you | Go round, or fend off |
| Eddy | Smooth water by the bank or behind a rock, with a flag where it is worth a stop | Drifts back upstream; saves your place | Turn in sharply together |
| Wave train | A line of standing waves | Splashes water aboard, more if you are side-on | Keep straight, keep speed |
| Hole | A white line across the river | Holds and shakes a slow boat; can throw the bow paddler out | Hit it straight and fast, or miss it |
| Strainer | A fallen tree | Water goes through, canoes don't; pins fast | Keep well away |

## A run

- The canoe waits at the bank until the first stroke. The clock starts 3 m on.
- **Gates**: go between the poles. A missed gate costs 5 seconds. Poles are green ahead, gold once cleared and dull once missed.
- **Bags**: lean out and squeeze beside one, or hook it with your blade. A capsize loses one.
- **Eddies** save your place.
- **Capsize**: the view goes dark, 15 seconds are added and you both come up in the last eddy you reached.
- **Take-out**: the result board shows the time, penalties, gates, bags, capsizes and medal.
- **Past the take-out** the current dies away over 20 m into a still pool with a round shore. The canoe glides to rest there, and the crew can paddle about until they run again or pick another river.
- **Your best run** on that river, water level and canoe is kept in the browser and raced as a pale ghost canoe.

## Where a river ends

Both ends of every river, and of the lake, are closed by a half circle of shore as wide as the river there. The stretches in the data run straight into it, so a river needs nothing extra.

- **Current:** it picks up over the first 10 m, and dies away over the 20 m past the take-out (`River`'s constructor). Leave at least 20 m after `finish`.
- **Shore:** `River.outBy` says how far out a point is, along the river or round an end, and `River.shoreward` which way the shore lies. The banks' push on the canoe, shoving off, the water (`endPool`), the banks (`strips`) and the land all use them, so what stops the canoe is what is drawn.
- **Checked by** `test/river-ends.test.ts`: no gap in the ground or water round either end, and a canoe that drifts or is paddled hard at an end stays on the water, on every river at every level.

## Trouble

- **Water aboard** makes her heavy, slow and tippy; 160 litres swamps her. Take the yellow jug hanging ahead of your left knee, scoop low and tip it over the side: 8 litres a time.
- **Pinned** broadside on a rock (over a second in a strong current): both lean towards the rock and shove with the paddles for about a second and a half.
- **Thrown out** by a hard knock or a big hole: you hang on to the gunwale, so your view stays with the boat, and your crewmate reaches over and squeezes to pull you in. If nobody can for 12 seconds you climb back yourself, so a run never sticks.

The host decides all of these ([networking.md](networking.md)).

## Adding a river

1. Add a `RiverSpec` to `src/sim/rivers.ts`: `stretches` end to end (length, turn, width, current, drop, bank kind), then `features`, `gates` and `packs` by station `s` (metres downstream) and `n` (metres right of the centre).
2. Leave a way through: 2.4 m clear of rocks is easy, 1.5 m is hard. Put an eddy before and after anything likely to tip a crew. Don't end an eddy less than 18 m above a gate on the same side: crews line up early, the bow goes into the still water and she is spun to face upstream (`test/line-up.test.ts`).
3. Add it to `RIVERS`. The start screen has four river buttons, so a fifth needs a place in `public/ui/start.uikitml` and `menu.uikitml`.
4. Run `npm test`. `test/river.test.ts` checks the data makes sense, `test/z-fighting.test.ts` checks its banks, and `test/run.test.ts` sends two scripted paddlers down it at every water level in both canoes: they must finish, clear every gate and not capsize. Set the medals from their time.

## Headset check

1. **Willow Run**, medium water. Can you see the way through each rapid soon enough to act on it? Say which rock or wave surprised you.
2. Turn into an eddy with a flag. Does the still water feel like a rest?
3. Menu, **Practice**: **On a rock**, **Fall in**, **Take on water**, **Capsize**. Each should make sense from the tip alone.
4. **Granite Creek**, medium water, from the fallen tree to the fifth gate (on the left): line up for the gate as early as you like. She should no longer be spun round. Turning into the flagged eddy on the left after the tree should still turn her, as an eddy does.
5. **Granite Creek** with bags, then **Thunder Gorge** at high water. Say if Thunder is unfair rather than hard.
6. Finish any river, or press **Practice**, **Next eddy** until the canoe is by the orange banner, and paddle on past it. The water should go still, she should glide to a stop, and there should be shore all round with nothing to float out into. Push her into the far shore: she should stop at the water's edge.
