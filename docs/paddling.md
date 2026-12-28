# Paddling

Two people move one canoe, and only their strokes move it. This note says how a pair of controllers becomes a paddle, a paddle becomes a push, and what the two of you can do with it. Code: `src/sim/paddle.ts` (hands to paddle to force), `src/sim/canoe-sim.ts` (the canoe), `src/systems/paddle-system.ts` (hands, keyboard, packets, drawing, vibration), `src/sim/paddler-ai.ts` (the computer paddler).

## What the players do

Squeeze both grips to take the paddle. The higher hand holds the T-grip and the lower one sets which way the shaft points. The paddle is one rigid stick 1.45 m long: if the real hands drift apart it keeps its length and the gloves stay on it. To change sides, lift it over the boat and raise the other hand (it must rise 10 cm above the first, so a wobble doesn't swap them). Letting go with both hands clips it to the right gunwale; one hand alone paddles at 40 % strength.

**Turning the blade.** The top hand turns the paddle about its shaft, degree for degree, as a real T-grip does. The T lies square to both the shaft and the way the knuckles point. With the palm over the top that is simply along the fist, and it still works with the fist upright, which is how a controller is often held; the glove is then drawn palm down on the T with the knuckles the same way. When the knuckles point straight down the shaft the hand says nothing about the turn, so the blade stays as it was. One hand alone carries the whole paddle round with it, from however it lay when the other hand let go. Taking a stowed paddle with one hand takes the shaft if the fist is upright and the T-grip if it is flat. The turn is for the eye: the push still comes from how the blade moves, whatever way it faces. Code: `PaddleHands` in `src/sim/paddle.ts`, with the fist's axes in `src/sim/fist.ts`. The crewmate's page works it out from the same hand poses, so nothing more is sent; scripted paddlers put their palm on the T so theirs reads the same way.

| Stroke | How | What it does |
| --- | --- | --- |
| Forward | Reach ahead, blade in, pull back past the hip | Forward, and turns away from the side it is on |
| Back | The same, reversed | Slows, then backs up |
| Draw | Reach out to the side, pull the blade in | Pulls your end of the canoe that way |
| Pry | Blade in beside you, push out | Pushes your end away |
| Rudder | Trail the blade behind, still | Steers while moving; the outward angle sets which way |
| Hold | Keep the blade still in the water | Brakes on that side |
| Fend | Put the blade on a rock | Shoves the canoe off it |

Together: strokes on opposite sides go straight; the same side turns; two draws (or two prys) on opposite sides turn on the spot; a bow draw with a stern pry slides sideways.

**Leaning.** The canoe rolls with how far each head is from the centre line, up to 40 cm. One paddler leaning alone is safe. Both leaning the same way past 12 degrees for a second tips her over, and so does the current catching the upstream edge while sideways to it. Lean into turns and towards a rock you are stuck on.

## How a stroke becomes a push

The water is forgiving on purpose (design decision, [decisions.md](decisions.md)). The game reads what the stroke is for from the way the blade moves, and pushes the canoe that way:

- A blade counts as in the water from 4 cm under and at full strength 34 cm under.
- Full push, 135 N, comes at a blade speed of 1 m/s, a gentle pull. Pulling harder gives no more, because a controller gives no resistance to pull against.
- A stroke fades after 95 N·s, so one very long haul gains nothing over two strokes.
- A blade feels 30 % of the canoe's own speed, so a fast canoe can still be paddled.
- Forward strokes turn her a quarter less than they would for real, and draws, prys and rudders a fifth more, so a new pair goes roughly straight and can still steer.

Two paddlers at an easy pace reach about 2 m/s on still water. The controllers hum with the push and knock as the blade goes in.

## The two seats

The bow's eyes are 1.35 m ahead of the middle and the stern's 1.45 m behind it, both 1.0 m above the canoe floor. The bow sees rocks first and dodges with draws and prys; the stern sees the whole boat and holds the line. Pick a seat in the menu. In a crew, a swap happens once both want it.

## Alone: the computer paddler

Playing solo, the computer takes the other seat. It paddles on the opposite side in time with you, copies what you are doing (forward, back, draw, pry, and braking once you have held your blade still for about half a second), and stops when you stop. It never steers for you. It leans with you, shoves when you are pinned, bails above 62 litres and hauls you in if you fall out. The practice crewmate (a second page with `?bot=1`) is the same paddler over the network.

## On a flat page

A and D paddle on the left and right, S with them goes backwards, W carries on on the same side, Q and E draw, Z and C pry, R and T rudder, Space brakes, the left and right arrows lean, B bails, F hauls in a crewmate or a bag, V looks from behind, and dragging looks around. This is for testing and for a friend without a headset.

## Checks

`test/paddle-turn.test.ts` checks the blade turns with the hands, and the headset test turns the top hand and watches the blade. `test/paddling.test.ts` checks each stroke does what the table says, that opposite sides go nearly straight, that 36 and 72 frames a second agree, that one lean is safe and two are not, and what the computer paddler does. The headset test takes the paddle with both grips and paddles off with real controller movement. The network test checks either player's strokes move the shared canoe.

## Headset check

1. Pick **Mirror Lake** and **Play solo**. Squeeze both grips: the paddle should come to your hands, the higher hand on the T-grip, and the gloves should look right on it. The T should stick out either side of the top glove, in the blade's colour.
   Twist the top hand: the T and the blade should turn with it. Let go with the lower hand and wave the paddle about: it should stay fixed in the hand.
2. Take ten easy forward strokes on the right. You should move off with the computer paddler on the left, and going faster should not need hard pulls.
3. Swap sides by lifting the paddle over the boat. It should follow without flipping.
4. Turn both ways with draws and prys, then stop by holding the blade still. Aim: straight, turn and stop within five minutes of first trying.
5. Say whether your shoulders are tired after ten minutes, and whether the vibration feels like water.
