# Bobby's School — Design

Status: **approved and built.** Section 8 lists what changed after approval.

## 1. What it is and why

A 3D first-person horror hide-and-seek game that runs in the browser on iPhone
and iPad, opened by a link. You are trapped in an abandoned school at night. A
big orange monster, Bobby, hunts you. Hide, sneak, collect 3 fuses, and get out
before you lose 3 lives.

Three modes: Solo, Co-op (2 devices vs CPU Bobby), Versus (one player is Bobby).

**Goals**

- Feels tense and fair: Bobby is frightening, but every loss is explainable.
- Plays well with touch on iPhone/iPad Safari at 30–60 fps.
- Two friends can play together with a room code. No accounts, no paid server.
- Small download, all assets original.

**Non-goals**

- No upper floor (ground floor + basement only).
- No more than 2 players. No matchmaking with strangers, no chat.
- No native app, no Android-specific tuning (it should work, but is not tested).
- No anti-cheat. Multiplayer is for friends.

**Anti-goals** (would make it a failure even if it "works")

- Blood or gore.
- Unfair deaths: Bobby opening a hiding spot he did not see used, spawning next
  to the player, or entering a safe zone.
- A slideshow frame rate on a phone.
- Looking like or borrowing from any existing game. Bobby, the school, the art
  and the sound are original.

## 2. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A (chosen) | Three.js + TypeScript + Vite, Rapier for collision, a generated navigation mesh, PeerJS for WebRTC, all art and sound made in code | Smallest download, full control over phone performance. More hand-written code. |
| B | Babylon.js with its built-in physics, navigation and GUI | More comes in the box, but a much larger download and less control over what runs each frame on a phone. |
| C | Three.js with hand-written 2D collision only (no physics library) | Tiniest download, but stairs, doors and furniture collisions become custom code to debug. |

A is chosen. It is what was asked for, and B gives no advantage that is worth
the larger download.

## 3. The game rules

These are the rules the automated tests check.

### Lives and respawn
- Each player has 3 lives. A melee hit, a thrown hit, or being pulled out of a
  hiding spot costs 1 life.
- On losing a life the player respawns in the nearest safe zone (by walking
  distance) with 4 seconds of protection. Bobby is stunned for 2 seconds and
  forgets where the player is.
- 0 lives: that player is out.

### Head start
- Bobby spawns at whichever of his spawn points is farthest by walking distance
  from the players (at least 60 m away).
- He is frozen for 15 seconds. Everyone sees the countdown. He cannot move,
  see, hear, or attack until it ends.

### Hiding
- Hiding spots: lockers, closets, cabinets, under desks, bathroom stalls, vents,
  holes in walls, collapsed areas.
- When a player enters a spot, the game checks at that moment whether Bobby has
  line of sight to them (inside his view cone and range, nothing in the way).
  - **Seen:** the spot is marked. Bobby may walk up and open it. The player is
    pulled out and loses a life.
  - **Not seen:** Bobby can never open it during that stay. He searches the
    area, may stand right outside, and then moves on.
- The mark clears when the player leaves the spot.
- While hidden, the camera switches to a peek view (locker slats, under-desk
  gap, crack in the wall). The flashlight turns off.
- Bobby cannot hide. One player per spot.
- **Breath limit (my call):** a player can stay hidden for 30 seconds per stay.
  A breath meter shows the time left. At zero they step out with a gasp Bobby
  can hear from 8 m, and that spot cannot be used again for 10 seconds. This
  stops endless hiding, which would otherwise be a stalemate in Versus.

### Safe zones
- 3 clearly marked rooms (green light and sign). Bobby cannot enter, cannot
  attack into them, and his thrown weapon stops at the doorway.
- A player may stay 20 seconds per visit. A meter shows the time left. At zero
  the player is put outside the door and is locked out of all safe zones for 30
  seconds.
- Respawning in a safe zone starts a fresh 20 seconds.
- Every safe zone has two doors. A player put out at zero leaves by the door
  farther from Bobby and gets 3 seconds of protection, so Bobby cannot simply
  wait at the door (my call).

### Bobby's weapons
- **Melee: a baseball bat.** Range 1.8 m, half-second wind-up you can see and
  hear, then a 1.5 second recovery.
- **Thrown: a dodgeball.** Range 12 m, 6 second cooldown, flies in an arc, is
  blocked by walls and closed doors, and can be dodged.

