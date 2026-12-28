# Decisions

Why the game is the way it is. The design was agreed in a separate document before building; what it decided is in the first table. Add a line here whenever a choice would puzzle someone later.

## From the design doc (agreed 27 December 2026)

| Decision | Why |
| --- | --- |
| Forgiving paddling: read what the stroke is for, cap its push | Full simulation is hard to teach, uncomfortable and tiring. The blade's angle has counted since 28 December 2026, see below |
| Seated or kneeling, never standing; eyes always 1.0 m above the floor | One paddle length then suits everyone |
| Capsize costs 15 seconds and goes back to the last eddy | It hurts without ending the run |
| Rivers are built by hand from reusable pieces | Each piece brings its own current and foam |
| Solo play with a computer paddler who never steers | Steering stays the players' job. Changed after the first headset test, see below |
| The canoe stays still and the river moves | Both players and everything aboard stay steady |

## While building

| Decision | Why |
| --- | --- |
| Built on past steps 1 and 2 without waiting for a headset check | The owner asked for as much as possible; the checks are listed in [progress.md](progress.md) |
| MIT license, with other people's licenses listed in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and written into every build | The repository is meant to be public, and the set-up files from IWSDK and the packages in the game ask for their notices to be kept |
| The template is only the co-op base: its blocks, hoop, throwing, deck walking, height setting and physics engine are gone | They are not part of this game, and the physics engine was a large download nothing used. Loose cargo would bring it back |
| A bag can be hooked with the blade as well as grabbed | Floating bags are often out of arm's reach, and letting go of the paddle in current costs a lot |
| A swimmer climbs back after 12 seconds if nobody helps | A run must never get stuck |
| Pins last until both work her free, with no timeout | It is the main stop-and-work-together moment, and the computer paddler does its half |
| Comfort mode if either player wants it, a seat swap only if both do | See [networking.md](networking.md#who-decides) |
| Solo, the river stops while the menu is open; with a crewmate it doesn't | Nobody else is waiting on you when alone |
| Forward strokes turn less and corrective strokes more than for real | A new pair otherwise zigzags |
| The top hand turns the blade | A paddle that ignores the wrist looks wrong at once |
| Which way the blade faces counts, by default, and a menu setting turns that off (28 December 2026) | At first it didn't count, so as not to punish people for how they hold a controller. The owner asked for the realism, on by default. Anything within 33 degrees of square still gets the full push, and a tip explains a blade that slips |
| The blade's angle changes how hard it pushes, not which way | A slightly turned hand would otherwise steer the canoe, and in a headset that is hard to notice |
| The waves' rhythm is sent by the host | Both canoes then rock together |
| Tracked hands can hold the paddle, though controllers are what it is made for | It costs nothing, and lets a player without controllers look around |
| Perf HUD off by default | It is for testing |
| Best times are per river, water level and canoe, kept on each player's own device | No server, no accounts |
| Every river must be finished by two scripted paddlers at every level in both canoes before it ships | It catches a blocked river without a playtest |
| Paddlers and gloves have real proportions and smooth shading, though the world is flat-shaded | The first headset test found the blocky avatar and hands the least convincing thing in the game. Facets that suit a rock spoil a face |
| Every paddler has the same face; only helmet, jacket and glove straps change colour | One model to make right first. Choosing a face is on the road map |
| Finger joints are balls that turn inside each other, not blended skin | Blended weights pinch a knuckle bent 100 degrees, and a closed fist is what players see most |
| The computer paddler evens out the player's strokes and steers to where they look, or push a thumbstick (28 December 2026) | In the first headset test she would not run straight alone: it copied the player's strokes without looking at the result. The player still chooses the way. A look counts only after resting 0.7 s, since people look at scenery and rocks too, and a thumbstick overrules it |
| Scripted paddlers' hands are limited to what their arms can reach, and the blade's path bends to suit | The blade's path came first and the arms stretched to follow, up to 1.7 times their length. A person watching sees the arms before the stroke |
| Hands stay where they took hold of the paddle, and the difference to the real hands is split between the two gloves (28 December 2026) | The owner asked for it: a hand sliding along the shaft looks wrong and makes the paddle harder to use. Splitting it halves the most either glove is off |
| Very different hand distances still drag the lower hand along (15 cm of play) | The first hold is often taken with the hands in the lap. Fixed for good there, the gloves would be off for the whole river |
| A hand never lets go of the paddle by itself while squeezing | The next squeeze, or the same one, would take hold in a new place, which is how the paddle came to flip |
| Holding the blade up in the air still turns the paddle round | It is how people change sides without letting go, and it puts right any hold that came out the wrong way round. It now takes 37 degrees for a quarter of a second, where a wobble was enough |
| The canoe's sides stop the paddle, but only up to a point, and never the hands (28 December 2026) | The owner asked for collisions that don't hurt play. A controller can't be stopped, so a truly solid hull would leave the paddle stuck behind when a stroke cuts across it. Tipping it a little keeps it out of the hull in every normal stroke, and past that the hands win |
| Seats, thwarts and the other paddler don't stop the paddle | They are where the paddle passes when changing sides, and catching on them would cost strokes |
| A shove off a bank counts only the push, not how deep the blade is | Strokes in the shallows beside a bank would otherwise throw the canoe about |
| A shove is capped at about twice a stroke | Enough to get off a bank in one or two pushes, not enough to beat paddling as a way down the river |
| Past the take-out she glides to rest in a still pool, and the crew can still paddle (28 December 2026) | Stopping her dead at the line, or fading out, would take the canoe away from players mid-stroke. Still water ends a run the way a real one ends, and the result board can be read in peace |
