# Paddling

Two people move one canoe, and only their strokes move it. This note says how a pair of controllers becomes a paddle, a paddle becomes a push, and what the two of you can do with it. Code: `src/sim/paddle.ts` (hands to paddle to force), `src/sim/canoe-sim.ts` (the canoe), `src/systems/paddle-system.ts` (hands, keyboard, packets, drawing, vibration), `src/sim/paddler-ai.ts` (the computer paddler).

## What the players do

Squeeze both grips to take the paddle. The higher hand holds the T-grip and the lower one sets which way the shaft points. The paddle is one rigid stick 1.45 m long, and each hand stays where it took hold of it. Letting go with both hands clips it to the right gunwale; one hand alone paddles at 40 % strength.

**Hands stay put.** A real shaft keeps the hands a fixed distance apart; two controllers don't, and their distance changes all through a stroke. The places the hands hold are set when the second hand takes hold (the lower one 30 to 88 cm down the shaft). After that the line between the hands points the paddle, and any difference in distance is shared equally between them, so each glove is at most 7.5 cm from its hand (further where the [canoe](#the-paddle-and-the-canoe) or a rock holds the paddle back). Hands more than 15 cm nearer or further apart than their places drag the lower one along, and it stays at its new place. So a first hold taken with the hands too close puts itself right in the first stroke or two. To hold it somewhere else, let go with one hand and take hold again.

**No letting go by itself.** A hand holds the paddle for as long as its grip is squeezed, however far the real hand strays: a hand that dropped off while still squeezing would take hold again somewhere else. A squeeze that relaxes a little (down to a quarter) still holds. A hand or controller the headset can't see holds on for a second, and the paddle goes with the other hand until it is found. A hand still squeezed after hauling the crewmate in, or after the bailer, doesn't take the paddle until it is squeezed anew.

**Which hand is on top.** The paddle doesn't turn end for end when a hand takes hold:

| What happens | Which hand gets the T-grip |
| --- | --- |
| Both take a stowed paddle, within 0.4 s of each other | The higher. If they are within 20 degrees of level, the one that had it last |
| One hand has it and the other takes hold | The one further from the blade, so the paddle stays the way round it was. With the blade more than 37 degrees up in the air, the higher |
| The hands meet and pass each other along the shaft | They change places; the paddle stays as it is |
| Both hold on with the blade more than 37 degrees up for a quarter of a second | They change ends, the paddle turns the right way up, and both controllers knock |

**Changing sides.** Either lift the blade over the boat and raise the lower hand well above the other, still squeezing (the last row above), or let go, move both hands across and squeeze again. A hand taking hold or letting go moves the paddle to its new place over 0.12 s, and that movement doesn't push the canoe.