### Winning
- 3 fuses are placed at random each game, chosen from about 12 possible places,
  never inside a safe zone.
- Collecting all 3 powers the exit door. Reaching the exit wins.
- Bobby wins when every player is out of lives.

### Power and lighting
- Start: all lights off. Flashlight only.
- Fuse 1: hallway lights come on, flickering and buzzing.
- Fuse 2: classrooms, cafeteria, gym and library come on.
- Fuse 3: the exit door lights up.
- The basement, bathrooms and a few rooms stay dark all game.
- Light matters: Bobby sees a player from farther away in a lit area or when
  their flashlight is on.

### Movement and noise

| | Speed | Noise Bobby can hear |
|---|---|---|
| Crouch | 1.5 m/s | none |
| Walk | 3.0 m/s | 5 m |
| Sprint | 5.2 m/s, about 5 s of stamina | 14 m |
| Opening a door | | 8 m |
| Bobby patrol / chase | 2.2 / 4.6 m/s | |

A sprinting player is faster than Bobby, but only for a few seconds.

### Bobby's AI (CPU)
States: **Frozen → Patrol → Investigate → Chase → Search → Patrol**.

- **Patrol:** walks a route through the rooms, favouring places he has not
  visited recently.
- **Investigate:** walks to a noise he heard, looks around.
- **Chase:** on seeing a player. Plays the sting. Runs, throws when in range
  with a clear line, swings when close.
- **Search:** on losing sight, goes to the last place he saw the player and
  checks nearby rooms and hiding spots (he can only open marked ones). Gives up
  after about 20 seconds.
- He opens doors (slowly, with a creak) and ducks through doorways.
- He finds his way with a navigation mesh, so he walks around walls and
  furniture and through doors.

### Mode rules
- **Solo:** one player vs CPU Bobby.
- **Co-op:** fuses are shared. Each player has 3 lives. A player at 0 lives is
  *down* and watches through their teammate's eyes. The teammate can revive
  them once per game by entering any safe zone (they come back there with 1
  life). The team escapes when every player who is not down is at the powered
  exit. The team loses when both are down at the same time.
- **Versus:** the host picks who is Bobby. Human Bobby plays in first person
  with the same rules: 15 second freeze, cannot enter safe zones, can only open
  a hiding spot if the player was in his view when they went in. The game
  decides this, not the player.
  - What human Bobby sees and hears (my call): his eyes give off a dim orange
    glow that lights about 8 m in front of him, so he is never blind but sees
    less than a flashlight shows. Noises he is close enough to hear (the same
    distances the CPU uses) appear as a direction marker at the edge of his
    screen, as well as in the audio.
  - After landing a hit, human Bobby is stunned for 2 seconds with his view
    blacked out, and the player respawns protected, the same as against the
    CPU.

## 4. The school

One large ground floor with a hallway loop (so chases can circle), plus a
basement reached by two stairwells so it is never a dead end.

```
+----------+-------+-------+-------+------------+
|          | Class | Class | Class |            |
|   GYM    |  101  |  102  |  103  | CAFETERIA  |
|          +--d----+--d----+--d----+   +kitchen |
+--Stair B-+======= NORTH HALL =======+----d----+
| Boys WC  |  +--------------------+  | SAFE    |
| Girls WC | W|      LIBRARY       |E | Nurse   |
| SAFE     | H|   (centre block)   |H +---------+
| Janitor  |  +--------------------+  | Science |
+----------+======= SOUTH HALL =======+ Lab     |
| Class | Class | LOBBY  | Principal +---------+
| 104   | 105   | + EXIT | SAFE Staff| Stair A |
+-------+-------+--====--+-----------+---------+

Basement: Stair A -- storage -- BOILER ROOM -- tunnel -- Stair B
```

- Players start in the lobby, next to the locked exit.
- Bobby starts in the gym or the boiler room, whichever is farther.
- Abandoned dressing: overturned desks, broken chairs, cracked walls, graffiti,
  debris, boarded windows, hanging ceiling tiles.
- Doors swing open and closed with animation and block sight and sound when
  closed.

Exact sizes and furniture placement are left to the build.

## 5. Bobby

- About 2.6 m tall (players are 1.7 m, doorways 2.1 m), so he ducks through
  doors.
- Orange, heavy build, long arms, small glowing eyes. Low-poly, built in code
  from simple shapes with a jointed skeleton.
