# Progress

The running record of where the game is, so anyone can pick up the work. Update it with every feature. What comes next is in [roadmap.md](roadmap.md), and why things are as they are in [decisions.md](decisions.md).

## Built

First version, December 2026:

| Part | What there is | Note |
| --- | --- | --- |
| Paddling | One rigid paddle in two hands; forward, back, draw, pry, rudder, hold and fend; vibration; keyboard on a flat page | [paddling.md](paddling.md) |
| The canoe | Shared balance, water aboard, two canoes, knocks, pins, capsizes | [paddling.md](paddling.md), [rivers.md](rivers.md) |
| Rivers | A practice lake and three rivers up to Class V, three water levels, rocks, eddies, waves, holes, fallen trees, tongues | [rivers.md](rivers.md) |
| A run | Gates, bags, eddy checkpoints, penalties, medals, best run and ghost | [rivers.md](rivers.md) |
| Rescues | Bailing by hand, hauling a swimmer in, working off a rock | [rivers.md](rivers.md) |
| Two players | One shared canoe with prediction, seat swaps, voice, reconnecting | [networking.md](networking.md) |
| One player | A computer paddler in the other seat, who keeps her straight and steers to where you look or push a thumbstick | [paddling.md](paddling.md) |
| Comfort | Level horizon, spin caps, Gentle river, dark or spray ring, recentre | [comfort.md](comfort.md) |
| Paddlers and hands | Life-size paddlers with a sculpted face, whitewater helmet, wet suit and life jacket; neoprene gloves | [graphics.md](graphics.md#canoe-and-paddlers), [hands.md](hands.md) |
| Look and sound | Low-poly rivers, foam that follows the current, procedural sound | [graphics.md](graphics.md), [sound.md](sound.md) |
| Menus and tips | River picker, game menu, Practice buttons, tips, slate and result board | [start-and-menu.md](start-and-menu.md) |

Tested by unit tests, one emulated headset, two pages over a simulated bad network, and a drawing budget ([testing.md](testing.md)).

## Waiting on a headset check

Apart from one first quick try, nothing below has been tried by a person in a headset. In order, since the first two decide whether the game works:

1. [Paddling alone on the lake](paddling.md#headset-check): straight, turn and stop within five minutes. A first quick try found she would not run straight alone; steering by looking (step 5 there) is new since.
2. [Two players](networking.md#headset-check-two-players): your own stroke feels immediate.
3. [Comfort](comfort.md#headset-check): ten minutes on Willow Run.
4. [The rivers](rivers.md#headset-check) and the Practice buttons.
5. [Graphics](graphics.md#headset-check): 90 Hz and no flicker on a Quest 3.
6. [Sound](sound.md#headset-check).
7. [Menus](start-and-menu.md#headset-check).
8. [Hands](hands.md#headset-check).

## Setting up

The game needs GitHub Pages and a Cloudflare lobby turned on once by the repository's owner before a headset can open it by address and two players can meet online ([README.md](../README.md#putting-it-online)).