**Turning the blade.** The top hand turns the paddle about its shaft, degree for degree, as a real T-grip does. The T lies square to both the shaft and the way the knuckles point. With the palm over the top that is simply along the fist, and it still works with the fist upright, which is how a controller is often held; the glove is then drawn palm down on the T with the knuckles the same way. When the knuckles point straight down the shaft the hand says nothing about the turn, so the blade stays as it was. One hand alone carries the whole paddle round with it, from however it lay when the other hand let go. Taking a stowed paddle with one hand takes the shaft if the fist is upright and the T-grip if it is flat. How it is turned decides how much of the push it gets ([below](#the-blades-angle)). Code: `PaddleHands` in `src/sim/paddle.ts`, with the fist's axes in `src/sim/fist.ts`. The crewmate's page works it out from the same hand poses, so nothing more is sent for the drawing; scripted paddlers put their palm on the T so theirs reads the same way.

| Stroke | How | What it does |
| --- | --- | --- |
| Forward | Reach ahead, blade in, pull back past the hip | Forward, and turns away from the side it is on |
| Back | The same, reversed | Slows, then backs up |
| Draw | Reach out to the side, pull the blade in | Pulls your end of the canoe that way |
| Pry | Blade in beside you, push out | Pushes your end away |
| Rudder | Trail the blade behind, still | Steers while moving; the outward angle sets which way |
| Hold | Keep the blade still in the water | Brakes on that side |
| Shove off | Set the blade against a bank, a rock or a fallen tree and push | Moves your end of the canoe away from it ([below](#shoving-off)) |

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

### The blade's angle

A blade pushes when its flat side meets the water. Turned edge-on, it slips through. **Blade angle** in the game menu says whether that matters: **Counts** (the default) or **Doesn't count**, where a blade pulls the same whichever way it faces. Also `?blade=real` or `?blade=easy`. It is each player's own choice, for their own paddle.

| The blade is turned from square by | Its share of the push |
| --- | --- |
| up to 33 degrees | all of it |
| 45 degrees | 87 % |
| 60 degrees | 63 % |
| 75 degrees | 35 % |
| 90 degrees (edge-on) | 5 % |

- Square means facing the way the blade moves through the water. A forward or back stroke wants the T-grip across the canoe, and a draw or pry wants it along the canoe. A blade held still brakes only if it faces the water going by. A rudder steers only if it trails on its edge rather than lying flat.
- Only the turn about the shaft counts, not how the shaft slants, which changes all through a good stroke.
- The angle changes how hard the blade pushes, not which way: the push is still straight against the pull. Slanting the blade doesn't slide the canoe sideways.
- Slicing the blade forward edge-on under the water, ready for the next stroke, now costs next to nothing, as it does for real.
- The hum in the controllers follows the push, so a slipping blade goes quiet. After about 1.2 seconds of pulling edge-on, a tip says to turn the top hand.
- Shoving off a rock works at any angle.
- Scripted paddlers (the computer, the practice crewmate, the keyboard) always hold their blades square, so it never affects them.

Code: `squareness` in `src/sim/paddle.ts`, `EdgeWatch` in `src/sim/tips.ts`. In a crew, each paddle packet carries which way the blade is turned and whether that counts, so both pages work out the same push.

## Shoving off

Set the blade against anything solid (a bank or the shallows beside it, a rock, a fallen tree) and push: the canoe moves away from it, your end first. It is the way out when she is stuck alongside a bank, where there is no room for a stroke on that side.

- She goes as far and as fast as your arms push. The blade gives a little, like a stiff spring, up to 300 N, about twice a stroke. With one hand it is 40 % of that.
- It grips as well as shoves, so pushing at a slant also walks her along the bank.
- A blade held out between her and a rock slows her before she hits it.
- Against a bank only how far you push counts. Lowering the blade on to the bottom, or touching it in an ordinary stroke close in, doesn't move her.
- It works at any blade angle, and a blade over the top of a low rock misses it.
- The controllers knock when the blade meets something solid and hum while it shoves, and there is a knock to hear. The paddle is drawn stopped at the stone, up to about 20 cm from where the hands have it, with the gloves on it.
- Shoving off a bank also starts a run, like a first stroke.

When you shove, the computer paddler moves its end the same way. If she sits stuck beside something for about a second and a half while you are paddling, it shoves its own end off. A tip explains the move when she is nearly still beside something solid. On a flat page, hold Z or C with the bank on that side.

Code: `shoveOff` in `src/sim/canoe-sim.ts`, and what is solid where in `src/sim/river.ts`, which the drawn banks and rocks share. Each player's page works it out from the paddles it already sends, so there is nothing new in the packets.

## The paddle and the canoe

The paddle doesn't cut through the canoe's sides. It stops against the hull or the gunwale and slides along it, with a light tap in the hands. A real hand can't be stopped, so the paddle gives way instead of the hand, and never so far that it gets in the way of a stroke:

- Only the way the shaft points changes. It tips about the T-grip, so the top hand always stays on the paddle.
- It tips at most 11 degrees from outside the hull and 6 from inside. Past that the hands have plainly gone through, and the paddle goes to where they are rather than sticking.
- A stroke that cuts up to 15 cm inside the hull still counts as outside, so a sloppy pull close to the canoe runs along the side and pushes in full.
- Lifting the paddle over to change sides is never stopped.
- A blade inside the canoe is not in the water, so it neither pushes nor brakes.
- Seats, thwarts, bags and the other paddler don't stop it. In a cramped seat that would catch the paddle more often than it would look right.
- Scripted paddlers' strokes are laid out to clear the hull. Theirs are guarded only in the drawing.

**The bailer** hangs on a peg inside the left gunwale, just ahead of the knee, clear of the canoe and the legs. In the hand it stops against the sides, the floor, the seats and the thwarts. Once the hand is 15 cm past, it comes through to the hand. It fills and empties by where the jug is, so it can't be emptied through the side.

While stowed, the bailers, the clipped-on paddles and the lashed bags rock with the hull as waves and the crew tilt it (`src/systems/riders.ts`). Anything new that is stowed aboard should be added there.

Code: `src/sim/hull-guard.ts` and `src/sim/bailer.ts`.

## The two seats

The bow's eyes are 1.35 m ahead of the middle and the stern's 1.45 m behind it, both 1.0 m above the canoe floor. The bow sees rocks first and dodges with draws and prys; the stern sees the whole boat and holds the line. Pick a seat in the menu. In a crew, a swap happens once both want it.

## Alone: the computer paddler

Playing solo, the computer takes the other seat. It paddles on the opposite side in time with you, copies what you are doing (forward, back, draw, pry, and braking once you have held your blade still for about half a second), and stops when you stop. A stroke is judged by what most of its push did, so a blade that wanders sideways as it goes in is still a forward stroke. It leans with you, shoves when you are pinned, bails above 62 litres and hauls you in if you fall out. The practice crewmate (a second page with `?bot=1`) is the same paddler over the network.

### Keeping straight, and telling it where to go

You choose the way; the computer paddler shapes its strokes to take her there. While you both paddle forward it slants its blade out or in as it pulls (as a real stern paddler does with a J-stroke), so that she keeps to the aim however hard, slowly or crookedly you pull, and it learns the slant your strokes need over a few pulls. More than 24 degrees off, it changes to draws or prys, or to wide sweeps where those turn her better. Carried sideways by the current, it points her up to 20 degrees past the aim, so that she travels to where you want and not only faces it.

| You | The aim (`src/sim/mate-aim.ts`) |
| --- | --- |
| Look somewhere and keep paddling | There, once your look has rested in one place for 0.7 s. It is kept as a heading on the river, so keep looking at the gap while she comes round to it |
| Glance about, sweep the view, look down at your paddle or over your shoulder | No change: looks shorter than 0.7 s, more than 75 degrees off the bow, or more than 50 degrees up or down don't count. Nor do ones within 6 degrees of the aim, so a head held a little askew doesn't turn her for ever |
| Push either thumbstick left or right | That way for as long as you push, whatever you look at. It also turns her while you rest. Let go and she carries on the way she points |
| Draw, pry or rudder | Yours: it copies or carries on, and never steers against you |
| Paddle backwards | Straight back; looks don't count |

**Computer aims** in the menu picks **Where I look** (the default) or **By thumbstick** (looks never count; also `?mate=stick`). Looking is the default because both hands are busy and it is what people do anyway. The thumbstick is there for when you want to study a rock without going to it. Sitting in the stern you can see the computer paddler turn its head to where it is aiming.

**Its hands.** `StrokeArm` in `src/sim/stroke-script.ts` moves the blade and works out both hands from it. The hands stay where that paddler's arms can put them: the top one within 59 cm of its shoulder, ahead of it and no higher than the helmet, and the lower one slides along the shaft when its usual place is too far. Between strokes the blade swings out wide and the top hand drops in front of the chest, as a real paddler's does. To change sides the blade goes out ahead and round, never close past the body. Each hand is turned so its knuckles point away from its own shoulder, with the top palm on the T-grip. The body's measurements are in `src/sim/body.ts`, shared with the drawn paddler.

The practice crewmate goes by where the player looks too, but not by their thumbsticks, which aren't sent.

## On a flat page

A and D paddle on the left and right, S with them goes backwards, W carries on on the same side, Q and E draw, Z and C pry, R and T rudder, Space brakes, the left and right arrows lean, B bails, F hauls in a crewmate or a bag, V looks from behind, and dragging looks around, which also steers the computer paddler (not from behind). Comma and full stop stand in for the thumbstick. This is for testing and for a friend without a headset.

## Checks

`test/paddle-hold.test.ts` checks the hands stay at their places, and that the paddle doesn't flip when it is carried level, let go of and taken again, lost from sight, or waved about for ten minutes; the headset test pulls a hand far along the shaft and takes hold again with the blade above level. `test/paddle-turn.test.ts` checks the blade turns with the hands, and the headset test turns the top hand and watches the blade. `test/blade-angle.test.ts` checks how the push falls as the blade turns, for each kind of stroke, and the headset test holds a blade edge-on and tries both menu choices. `test/stroke-reach.test.ts` checks scripted hands stay within an arm's reach through every stroke and change of sides. `test/paddling.test.ts` checks each stroke does what the table says, that opposite sides go nearly straight, that 36 and 72 frames a second agree, that one lean is safe and two are not, and what the computer paddler does. `test/mate-aim.test.ts` checks which looks count, that she keeps within 10 degrees of straight against weak, slow and crooked strokes on either side from either seat (the worst of them used to turn her 95 degrees in 20 s), and that a player who only paddles forward, backs off rocks and looks down a good line finishes Willow Run and Granite Creek with a medal. The headset test takes the paddle with both grips and paddles off with real controller movement. The network test checks either player's strokes move the shared canoe.

`test/shove-off.test.ts` checks a shove moves her off a bank and a rock, no harder than the ceiling, much the same at 36 frames a second, and that a blade only lowered on to the bottom does nothing. `test/hull-guard.test.ts` checks the paddle stays out of the sides, gives way past its limit and leaves strokes and changes of side alone, and that the hung bailer touches neither the canoe nor the legs. The headset test pulls the paddle against the side, shoves off a bank and pushes the jug at the side from within.

## Headset check

1. Pick **Mirror Lake** and **Play solo**. Squeeze both grips: the paddle should come to your hands, the higher hand on the T-grip, and the gloves should look right on it. The T should stick out either side of the top glove, in the blade's colour.
   Twist the top hand: the T and the blade should turn with it. Let go with the lower hand and wave the paddle about: it should stay fixed in the hand.
2. Take ten easy forward strokes on the right. You should move off with the computer paddler on the left, and going faster should not need hard pulls.
3. Swap sides both ways: by lifting the blade over the boat and raising the lower hand, and by letting go and taking hold on the other side. The first should turn the paddle once, with a knock, when the blade is well up; carrying it across level should never flip it. While paddling, let go with one hand and take hold again a few times: the paddle should stay the way round it was.
   Watch your lower glove through ten strokes: it should stay at one place on the shaft. Say whether it ever looks too far from your real hand, and whether the paddle ever turned when you didn't mean it to.
4. Turn both ways with draws and prys, then stop by holding the blade still. Aim: straight, turn and stop within five minutes of first trying.
5. Paddle forward on one side only, looking ahead: she should run straight. Then look at a point on the shore to one side and keep paddling: she should come round to it and hold it. Glance about: she should not follow. Push a thumbstick while looking ahead: she should turn that way until you let go.
6. Say whether looking ever turned her when you didn't mean it to, or was too slow to; the rest time, 0.7 s, is easy to change.
7. Paddle forward, then turn your top hand a quarter turn and pull again: the blade should slip through, the hum should fade and a tip should say why. Do the same with **Blade angle: Doesn't count** in the menu: it should pull as before.
8. With **Counts** on, paddle for a few minutes without thinking about the angle. Say whether good strokes ever felt weak, or the tip came up when you were holding the paddle sensibly.
9. Press Y, then **Practice: By the bank**. Set the blade against the bank and push: she should move off it, bow first from the bow seat. Say whether it feels too strong, too weak or about right, and whether the paddle stopping at the bank looks natural.
10. Paddle down on a rock and hold the blade out against it: you should feel the knock and be able to push off.
11. Pull the paddle slowly into the canoe's side, then take ten quick strokes close to it and change sides a few times. The paddle should rest on the side and never cut through it, stick, or jump. Say if a stroke ever felt caught.
12. Look at the yellow jug on its peg: in waves it should rock with the canoe. Take it, and push it at the side, the floor and the seat. It should stop there and follow again as soon as you pull away. Then bail as usual.
13. Say whether your shoulders are tired after ten minutes, and whether the vibration feels like water.
