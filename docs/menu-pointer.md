# The controller pointer and pressing panel buttons

Ported from Track & Barrel VR (December 2026), where players found the menus hard to point at and some buttons needed two trigger pulls. Both causes are in IWSDK 1.2.0 and the pointer library under it, so any game built on this template had them.

## What was wrong

- **The panel was drawn over the ray.** The panels are drawn after the world with the depth test off (`PanelUi`, render order `PANEL_RENDER_ORDER`, 20), so the game's props never cut through them. IWSDK's ray is an ordinary see-through mesh at render order 0, drawn before them, so wherever it crossed a panel the panel painted over it.
- **IWSDK's ray is a short stub.** IWSDK 1.2.0 draws its ray at most about 25 cm long, fading out by 30 cm, however far away the hit is. A menu 1 to 1.5 m away is never reached.
- **The cursor was hidden and pale.** IWSDK's cursor is a white, depth-tested dot: anything between the player and the panel hides it, and on a light panel it barely shows.
- **A press could be lost.** The pointer library's `click` (@pmndrs/pointer-events) counts only when the trigger goes down and up on the very same object (a button's background, or one of its words, which are separate children) within 0.8 s. Squeezing a trigger tips the controller: at 1.4 m a degree moves the dot about 2.5 cm, enough to slide off a word onto the card behind it, and the press was lost.
- **The rays cost the most of any system.** IWSDK aims each hand's ray at every element of every panel each frame, hidden or not, since the pointer library doesn't look at `visible`. In Track & Barrel VR that was about 1,670 elements, and IWSDK's InputSystem was the busiest system on a Quest 3 at 1.2 ms a frame; with the fix below it fell to 0.36 ms.

## What the template does now

- **Pressing** (`src/sim/button-press.ts`, used by `PanelUi.on`): a press counts when the trigger goes down on a button and comes up anywhere on the same button, however long it was held. Moving off the button before letting go cancels it, as on a PC. Every panel button must go through `PanelUi.on`, never a raw `click` listener. A "press didn't register" report: check whether the press could start on one child and end on another.
- **The pointer** (`MenuPointerSystem`, `src/systems/menu-pointer-system.ts`, numbers in `src/sim/menu-pointer.ts`): IWSDK still does the pointing; only the drawing changed. While a panel shows in VR, each hand draws a beam from its ray to the hit point (render order 21, no depth test) and a reticle there (a white dot in a dark ring, render order 22, about 1.1° across). The beam turns blue over a button and deeper blue while the trigger is held; the controller gives a light tick moving onto a new button and a firmer one on pressing it. Missing the panel, a 60 cm beam fades out to show where it points. IWSDK's own ray and dot are hidden (their layers turned off).
- **Rays off while nothing shows**: the system turns each hand's ray off (`toggleSubPointer('ray', false)`) while no panel is showing, and `PanelUi.setVisible(false)` sets the panel's `intersectChildren` to false so a hidden panel's elements are left out. Opening a menu turns the ray back on a frame later. If your game adds something else the ray must hit (a `RayInteractable` in the world), drop the first part or turn the ray on while it is in reach.

Nothing goes over the network: each player sees their own pointer. The cost is three draw calls a hand while a panel is open, none while it is closed.

## Tests

- `test/button-press.test.ts`: a press counts once, on release over the button; moving off cancels it; only the main button presses.
- `test/menu-pointer.test.ts`: when the pointer draws a hit, a short search beam or nothing; the reticle's size and its limits; the hover buzz only on moving onto a new button.
- `npm run test:xr`, step 0: aimed at a menu button the beam reaches it and the reticle sits on it, drawn over the panel, IWSDK's own ray and dot hidden, the button named as hovered; aimed off the panel, a short beam and no reticle.

## Headset check

1. Enter VR and open the game menu (Y). Point either controller at it: a thin white beam runs all the way from the controller to the menu, never cut off, with a dot in a dark ring where it lands.
2. Move over the buttons: each one lights, the beam turns light blue, the dot grows a little and the controller ticks. Over the gaps the dot is smaller and there's no tick.
3. Press ten buttons squeezing the trigger naturally, slow and quick: every single pull should work. Press and hold on a button, drag the dot off it and let go: nothing happens.
4. Point away from the menu: a short beam fading out, no dot. Close the menu: nothing is drawn from the controllers.
