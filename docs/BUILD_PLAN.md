# Bobby's School — Build Plan

Status: **all six milestones built in one pass at the owner's request**, plus the additions in DESIGN.md section 8. From here the game is updated from play-testing feedback. See [DESIGN.md](DESIGN.md).

Every milestone ends playable at
https://ianbarkk-spec.github.io/bobbys-school/ with a note on how to try it on
a phone and what to check. Rules are written test-first in `src/sim/`.

## Milestone 0 — Project setup
- Vite + TypeScript + Three.js project, Vitest, strict type checking.
- GitHub Actions: type check, test, build on every push; deploy `main` to
  GitHub Pages.
- README (live link, run locally), `LICENSES.md`.
- **Done when:** the live link shows a loading screen and CI is green.

## Milestone 1 — Movement, touch controls, map, lighting
- Map data for the whole school and basement; level builder that turns it into
  merged geometry, colliders and textures drawn in code.
- First-person controller with Rapier: walk, sprint with stamina, crouch,
  stairs.
- Touch joystick, look drag, buttons; keyboard and mouse on desktop.
- Flashlight cone, fog, dark school, quality tiers with automatic pick.
- Landscape layout, safe areas, no scroll or zoom, loading progress.
- **Check on phone:** walk the whole school, controls feel right, frame rate
  is smooth, nothing is cut off by the notch.

## Milestone 2 — Hiding, doors, safe zones
- Animated doors that block movement and sight.
- All hiding spot types with peek views.
- Safe zones: markings, 20 second stay, 30 second lockout.
- Abandoned dressing: broken furniture, debris, graffiti, boarded windows,
  hanging tiles.
- Tests: safe-zone timer and lockout, hiding state.
- **Check on phone:** open doors, hide in each kind of spot, peek views look
  right, safe zone puts you out after 20 seconds.

## Milestone 3 — Bobby, AI, weapons, lives
- Bobby model and animations; ducking through doors.
- Navigation mesh from map data, pathfinding.
- AI states: frozen, patrol, investigate, chase, search, give up.
- Sight (cone, range, light) and hearing (noise events).
- Bat and dodgeball; lives, respawn, protection; 15 second head start with
  countdown; far spawn.
- The hiding-spot rule: only spots he saw used can be opened.
- Tests: lives, respawn, head start, hiding-spot rule, safe-zone exclusion,
  weapon range and cooldown, far spawn.
- **Check on phone:** Bobby feels threatening but fair; hide unseen and watch
  him pass; hide in front of him and get pulled out.

## Milestone 4 — Fuses, exit, win and lose
- 3 fuses at random places each game; HUD counter.
- Power returns in stages with flicker; exit door unlocks.
- Win and lose screens, play again.
- Tests: fuse placement, win condition, lose condition.
- **Check on phone:** a full solo game can be won and lost.

## Milestone 5 — Multiplayer: co-op and versus
- Host and join with a room code (PeerJS).
- Host-owned state, snapshots, interpolation, reliable events.
- Co-op: second player visible with flashlight, shared fuses, down and revive,
  team escape rule.
- Versus: first-person Bobby with the same limits.
- Disconnect message, auto-retry, rejoin with full state.
- Tests: co-op rules, versus hiding-spot rule, message encoding, state resync.
- **Check on two devices:** host and join on the same Wi-Fi, play co-op and
  versus, turn one device's Wi-Fi off and on to see the rejoin.

## Milestone 6 — Audio, polish, menus, tutorial, performance
- Synthesized 3D audio: drones, footsteps, heartbeat, creaks, buzz, sting.
- Vignette, grain, hit shake, flicker.
- Main menu, mode select, pause, settings, how to play, tutorial hints.
- Home Screen install: manifest, icon, offline cache.
- Performance pass against the frame-rate and download budgets.
- Final README.
- **Check on phone:** add to Home Screen, play with sound on, try each quality
  setting, read the how-to-play screen.

## Working rules
- Small commits with clear messages, straight to `main` so the link stays
  current.
- CI must be green before a milestone is reported done.
- After each milestone: what was built, how to try it, what to check, and
  anything that is not working yet.
