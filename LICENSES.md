# Licenses

## Game content

All models, textures, sounds, text and code in this repository were created for this project.
Models are built from primitive shapes in code (`src/world/build.ts`, `src/render/chars.ts`), textures are
painted on canvases at load time (`src/world/textures.ts`), and all audio is synthesized with the Web Audio
API (`src/audio/audio.ts`). The icons in `public/` were drawn by a script. No third-party art, audio or fonts
are included; text uses fonts already installed on the player's device.

## Libraries

| Library | Use | License |
|---|---|---|
| [three](https://github.com/mrdoob/three.js) | 3D rendering | MIT |
| [@dimforge/rapier3d-compat](https://github.com/dimforge/rapier.js) | Collision | Apache-2.0 |
| [peerjs](https://github.com/peers/peerjs) | WebRTC connections | MIT |
| [vite](https://github.com/vitejs/vite) (build only) | Bundler | MIT |
| [typescript](https://github.com/microsoft/TypeScript) (build only) | Type checking | Apache-2.0 |
| [vitest](https://github.com/vitest-dev/vitest) (build only) | Tests | MIT |

## Services

Multiplayer uses the public PeerJS cloud server for connection setup only. Game data travels directly
between the players' devices.