- Animations: frozen, walk, run, duck, look around, bat swing, throw, open
  hiding spot, stunned.

## 6. Technical design

### Stack (my calls)
- **Three.js, TypeScript, Vite.** Tests with Vitest.
- **Rapier** (`@dimforge/rapier3d-compat`) for player collision, stairs, doors
  and line-of-sight ray checks.
- **Navigation mesh** generated from the map data when the game loads, with
  `three-pathfinding` for route finding.
- **PeerJS** for WebRTC. Bundled, not loaded from a CDN.
- **All assets made in code.** Geometry from shapes, textures drawn to canvas
  at load, sound synthesized with Web Audio. Nothing to license except the
  libraries, recorded in `LICENSES.md`. Because nothing is downloaded, there
  are no texture files to compress.

### Structure
```
src/
  sim/     game rules and Bobby's AI. No graphics, no browser APIs. Tested.
  world/   map data, level builder, nav mesh, hiding spots, doors
  render/  scene, lighting, Bobby model, effects, quality tiers
  input/   touch joystick, look drag, buttons, keyboard + mouse for desktop
  net/     rooms, messages, snapshots, interpolation, reconnect
  audio/   synthesized sounds, 3D positioning
  ui/      menus, HUD, settings, tutorial, loading screen
```
The rules live in `sim/` so the same code runs in solo, on the multiplayer
host, and in the tests.

### Performance
- Target 60 fps on recent devices, never under 30.
- Real-time lights are limited: the flashlight plus a small pool (2–6) of
  ceiling lights moved to the nearest lit fixtures. Other fixtures only glow.
- Static geometry is merged and instanced. Fog hides the far distance, and
  rooms far from the camera are not drawn.
- Vignette and film grain are cheap screen overlays, not extra render passes.

| Quality | Resolution scale | Shadows | Light pool |
|---|---|---|---|
| Low | 0.75× | off | 2 |
| Medium | up to 1.5× | flashlight, 512 | 4 |
| High | up to 2× | flashlight, 1024 | 6 |

Quality is picked automatically from a short measurement at start, drops
itself if the frame rate stays under 40, and can be set by hand.

- Download budget: under 3 MB compressed in total. Loading screen shows real
  progress.

### iPhone and iPad
- Oldest devices the Low setting is tuned for (my call): iPhone 11 and iPad
  8th generation, on iOS 16.4 or later.
- Landscape. In portrait a "rotate your device" screen is shown.
- Left: joystick. Right: drag to look. Buttons: interact/hide, sprint, crouch,
  flashlight, pause. Size and look sensitivity are adjustable.
- Respects notch and home bar safe areas. No scrolling, zooming or selection.
- Installable to the Home Screen (manifest, icon, offline cache). iPhone Safari
  does not allow true full screen for web pages, so the full-screen experience
  on iPhone comes from adding the game to the Home Screen. The menu explains
  this.
- Audio starts on the first tap.

### Multiplayer
- Host creates a room and gets a 5-letter code. The guest types it.
- The host owns the game state: Bobby, lives, hits, hiding marks, doors,
  fuses, timers. Each device moves its own character and reports its position;
  the host sanity-checks speed.
- State is sent 15 times a second and smoothed with 100 ms interpolation.
  Important events (hit, hide, fuse, door) are sent reliably.
- **Disconnects:** the game pauses with a message. The guest retries the same
  code automatically for 60 seconds and can also rejoin by hand; on rejoin it
  receives the full state. If the host leaves, the guest gets a clear message
  and returns to the menu, because the game state lived on the host.
- **Known limit:** connecting uses PeerJS's free public server, and some mobile
  or restrictive networks block direct connections. Same Wi-Fi is the reliable
  case. This is documented in the README.

### Audio and feel
- 3D positional sound: Bobby's footsteps from the correct direction and
  louder when close, door creaks, light buzz.
- Ambient drones, a heartbeat that speeds up as Bobby nears, a sting when he
  spots you.
- Camera shake on a hit, light flicker, vignette, film grain.

### Menus
Main menu, mode select, host/join, pause, settings (volume, look sensitivity,
control size, graphics quality), how to play, first-game tutorial hints, win
and lose screens.

### Tests and delivery
- Vitest tests for: lives and respawn, the hiding-spot rule, safe zones, head
  start, win condition, co-op rules, weapon range and cooldown, fuse placement.
