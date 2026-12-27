import { World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { preferHighPerformanceGpu } from './gpu-preference.js';
import { patchSyncedAccessors } from './perf/synced-accessors.js';
import { AboardSystem } from './systems/aboard-system.js';
import { CrewStatusSystem } from './systems/crew-status-system.js';
import { FrameRateSystem } from './systems/frame-rate-system.js';
import { GameMenuSystem } from './systems/game-menu-system.js';
import { GripSystem } from './systems/grip-system.js';
import { MenuPointerSystem } from './systems/menu-pointer-system.js';
import { NetSystem } from './systems/net-system.js';
import { OwnHandsSystem } from './systems/own-hands-system.js';
import { patchPanelUiScan } from './systems/panel-ui-scan.js';
import { PaddleSystem } from './systems/paddle-system.js';
import { PerfHudSystem } from './systems/perf-hud-system.js';
import { PlatformSystem } from './systems/platform-system.js';
import { RiverViewSystem } from './systems/river-view-system.js';
import { RunSystem } from './systems/run-system.js';
import { SeatSystem } from './systems/seat-system.js';
import { SignsSystem } from './systems/signs-system.js';
import { SoundSystem } from './systems/sound-system.js';
import { StartScreenSystem } from './systems/start-screen-system.js';

// On a two-GPU PC, start on the graphics card Link uses (src/gpu-preference.ts).
preferHighPerformanceGpu();

// Entities' positions and rotations read without making garbage (src/perf/synced-accessors.ts): before any entity exists.
patchSyncedAccessors();

void World.create(document.getElementById('scene-container') as HTMLDivElement, projectOptions).then((world) => {
  // The perf HUD runs first so it can time everything after it.
  world.registerSystem(PerfHudSystem, { priority: -100 });
  world.registerSystem(FrameRateSystem);
  // Before anything reads the head or hands: it sits the player in their seat.
  world.registerSystem(SeatSystem, { priority: -6 });
  // Before the systems that read its grip state.
  world.registerSystem(GripSystem, { priority: -5 });
  world.registerSystem(NetSystem);
  // After NetSystem, which updates the crew presence it shows.
  world.registerSystem(CrewStatusSystem);
  // The other jobs come first: a hand that takes the bailer or the swimmer isn't given the paddle.
  world.registerSystem(AboardSystem);
  // Both paddles, from hands, packets or the computer paddler...
  world.registerSystem(PaddleSystem);
  // ...then the canoe moves on what they push.
  world.registerSystem(RunSystem);
  // After the canoe has moved, so the river is drawn where she is now.
  world.registerSystem(SoundSystem);
  world.registerSystem(RiverViewSystem);
  // After the paddles have moved, so the hands drawn on them (grip locking) sit on them this frame.
  world.registerSystem(OwnHandsSystem);
  // After NetSystem, which may have joined a crew from the page's link.
  world.registerSystem(StartScreenSystem);
  world.registerSystem(GameMenuSystem);
  world.registerSystem(SignsSystem);
  // The controller pointer's beam and reticle on the panels (docs/menu-pointer.md): after the panels have opened, closed or moved this frame.
  // It also turns the controller rays off while no panel shows, so IWSDK stops testing them against every panel element.
  world.registerSystem(MenuPointerSystem);
  world.registerSystem(PlatformSystem);
  // IWSDK's panel UI system walks the whole scene every frame to find its documents; this keeps a list (src/systems/panel-ui-scan.ts).
  patchPanelUiScan(world);
  // Handles for the automated XR tests.
  (window as unknown as { __debug: unknown }).__debug = { world };
});
