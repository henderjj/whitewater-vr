# Comfort

A river turns you when you didn't choose it, which makes motion sickness the biggest risk to this game. Code: `src/systems/seat-system.ts`, the caps in `src/sim/canoe-sim.ts`.

- **A level horizon.** The view never rolls or pitches with the canoe. The hull leans up to 5 degrees around you instead.
- **The hull is always there** as a steady frame around you.
- **Turning is capped** at 45 degrees a second, and 25 with **Gentle river**. A knock that would spin her faster is eased down over a few frames.
- **Gentle river** also slows all the water to 70 %, and medal times allow for it. In a crew one player asking turns it on for both.
- **When turning fast** a ring closes in from the edges of view, from 13 degrees a second to full at 34. It can be a dark ring, spray, or nothing. The spray is an experiment: soft white mist fixed to the head, so it adds no movement of its own.
- **Sitting.** The player sits. Wherever they are in the room and however tall, **Recentre** in the menu puts their eyes 1.0 m above the canoe floor facing the bow, and so does the headset's own recentre button. There is no thumbstick movement; a thumbstick only tells the computer paddler which way to paddle.
- **Being moved happens in the dark.** Capsizes, seat swaps, falling in, and a change of river all fade out and in.

Not yet known: whether the ring sizes, the caps and the spray are right. They are starting numbers from the design doc.

## Headset check

1. Run **Willow Run** for ten minutes. Stop if you feel unwell, and say where on the river it started.
2. Run the same rapid on **Thunder Gorge** three times, with **When turning fast** on **Dark ring**, **Spray** and **Nothing**. Say which you would keep.
3. Sit in a different place, facing another way, and press **Recentre**. You should be in the seat, facing the bow.