- GitHub Actions on every push: type check, tests, build. Pushes to `main`
  deploy to GitHub Pages.
- Work lands on `main` so the live link updates after every milestone.
- Live link: https://ianbarkk-spec.github.io/bobbys-school/

## 7. What I cannot verify
I test in a desktop browser with emulated touch and iPhone screen sizes. Real
frame rate, audio and network behaviour on an actual iPhone or iPad need your
checks after each milestone.

## 8. Changes after approval

Requested while building, and now part of the game:

- **Up to 3 devices.** Co-op is 2 or 3 players. Versus is one Bobby against 1 or 2 hiders, who play as a
  team with the co-op rules. Room codes are 5 digits so they can be typed on the number pad.
- **Story.** The school is Hollow Oak Elementary. Bobby is its mascot, made for hide-and-seek, which explains
  his rules: he counts to fifteen, he will not open what he did not see used, and the green emergency lamps
  keep him out. Captions set the scene during the head start, six notes tell the rest, and finding all six
  gives a different ending.
- **Items.** Soda (8 seconds of tireless running), alarm clock (a ringing decoy Bobby goes to and stamps on),
  camera flash (stuns Bobby for 3.5 seconds if he is within 8 m and facing you), bandage (one life back).
  Eleven are scattered each game; a player carries at most 2 of each.
- **Scarier Bobby.** Bigger head, glowing eyes and throat, long claws, a head twitch, a jump scare when he
  catches you, lights and torch that fail when he is near, humming on patrol, a dragging bat while he
  searches, and more speed with every fuse found.
- **More hiding places.** Bins, vending machines, stage curtains, the piano, the cold furnace, and ladders
  into the ceiling, in addition to the original eight kinds.
- **Bobby breaks things.** This amends the hiding rule. He still cannot *open* a spot he did not see used.
  But while searching he may *smash* a flimsy spot: a roar and a 2.2 second wind-up warn everyone, anyone
  inside is thrown out unhurt and the chase is on, and the spot is destroyed for the rest of the game. He
  does not know which spot is occupied. Vents, wall holes, rubble, the furnace and the ceiling cannot be
  smashed, so they are the safe choice when he is close. He smashes at most once every 22 seconds. In a chase
  he breaks doors off their hinges instead of opening them, and they stay open.
- **Hearing made visible.** A NOISE meter shows how loud you are, and "He heard that" appears when a noise
  you made sends him your way.
- **Breath limit, safe-room exits, human Bobby's sight and hearing aids:** as described in sections 3 and 4.

Known limits:

- The download is about 1.9 MB, most of it the collision library.
- Bobby's nursery tune, the item models and the wreckage are simple. They are easy to improve.
- Tested in desktop Chromium with emulated touch and three tabs for multiplayer. Not yet tested on a real
  iPhone or over a real network connection.

### Later changes

- **Bobby redesigned to be frightening.** Gaunt and too tall, arms to the floor, a head that is mostly needle
  teeth, black sockets with pinprick eyes that follow the player, a seam down the belly that opens. He moves in
  stop-motion jerks on patrol and gallops on all fours in a chase. Seeing you kills every light for a second and
  he screeches. His footsteps shake the screen. He clicks in his throat when searching nearby, and bangs on a
  hiding place that has someone in it. When he is far away there are occasional laughs and a half-second phantom
  at the end of a corridor. Still no blood or gore.
- **Sound on iPad and iPhone.** Audio is unlocked on every kind of tap, resumed after the app is backgrounded,
  and a silent media track keeps the mute switch from silencing it. Settings has a Test sound button, and the
  menu has a low drone so it is obvious at once whether sound works.
- **Versus: Bobby's powers.** Eight glowing patches lie around the school, visible only to the Bobby player, who
  also has a map of the building. Walking over a patch collects it; a new one appears elsewhere. Three patches buy
  one power. **Warp** moves him to a spot 9 to 14 m from a random hider who is not in a safe room, out of their
  sight where possible, and dazes him for 1.5 seconds; the hiders' lights cut out and they are told something has
  arrived. **Haunt** shows every hider the jump scare (no life lost) and marks them on Bobby's map for 20 seconds.
  The hiding rule is unchanged: knowing where someone is does not let him open a spot he did not see used.
- **Touch controls rebuilt** on touch events after a report that an iPad player could not move. Adding `?debug`
  to the address shows a line of input diagnostics.
