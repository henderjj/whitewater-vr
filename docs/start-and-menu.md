# Start screen and game menu

How players get into a game and change settings without leaving VR. The rules here came from headset playtests of earlier games with the same menus: choosing how to play happens in VR, nothing stands in front of the player once a game has started, and settings live in a menu on a button press.

## Getting into a game

The browser page keeps only what has to happen in the browser: **Enter VR** with a line under it saying how a start is going (the PC VR hints from [spikes/s8-pcvr.md](spikes/s8-pcvr.md)), **Allow microphone** (a permission prompt inside VR is easy to miss), a line saying how the crew is doing, a **Game menu** button and the **Start-up settings** that reload the page. Keep the page's own Enter VR button: Quest Browser's own offer goes away once a crew connects.

When VR starts, the start screen (`public/ui/start.uikitml`, `src/systems/start-screen-system.ts`) stands a metre in front of the player, a little below eye level, and is picked with either controller's ray and trigger (the beam, the reticle and how a press counts are in [menu-pointer.md](menu-pointer.md)). It is drawn over the world, so nothing in the scene cuts through it, and if the player turns well away from it, it moves back in front of them. On a browser without a headset it shows on the page and takes the mouse, so a desktop crewmate or the practice crewmate's PC page uses the same screen.

- **Pick a river**: one of four, with its grade and a line about it.
- **Play solo** closes it and the game is on, with the computer paddler in the other seat.
- **Two pages: practice crewmate** starts a crew and shows its code with a link (`?room=CODE&bot=1`) to open on a PC, which then plays the second player.
- **Start a crew** makes a four-letter code to give a friend.
- **Join a crew** shows a keypad of the 23 letters codes use; on a PC the keyboard types too. On a page without a headset, **Join as practice crewmate** reloads the page as the bot in that crew.

In a crew the crew page says what is happening (joining, waiting, connecting, full, or the lobby's error). Once the crewmate is aboard it says so for a moment and closes by itself; **Play while waiting** closes it without waiting, and **Leave crew** goes back. A page opened from a link with a crew code goes straight to the crew page, and the practice crewmate's page never shows the screen.

## The game menu

**Y** on the left controller opens and closes the game menu (`public/ui/menu.uikitml`, `src/systems/game-menu-system.ts`) in front of the player. The menu button (≡) does too where the browser passes it on, but SteamVR and others often keep that button, so Y is the one to rely on. **B** on the right controller also closes it. On a PC page, **M** or the **Game menu** button opens it and **Escape** closes it. Playing solo, the river waits while it is open; with a crewmate it carries on.

How it should look and work (each rule fixed something a headset playtest found hard):

- **See every choice, pick it in one press.** A controller ray is less precise than a mouse. Every setting with up to four choices shows them all as a row of buttons with the one in effect filled in. No drop-down lists: they need two accurate presses and open over the rows below.
- **Show things as what they are.** Jacket colours are round swatches with a ring round the one you wear. No hover styles: under an XR ray a hover outline stays on everything the ray touched.
- **Changes apply at once and are kept** in the browser. Settings that need a reload stay on the page's Start-up settings.
- **Far enough to take in at a glance:** 1.3 m in front, 0.2 m below eye level. One panel in two columns, no pages.

| Group | Row | Choices |
| --- | --- | --- |
| River | River | Mirror, Willow, Granite, Thunder |
| River | Water | Low, Medium, High |
| River | Canoe | Prospector (steady), Arrow (fast) |
| River | This run | Start again |
| Crew (only in a crew) | My microphone, Crewmate's voice | On, Muted |
| You | Jacket | Eight swatches |
| You | Seat | Bow, Stern (in a crew, once both want it) |
| You | Holding the paddle | Squeeze, Press once |
| You | Blade angle | Counts, Doesn't count ([paddling.md](paddling.md#the-blades-angle)) |
| You | Computer aims | Where I look, By thumbstick (playing solo) |
| You | Seat position | Recentre |
| Comfort | Gentle river | Off, On (on for both if either asks) |
| Comfort | When turning fast | Dark ring, Spray, Nothing |
| Sound and view | River sound | Full, Half, Off |
| Sound and view | Tips | On, Off |
| Sound and view | Perf HUD (X) | On, Off |
| Sound and view | Frame rate (Hz), Foveation | 72 to 120; Off, Half, Full |
| Practice | Go to | Next eddy, By the bank, On a rock |
| Practice | Try | Fall in, Take on water, Capsize |

A run that used a Practice button sets no best time.

Below them, **Back to start screen** leaves any crew and shows the start screen, and **Exit VR** ends the session.

Add a Practice button for each feature that jumps straight to the situation its headset check needs. In a crew, a guest's Practice button asks the host, who sets it up for both.

In code, the river, crew and live-setting rows are `CHOICE_ROWS` in the menu system; the live settings come from `LIVE_ITEMS` in `src/live-settings.ts`, applied by the system that owns each from `onSettingChange`. A new live setting is one `LIVE_ITEMS` entry (up to four choices) plus a `row-<key>` row in the panel. Start-up settings are `MENU_ITEMS` in `src/settings-menu.ts`.

## Checks

Unit tests cover the words on the crew page and the menu, typing a code, and saving the settings. The emulated-headset test (`npm run test:xr`) checks the start screen stands in front of the player when VR starts, a ray click on **Play solo** closes it, Y opens the menu in front of the player, the ray turns the HUD on and off, changes the water level and picks a jacket, Y and B close it, and **Start again** starts a new run. The two-player test (`npm run test:net`) checks a crew link's start screen closes once the crewmate is aboard, joining a crew from the keypad, muting yourself and the crewmate, the jacket colour reaching the crewmate, the frame rate saving at once, and the start-up settings keeping the menu's choices when they reload the page.

## Headset check

1. Open the game in Quest Browser and press **Enter VR** on the page. The start screen should stand in front of you.
2. Point at **Play solo** and pull the trigger: nothing should be left in front of you.
3. Press **Y**. Try a jacket colour (your cuffs change), another water level, **Recentre**, and the frame rate (X shows the wrist HUD with the new Hz). Say whether anything is hard to hit with the ray or hard to read. Press Y again to close it.
4. With a second player or the practice crewmate, try **My microphone: Muted** and **Crewmate's voice: Muted**.

## Tips and signs

- **Tips** appear in front of the player only when there is something to do now: a swimmer, a pin, water aboard, taking the paddle, a blade slipping through edge-on, and one stroke lesson at a time on the lake, ticked off by doing it. A tip waits 0.7 s, so trouble that passes by itself says nothing. The words are in `src/sim/tips.ts`.
- **The slate** in front of each seat shows the time, penalties, gates and bags.
- **The result board** at the take-out shows the time, medal, gates, bags, capsizes and best.
