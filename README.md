# Bobby's School

A 3D first-person horror hide-and-seek game that runs in the browser on iPhone, iPad and computers.

**Play it: https://ianbarkk-spec.github.io/bobbys-school/**

You are locked inside Hollow Oak Elementary at night. Bobby, a very large orange mascot that should not be
walking around on its own, is hunting you. Hide, sneak, find three fuses to power the exit, and get out
before you lose your three lives.

## How to play

| | Touch | Keyboard and mouse |
|---|---|---|
| Move | Left side of the screen | W A S D |
| Look | Drag the right side | Click the game, then move the mouse |
| Use (doors, hide, leave) | USE | E |
| Run (loud, limited) | RUN | Shift |
| Duck (slow, silent) | DUCK | C |
| Flashlight | LIGHT | F |
| Items | Tap the item, top left | 1 2 3 4 |
| Pause | II, top right | Esc |
| As Bobby | BAT, THROW, USE | Click, Q or right-click, E |

- **Goal:** find 3 glowing fuses (placed at random each game), then walk out through the lobby exit.
- **Bobby is frozen for the first 15 seconds.** After that he patrols, listens, investigates noises, chases
  what he sees, searches where he lost you, and eventually gives up. He gets faster with each fuse you find.
- **He hears you.** Running is heard from far away, walking from close by, ducking not at all. Doors and
  items make noise too. The NOISE bars on screen show how loud you are.
- **Hiding:** lockers, closets, cabinets, under desks, bathroom stalls, bins, vending machines, stage
  curtains, the piano, vents, holes in walls, rubble, the cold furnace, and up a ladder into the ceiling.
  If Bobby saw you go in, he drags you out and you lose a life. If he did not, he cannot open it.
  You can hold your breath for 30 seconds.
- **Smashing:** when he is sure someone is near, Bobby may smash a hiding spot. He roars and winds up for
  about two seconds first, so get out and run. Being smashed out does not cost a life. Vents, holes, rubble,
  the furnace and the ceiling cannot be smashed. In a chase he breaks through doors instead of opening them.
- **Safe rooms** glow green (nurse, staff room, janitor). Bobby cannot enter or attack into them. You can stay
  20 seconds, then you are put outside and locked out for 30.
- **Items:** SODA (run without tiring for 8 seconds), CLOCK (an alarm clock that rings and draws Bobby to it),
  FLASH (blinds Bobby for a few seconds if he is close and looking at you), AID (restores one life).
- **Notes:** six notes around the school tell the story. Find all six for the true ending.
- **Lives:** 3 each. Losing one puts you in the nearest safe room with a few seconds of protection.

### Game modes

- **Solo:** you against Bobby.
- **Co-op (2 or 3 devices):** escape together. Fuses are shared. A player who loses all lives is down and
  watches a teammate; a teammate can revive them once by entering a safe room. Everyone still standing must
  reach the exit. The team loses when everyone is down at once.
- **Versus (2 or 3 devices):** one player is Bobby in first person, with the same rules (15 second freeze,
  cannot enter safe rooms, can only open a hiding spot he saw used). The others hide as a team.
  Bobby has a map and collects glowing patches from the floor. Three patches buy a power: WARP (appear near a
  hider, out of sight, briefly dazed) or HAUNT (a jump scare for every hider, and they show on his map for 20
  seconds).

### Playing on several devices

1. Everyone opens the link. One person chooses Co-op or Versus, then **Host a game**, and reads out the
   5-digit code.
2. The others choose the same mode, then **Join a game**, and type the code.
3. The host presses **Start game**.

No accounts. The devices connect directly to each other (WebRTC, through the free public PeerJS service for
the first handshake). **It works best when all devices are on the same Wi-Fi.** Some mobile networks and
restricted Wi-Fi block direct connections; if joining fails, try the same Wi-Fi.

If someone's connection drops, the game pauses and they can rejoin with the same code. The host can also
carry on without them. If the host leaves, the game ends, because the host's device runs the game.
Keep the host's device awake and on the game.

### iPhone and iPad

- Play in landscape.
- For true full screen on iPhone: Share, then **Add to Home Screen**, and open it from there.
- Sound starts after your first tap.
- Graphics quality is chosen automatically and lowers itself if the frame rate drops. You can set it in
  Settings.

## Run it locally

```
npm install
npm run dev        # open the address it prints
npm test           # rule tests
npm run build      # production build in dist/
```

Add `?local` to the address to test multiplayer between tabs of one browser without the network.

## How it is built

- TypeScript, Vite, Three.js. Rapier for player collision. PeerJS for WebRTC.
- `src/sim/` holds the rules and Bobby's AI with no graphics code, so the same code runs in solo play, on
  the multiplayer host, and in the tests. Bobby finds his way with a navigation mesh generated from the map.
- Every model, texture and sound is generated in code. Nothing is downloaded except the program itself.
- Tests run in GitHub Actions on every push; pushes to `main` deploy to GitHub Pages.

See [docs/DESIGN.md](docs/DESIGN.md), [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) and [LICENSES.md](LICENSES.md).
