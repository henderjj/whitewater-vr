# Progress

The running record of where the game is, so anyone can pick up the work. Update it with every feature. What comes next is in [roadmap.md](roadmap.md), and why things are as they are in [decisions.md](decisions.md).

## Built

First version, December 2026:

| Part | What there is | Note |
| --- | --- | --- |
| Paddling | One rigid paddle in two hands; forward, back, draw, pry, rudder and hold; shoving off banks, rocks and trees; the paddle stops against the canoe's sides; a blade turned edge-on slips, which can be turned off; vibration; keyboard on a flat page | [paddling.md](paddling.md) |
| The canoe | Shared balance, water aboard, two canoes, knocks, pins, capsizes | [paddling.md](paddling.md), [rivers.md](rivers.md) |
| Rivers | A practice lake and three rivers up to Class V, three water levels, rocks, eddies, waves, holes, fallen trees, tongues | [rivers.md](rivers.md) |
| A run | Gates, bags, eddy checkpoints, penalties, medals, best run and ghost | [rivers.md](rivers.md) |
| Rescues | Bailing by hand with a jug the canoe stops, hauling a swimmer in, working off a rock | [rivers.md](rivers.md) |
| Two players | One shared canoe with prediction, seat swaps, voice, reconnecting | [networking.md](networking.md) |
| One player | A computer paddler in the other seat, who keeps her straight and steers to where you look or push a thumbstick | [paddling.md](paddling.md) |
| Comfort | Level horizon, spin caps, Gentle river, dark or spray ring, recentre | [comfort.md](comfort.md) |
| Paddlers and hands | Life-size paddlers with a sculpted face, whitewater helmet, wet suit and life jacket; neoprene gloves | [graphics.md](graphics.md#canoe-and-paddlers), [hands.md](hands.md) |
| Look and sound | Low-poly rivers, foam that follows the current, procedural sound | [graphics.md](graphics.md), [sound.md](sound.md) |
| Menus and tips | River picker, game menu, Practice buttons, tips, slate and result board | [start-and-menu.md](start-and-menu.md) |

Tested by unit tests, one emulated headset, two pages over a simulated bad network, and a drawing budget ([testing.md](testing.md)).

## Headset play-tests

**28 December 2026, first quick run.** What it found, and what was done about the paddle, bailer and water:

| Found | Cause | Fix |
| --- | --- | --- |
| Paddle shaft drawn wrongly | Every tube in the game had its faces turned inwards | Turned outwards, and a test for it |
| No T-grip to be seen | Same fault, and it was barely wider than the glove | Wider, rounded, in the blade's colour |
| Paddle angle doesn't match the hand | The blade was turned by the kind of stroke, not by the hand | [The top hand turns it](paddling.md#what-the-players-do) |
| Gaps in the bailer | Two thin open tubes with no rim, and a handle that didn't reach them | Rebuilt as one closed skin |
| Light on the water moves with the head | The sky's reflection was worked out in the headset's own tilted axes | [Worked out in the river's](graphics.md#water) |

**The same day, from pictures of the computer paddler:**

| Found | Cause | Fix |
| --- | --- | --- |
| Top hand holds the T-grip backwards | Which way it faced was worked out from the head, and kept from the moment it took hold | Knuckles always point away from its own shoulder, and the glove follows a hand that comes round ([hands.md](hands.md#locking-hands-to-what-they-hold)) |
| Arms look very long in some poses | The hands followed the blade out of the arms' reach | [Hands stay within reach](paddling.md#alone-the-computer-paddler) in every stroke |

**The same day, further notes:**

| Found | Cause | Fix |
| --- | --- | --- |
| No way to push off a bank | Only rocks pushed back at the blade, and weakly | [Shoving off](paddling.md#shoving-off) banks, rocks and fallen trees |
| The paddle passes through the canoe | Nothing stopped it | [It stops against the sides](paddling.md#the-paddle-and-the-canoe), and gives way before it can spoil a stroke |
| The bailer hangs through parts of the canoe, and passes through it in the hand | It hung on nothing, and nothing stopped it | A peg clear of the canoe and the legs, and it stops against the sides, floor, seats and thwarts |
| The lower hand slides up and down the shaft | The glove was put level with the real hand every frame, and two hands with nothing between them never keep their distance | [Each hand stays where it took hold](paddling.md#what-the-players-do) |
| The paddle once flipped in the hands | Two causes, both repeated in tests. With both hands on it, a blade raised 10 degrees above level swapped the hands' ends. And a hand taking hold again got the T-grip whenever it was the higher, by however little | Taking hold never turns it end for end; both hands change ends only with the blade well up for a moment |

**The same day, second run in the headset.** The gloves and strokes felt good. Of what it found, this is fixed so far:

| Found | Cause | Fix |
| --- | --- | --- |
| The bailer stays still while waves move the canoe | Only the hull and what is built into it tilted | [Everything stowed aboard](paddling.md#the-paddle-and-the-canoe) tilts with the hull: bailers, clipped-on paddles and lashed bags |
| Past the finish the water stops, and the canoe floats on through empty space and the scenery | On every river the water and banks were cut off square 23 to 40 m past the finish, while the current and the canoe went on for ever. The start had the same hole upstream | [A still pool with a shore round it](rivers.md#where-a-river-ends) at both ends |
| The canoe gets flipped round just before the fifth gate, on two runs | An eddy on the left ended 11 m above the gate, on the same side. Lining up for the gate put the bow in its still water while the current swung the stern round: 17 to 37 % of simulated crews who lined up early were spun | The eddy is 8 m further up, a little shorter and narrower, which leaves 21 m of clear water before the gate ([rivers.md](rivers.md#adding-a-river)) |

These fixes are waiting for another look in the headset.

## Waiting on a headset check

Apart from one first quick try, nothing below has been tried by a person in a headset. In order, since the first two decide whether the game works:

1. [Paddling alone on the lake](paddling.md#headset-check): straight, turn and stop within five minutes. A first quick try found she would not run straight alone; steering by looking (step 5 there), hands that stay put on the paddle (step 3), the blade's angle (steps 7 and 8), shoving off (9 and 10), the paddle against the canoe (11) and the bailer (12) are new since.
2. [Two players](networking.md#headset-check-two-players): your own stroke feels immediate.
3. [Comfort](comfort.md#headset-check): ten minutes on Willow Run.
4. [The rivers](rivers.md#headset-check) and the Practice buttons.
5. [Graphics](graphics.md#headset-check): 90 Hz and no flicker on a Quest 3.
6. [Sound](sound.md#headset-check).
7. [Menus](start-and-menu.md#headset-check).
8. [Hands](hands.md#headset-check).

## Setting up

The game needs GitHub Pages and a Cloudflare lobby turned on once by the repository's owner before a headset can open it by address and two players can meet online ([README.md](../README.md#putting-it-online)).
