# Progress and plans

The running record of where the game is and what comes next, so anyone (or any Claude session) can pick up the work. Update it with every feature: what shipped, what the headset check found, and what is next.

## Where things stand

- Started from the co-op VR game template: the blocks-and-hoop demo ([play-area.md](play-area.md)), the start screen and game menu, hands, throwing and catching, the practice crewmate, the lobby, the browser tests and CI.
- The template carries the lessons of Track & Barrel VR (December 2026): systems timed by `frameDelta()`, one-press panel buttons and a visible menu pointer ([menu-pointer.md](menu-pointer.md)), two IWSDK per-frame patches, browser tests that hold on slow runners, lint, formatting and a performance budget on CI ([testing.md](testing.md)), and the rules in the feature skill.

## Next

- Write the game's plan (what the players do together, the jobs that need two people, what one player can do alone), then replace the demo one feature at a time with the repository's skill (`.claude/skills/build-coop-vr-feature/SKILL.md`).

## Waiting on a headset check

- The menu pointer and one-press buttons ([menu-pointer.md](menu-pointer.md#headset-check)): checked in Track & Barrel VR, not yet in the template's own scene.
