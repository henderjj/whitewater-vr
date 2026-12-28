# Two players, one canoe

The crew's starter hosts. Both pages run the same simulation of the same canoe; the host's is the true one. How the players find each other, voice and reconnecting are older work described in [spikes/s4-networking.md](spikes/s4-networking.md), [s5-voice.md](spikes/s5-voice.md) and [s10-session-lifecycle.md](spikes/s10-session-lifecycle.md).

## Why your own stroke never lags

Your paddle pushes your own copy of the canoe at once. Your crewmate's paddle arrives about half a round trip late and pushes it then. On the guest's page the two copies drift apart slightly, so:

1. The guest remembers where its canoe was in each of the last 150 frames.
2. The host's word arrives stamped with when it was true. The guest compares it with where its own canoe was at that same moment.
3. The difference is eased in over about 0.2 seconds (`src/sim/reconcile.ts`). It only jumps if the two are over 4 m apart, which means a different run.

Measured between two test pages: the canoes are 2.5 cm apart at 2 m/s on a clean link.

## What is sent

| What | Channel | From | Size and rate |
| --- | --- | --- | --- |
| Head, hands, fingers, what each hand holds | unreliable | both | 54 bytes, 45 a second |
| Paddle (type 6): grip, direction, blade speed, lean, hauling, which way the blade is turned and whether that counts, where the lower hand holds | unreliable | both | 35 bytes, 45 a second |
| Canoe (type 5): place, speed, spin, roll, water, clock, wave time, pin, haul, tipping | unreliable | host | 40 bytes, 45 a second |
| `run`: river, water, canoe, seats, gates, bags, capsizes, phase, result | reliable | host | when it changes |
| `ask`: restart, change river, bail, take a bag, Practice buttons | reliable | guest | on a press |
| `wish`: which seat, comfort on or off | reliable | both | on a change |

Every message carries the run's number, so a late one about the last run is dropped.

## Who decides

- **Host:** the clock, gates, bags, capsizes, pins, falls and results. A guest asks.
- **Both must agree:** swapping seats, because it moves the other player.
- **Either is enough:** comfort mode, because nobody should be made ill to suit the other.
- **Each alone:** vignette, sound, tips, grip style, blade angle, frame rate.

If a player steps away, goes quiet or drops out, the river stops for both and a sign says why. If the host leaves, the guest becomes the host and carries on in the seat they are in.

## Checks

`test/boat-net.test.ts` checks the packets, and that a guest who starts 60 cm off closes to 3 cm through 75 ms of delay without a visible jump. `npm run test:net` plays two pages together on a clean link, after a rejoin, and at 150 ms round trip with jitter and 1 % loss.

## Headset check (two players)

1. One starts a crew and the other joins. You should be in different seats of one canoe.
2. Paddle together, then add `?netlag=60&netjitter=20` to one page's address and do it again. Your own stroke should still feel immediate.
3. Without looking, can the bow tell when and on which side the stern's strokes land?
4. **Practice**, **Fall in**: can the other reach you and pull you in?
