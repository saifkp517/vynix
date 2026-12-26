# client/ Architecture Map

Onboarding doc for the Next.js/React-Three-Fiber game client, rooted at [app/forest/[id]/page.tsx](app/forest/[id]/page.tsx) — the in-match scene. Read this before exploring; it's the token-cheap map.

## Overview

Vynix (marketed as "Zentra") is a browser multiplayer arena shooter. Next.js (App Router) + React Three Fiber render the 3D scene; `socket.io-client` talks to the NestJS backend (`server-nest/`, not covered here) for matchmaking, room state, and real-time player sync. `lib/webrtc.ts` exists as a peer-data-channel alternative but the active path (per `TPP.tsx`, `RemoteOpponents.tsx`) is socket.io broadcast, not WebRTC data channels. Zustand holds cross-component client state (`useRoomStore`, `useGameInfoStore`). Howler.js drives non-positional (local) sound; raw `three.js` `AudioListener`/`PositionalAudio` drives distance-attenuated remote-player sound.

## Diagram

```
app/page.tsx (lobby)
  |-- uses: useMatchmaking -> useRoomStore
  |-- router.push('/forest/[id]') on lobby full
  v
app/forest/[id]/page.tsx (Game)
  |
  |-- useArenaSocket()  <-- the ONE inbound listener, called once here.
  |     |  registers every 'socket.on' the match needs, tears them all
  |     |  down on unmount; folds payloads into useRoomStore /
  |     |  useGameInfoStore / usePlayerStore or scene-owned refs
  |     |  (playerDataRef, hitTriggerRef, remote event emitters, ...).
  |     `-- lib/socket.ts (single io-client instance)
  |            <--> server-nest socket.io gateway (out of scope)
  |
  |   (outbound emits are separate: lib/arenaEmit.ts, called from TPP/Gun/
  |    GameInfo — see "Networking" below)
  |
  |-- Ground
  |     |-- ForestGenerator / TerrainMesh / Mountains / GradientSky / BlobShadows
  |     `-- ComponentLoadingTracker (load-status bus)
  |
  |-- TPP (local Player)
  |     |-- Gun --> Fireball / Explosion
  |     |-- checkCollision
  |     |-- hooks: useAudioListener, usePlayerInput, useRoomStore
  |     |-- emitMove/emitWalking/... --> lib/arenaEmit.ts --> lib/socket.ts
  |     `-- lib/sound.ts (Howler: local walk/night ambience/hitWood/gunshot)
  |
  |-- RemoteOpponents (pure prop consumer — no socket import)
  |     |-- reads playerIds/playerDataRef/event-emitter props, all owned
  |     |     and written by useArenaSocket (incl. remoteHealthEvent, fed by
  |     |     'playerHealthChanged'/'playerRespawned')
  |     `-- Opponent (dead-reckoned, per remote id)
  |           |-- OpGun
  |           |-- circling orbs, one per hundred health (levels/RuneAura; health via healthEvent emitter, starts from lib/playerHealth). No health bar
  |           `-- lib/positionalSound.ts (three.js PositionalAudio: remote walk/shoot)
  |
  |-- GameInfo (HUD) --> reads useGameInfoStore (written by useArenaSocket)
  |-- HitImpact (hit VFX) --> drains hitTriggerRef each frame
  `-- KillToast (your kills) --> page.tsx's own kill-streak state,
        fed by useArenaSocket's onKillCredited callback

lib/webrtc.ts (dormant peer-data-channel path; not called from any
  scene component today -- signals via lib/socket.ts if ever wired in)
```

## Directory Map

| Path                                                                                                 | Purpose                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app/page.tsx` | The menu (`/`): which screen is showing, plus matchmaking and rooms (`useMatchmaking`), which stay alive while you look around. Redirects to `/forest/[roomId]` when a match starts. |
| `components/menu/` | The one look outside a match: `Frame` (backdrop, header, animated screen and action bar; `Screen` is what each screen renders), `Header` (logo, account, menu buttons). |
| `components/ui/` | The Moonlight kit both the menus and the match HUD are built from: display only, plain props. Rules and tokens in its `README.md`. |
| `components/lobby/` | `HomeScreen`, `FriendsScreen`, `PrivateMatchScreen`, `SearchingScreen`, `WaitingRoomScreen`. `CharacterStage` shows the character; `CharacterPreview` is its canvas, loaded on demand, drawing the match's own `PlayerBall`/`WizardOrb`; `CharacterIcon` is the flat version (no WebGL). `LobbyDialog.ts` only holds styles for the `/stats` admin pages. |
| `components/account/`, `components/settings/` | `AccountScreen` (sign up, log in), `PlayerStatsScreen` (the player's own stats, not the `/stats` route), `SettingsScreen`. |
| `app/forest/[id]/page.tsx`                                                                         | The match page (`Game` component). Wires `ArenaScene` (`components/game-components/ArenaScene.tsx`: the R3F `<Canvas>`, ground, players, effects) and the HUD together, with the refs and loading state of `hooks/useArenaStage.ts`; the tutorial page shares all three. Calls `useArenaSocket()` once and hands its refs/state down to the scene; the nav guards (beforeunload/popstate/unmount-disconnect) are the one deliberate exception still living here, not in the hook.  |
| `app/layout.tsx`                                                                                   | Root Next.js layout.                                                                                                                                                                                                                 |
| `app/api/data/route.ts`                                                                            | Next.js route handler — serves vegetation position data fetched by the forest page (`fetch('/api/data')`).                                                                                                                        |
| `app/types/types.tsx`                                                                              | `Vegetation` type and related scene-data shapes (separate from `types/types.ts`).                                                                                                                                                |
| `components/class/ComponentLoadingTracker.ts`                                                      | Singleton event-emitter logger used by`Ground.tsx` to track per-subsystem load status (Sky, Mountains, Forest, etc.) and fire `onAllComponentsLoaded`.                                                                           |
| `components/game-components/ground/Ground.tsx`                                                     | Fog/sky/lighting, exposes the shared terrain height function (`shared/terrain.ts`) as the `useGroundHeight` context, mounts TerrainMesh/Forest/Mountains/Sky/BlobShadows. The default `fogColor` is also the sky's horizon. `ground/TerrainMesh.tsx` builds the faceted low-poly ground in chunks around the player: grass, dirt or rock is picked per pixel from the slope, with grass patches from noise on world position and soft tree shade baked into the vertex colours (no textures or shadow maps).                                                       |
| `components/game-components/forest/ForestGenerator.tsx`                                            | Procedural tree placement using vegetation data + ground height.                                                                                                                                                                     |
| `components/game-components/elements/{Mountains,Sky}.tsx`                                   | Mountain wall; gradient sky (stars and moon at night) drawn at the far plane.                                                                                                                                                                                             |
| `components/game-components/elements/atmosphere.ts` | Time of day: sky, fog and scene light colours. `ATMOSPHERE` picks `NIGHT` or `DAY` for matches, the tutorial and replays. |
| `components/game-components/player/TPP.tsx`                                                        | **Local player controller** (default export `Player`). Movement/physics/collision/camera (FPS+TPS toggle), emits `updatePositionAndCamera`, `playerWalking`/`playerStopped`. Renders `Gun`.                          |
| `components/game-components/player/Gun.tsx`                                                        | Local weapon: shooting raycast, ammo (via`useGameInfoStore`), tracers, recoil, muzzle flash; emits shoot events over socket.                                                                                                       |
| `components/game-components/player/checkCollision.tsx`                                             | Pure collision-detection helper (`checkCollisions`) used by `TPP.tsx`.                                                                                                                                                           |
| `components/game-components/player/cameraController.tsx`                                           | Camera positioning helpers.                                                                                                                                                                                                          |
| `components/game-components/player/Fireball.tsx`, `explosion/Explosion.tsx`                      | Grenade projectile + explosion VFX, spawned from`TPP.tsx`.                                                                                                                                                                         |
| `components/game-components/player/ballGeometry.ts` | A player's ball and its two dark grey straps as one 420-triangle mesh with the colours baked into the triangles. A plain-colour skin is one `BallSkin`. |
| `components/game-components/player/BlobShadows.tsx`                                              | Ground shadow under every `PlayerBall` (local, remote, replay): one instanced quad on the terrain, fading with height, so none on canopies. Balls register themselves.                                                           |
| `components/game-components/player/orbLight.ts` | Light from blasts (up to 4 slots, first), players' orbs (mana and streak level) and the rings of level 2+ players on terrain, trees and balls: the 8 nearest, added per vertex in materials wrapped in `litByOrbs()`. No three.js lights. |
| `components/game-components/potions/`                                                              | `PotionBoxes` (every box, one instanced unlit cube; a box with a bigger `amount` is drawn bigger, up to 1.8x, and an unknown type, e.g. `mana` in an old recording, is skipped), `PotionAura` (rings/cage/gem for effects, on every player), `PotionStatus` (HUD countdowns, placed by `GameInfo`). State in `lib/potions.ts`. |
| `components/game-components/player/HitImpact.tsx`                                                  | Particle burst effect when local player is hit; driven by a`hit` event, keyed off `PLAYER_RADIUS`/`PLAYER_HITBOX_Y_OFFSET` from `types/types.ts`.                                                                            |
| `components/game-components/opponents/RemoteOpponents.tsx`                                         | Pure prop consumer (no socket import) — renders one `<Opponent>` per remote id from `playerIds`/`playerDataRef`/`snapshotRef` and fans the `shootEvent`/`deathEvent`/`hitEvent`/`abilityEvent`/`healthEvent` `EventEmitter` props straight through. All of it (render list, transforms, event fan-out) is owned and written by `useArenaSocket`, handed down via `app/forest/[id]/page.tsx`.                       |
| `components/game-components/opponents/Opponent.tsx`                                                | Single remote-player avatar: dead-reckoned movement (extrapolate + correct toward snapshots), death/hit visual feedback, positional walk/shoot audio via`lib/positionalSound.ts`, floating health bar in one `<Html>` overlay (red for enemies; green with their name for teammates, see `lib/teams.ts`). Health state defaults to 100 and is only touched by the `healthEvent` prop's `'healthChanged'` events (sourced from `useArenaSocket`'s `remoteHealthEvent`) — a fresh mount (on respawn, see `useArenaSocket`'s `removeRemotePlayer`/`addRemotePlayer`) naturally resets it. Renders `OpGun`.    |
| `components/game-components/opponents/OpGun.tsx`                                                   | Remote player's visible weapon/muzzle effects, triggered by shoot events.                                                                                                                                                            |
| `components/game-components/gameInfo/GameInfo.tsx`                                                 | HUD: health, ammo, hit markers, radar, scoreboard, hit-flash overlay.                                                                                                                                                            |
| `components/game-components/gameInfo/RadarUI.tsx`, `Scoreboard.tsx`, `PlayerStatus.tsx`, `DeathStatus.tsx`, `LifeScore.tsx`, `RoomNotices.tsx` | HUD subcomponents, on `components/ui`.                                                                                                                                                                                                                   |
| `components/game-components/crosshair/CrossHair.tsx`                                               | Crosshair with hit-trigger animation (`crosshairRef.triggerHit()`), driven from `Gun.tsx`.                                                                                                                                       |
| `components/game-components/toast/KillToast.tsx`                                                   | Your own kills, subscribed from `page.tsx`'s `showKillToast`.                                                                                                                                                                    |
| `components/game-components/loading-page/loading-page.tsx`                                         | Full-screen loader shown until`Ground` reports `loaded`.                                                                                                                                                                         |
| `hooks/useAudioListener.ts`                                                                        | Attaches a three.js`AudioListener` to the camera; unlocks `AudioContext` on first user gesture (browser autoplay policy).                                                                                                        |
| `hooks/usePlayerInput.ts`                                                                          | Keyboard/mouse listeners →`MoveState` + jump/sprint/grenade/mouse callbacks. Used by `TPP.tsx`.                                                                                                                                 |
| `hooks/useRoomStore.ts`                                                                            | Zustand store: room's player list, spawn point. Populated by`useSocketHandlersMain`, read by lobby + `TPP.tsx` (spawn point) + `RemoteOpponents.tsx` (removePlayer).                                                           |
| `hooks/useGameInfoStore.ts`                                                                        | Zustand store: ammo/HUD combat state, used by`Gun.tsx` and `GameInfo.tsx`.                                                                                                                                                       |
| `hooks/useSocketHandlersMain.ts`                                                                   | Lobby socket handlers:`roomSnapshot`, `searchingForMatch`, `roomAssigned`, `playerJoined`, `cancelledMatchmaking`, `spawnPoint`. Used only by `app/page.tsx`.                                                          |
| `hooks/useSocketHandlersArena.ts`                                                                  | (Arena-mode variant of socket handlers — check before assuming`useSocketHandlersMain` is the only lobby path.)                                                                                                                    |
| `hooks/useRadarHook.ts`                                               | Radar math hook.                                                                                                                                                                                          |
| `lib/socket.ts`                                                                                    | Singleton`socket.io-client` instance, URL from `NEXT_PUBLIC_SOCKET_URL`. **The** client↔server transport; import this everywhere sockets are needed.                                                                      |
| `lib/webrtc.ts`                                                                                    | `WebRTCManager` class for peer data channels (offer/answer/ICE via `lib/socket.ts` signaling). Defined but not wired into `TPP.tsx`/`RemoteOpponents.tsx` — treat as dormant/experimental unless you find a live call site. |
| `lib/sound.ts`                                                                                     | Howler-based non-positional sound (night ambience loop, local walk, hitWood, gunshot, reload).`stopAllSounds()` called on unmount/game-over.                                                                                           |
| `lib/combatSound.ts` | Blasts, slams, casts, hit ticks, shield blocks and the potion chime: Web Audio into Howler's master gain, varied per play, muffled by distance. Stopped by `stopAllSounds()`. |
| `lib/detailTexture.ts` | Ultra only: grey grain for ground (`TerrainMesh.tsx`) and trunks (`obstacles/trunkMaterial.ts`), multiplied into their colours and averaging 1. Other levels neither download it nor compile it in. |
| `lib/cameraKick.ts` | Shoves the camera away from blasts and slams. Position only, added after aiming in `TPP.tsx`, so the aim never moves. |
| `lib/hitStop.ts` | The 50 ms freeze on your own kills. Only effects that use `effectDelta()` freeze; movement, input and networking never do. |
| `components/game-components/obstacles/canopyMaterial.ts` | Canopy sway and moonlit rim, shared by near and far trees. |
| `lib/positionalSound.ts`                                                                           | Raw three.js`PositionalAudio` for distance-attenuated remote sounds (opponent walk/shoot), separate cache/loader from `sound.ts`.                                                                                                |
| `lib/utils.ts`                                                                                     | Misc utilities incl.`useWhyDidYouUpdate` debug hook (used in `page.tsx`).                                                                                                                                                        |
| `types/types.ts`                                                                                   | Shared constants/types:`PLAYER_RADIUS`, `PLAYER_HITBOX_Y_OFFSET`, etc.                                                                                                                                                           |
| `types/network.ts`                                                                                 | `NetworkPacket` type used by `lib/webrtc.ts`.                                                                                                                                                                                    |

## Dependency & Link Graph

| File                               | Imports / calls                                                                                                                                                                                                               | Called by / imported from                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `app/page.tsx`                   | `hooks/useSocketHandlersMain`, `hooks/useRoomStore`, `lib/socket`                                                                                                                                                       | Next.js router (`/`)                                                                                            |
| `app/forest/[id]/page.tsx`       | `lib/socket`, `lib/sound`, `lib/utils`, `components/.../player/TPP`, `ground/Ground`, `gameInfo/GameInfo`, `opponents/RemoteOpponents`, `player/HitImpact`, `toast/KillToast`, `loading-page/loading-page` | Next.js router (`/forest/[id]`)                                                                                 |
| `player/TPP.tsx`                 | `lib/socket`, `lib/sound`, `hooks/useAudioListener`, `hooks/usePlayerInput`, `hooks/useRoomStore`, `player/checkCollision`, `player/Gun`, `explosion/Explosion`, `types/types`                              | `app/forest/[id]/page.tsx` (as `PlayerWithGroundHeight`)                                                      |
| `player/Gun.tsx`                 | `lib/socket`, `lib/sound`, `hooks/useGameInfoStore`, `hooks/usePlayerInput`, `types/types`                                                                                                                          | `player/TPP.tsx`                                                                                                |
| `opponents/RemoteOpponents.tsx`  | `lib/socket`, `hooks/useRoomStore`, `opponents/Opponent`                                                                                                                                                                | `app/forest/[id]/page.tsx`                                                                                      |
| `opponents/Opponent.tsx`         | `lib/positionalSound`, `opponents/OpGun`, `types/types`                                                                                                                                                                 | `opponents/RemoteOpponents.tsx`                                                                                 |
| `ground/Ground.tsx`              | `forest/ForestGenerator`, `elements/{Mountains,Sky}`, `player/BlobShadows`, `components/class/ComponentLoadingTracker`, `app/types/types`                                                           | `app/forest/[id]/page.tsx`; exposes `useGroundHeight()` context consumed by `TPP.tsx`, `Gun.tsx`          |
| `gameInfo/GameInfo.tsx`          | `lib/socket`, `hooks/useGameInfoStore`, `gameInfo/RadarUI`, `gameInfo/Scoreboard`, `crosshair/CrossHair`                                                                                                            | `app/forest/[id]/page.tsx`                                                                                      |
| `player/HitImpact.tsx`           | `lib/socket` (implied via hit event), `types/types`                                                                                                                                                                       | `app/forest/[id]/page.tsx`                                                                                      |
| `hooks/useSocketHandlersMain.ts` | `hooks/useRoomStore`                                                                                                                                                                                                        | `app/page.tsx`                                                                                                  |
| `hooks/useRoomStore.ts`          | `zustand`, `three`                                                                                                                                                                                                        | `app/page.tsx`, `player/TPP.tsx`, `opponents/RemoteOpponents.tsx`, `useSocketHandlersMain.ts`             |
| `hooks/useGameInfoStore.ts`      | `zustand`                                                                                                                                                                                                                   | `player/Gun.tsx`, `gameInfo/GameInfo.tsx`                                                                     |
| `lib/socket.ts`                  | `socket.io-client`, `NEXT_PUBLIC_SOCKET_URL` env                                                                                                                                                                          | Nearly every game/lobby component (direct`import socket from '@/lib/socket'`)                                   |
| `lib/webrtc.ts`                  | `lib/socket`, `types/network`                                                                                                                                                                                             | Not currently imported by any live scene file (verify with a repo-wide grep for`webrtc` before relying on this) |
| `lib/sound.ts`                   | `howler`                                                                                                                                                                                                                    | `app/forest/[id]/page.tsx`, `player/TPP.tsx`, `player/Gun.tsx`                                              |
| `lib/positionalSound.ts`         | `three` (`AudioLoader`, `PositionalAudio`)                                                                                                                                                                              | `opponents/Opponent.tsx`                                                                                        |

## Entry Points

- **Route entry**: `app/page.tsx` (`/`) → `app/forest/[id]/page.tsx` (`/forest/[id]`) via `router.push` after matchmaking fills.
- **Layout**: `app/layout.tsx` wraps every route.
- **Local API route**: `app/api/data/route.ts` — serves vegetation positions consumed by the forest page's `fetch('/api/data')`.
- **Socket connection**: established at module load in `lib/socket.ts`; `socket.connect()` called in `hooks/useMatchmaking.ts` when joining a match.
- **Config files**: `next.config.ts`, `tailwind.config.ts`, `tsconfig` (not read in detail), `next-env.d.ts`.
- **Env vars**: `NEXT_PUBLIC_SOCKET_URL` (socket.io server URL, `lib/socket.ts`). `NEXT_PUBLIC_POSTHOG_KEY` (PostHog project key, US cloud; analytics are off without it), read by `lib/analytics.ts`. It sends page views and clicks on the landing page, and `arena_entered`, `first_kill`, `first_death` and `visit_ended` from the match page (without its address, which holds the room number). A browser with a saved stats key sends nothing: that is the operator.

## Change Guide

| If you need to...                                                    | Edit these files                                                                                                                                                |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change local player movement/physics/collision                       | `components/game-components/player/TPP.tsx`, `player/checkCollision.tsx`                                                                                    |
| Change local weapon behavior (fire rate, ammo, tracers)              | `components/game-components/player/Gun.tsx`, `hooks/useGameInfoStore.ts`                                                                                    |
| Change remote player interpolation / dead-reckoning                  | `components/game-components/opponents/Opponent.tsx`                                                                                                           |
| Add/change a socket event in the match                               | Emit/listen site in the relevant component (`TPP.tsx`, `RemoteOpponents.tsx`, `Ground.tsx`, `GameInfo.tsx`) + corresponding server-nest gateway handler |
| Change matchmaking/lobby flow                                        | `app/page.tsx`, `hooks/useMatchmaking.ts`, `hooks/useRoomStore.ts`                                                                                 |
| Change terrain/world generation                                      | `components/game-components/ground/Ground.tsx` (height fn, fog, sky), `forest/ForestGenerator.tsx`, `elements/*`                                          |
| Change HUD (health, radar, scoreboard, crosshair)                    | `components/game-components/gameInfo/*`, `crosshair/CrossHair.tsx`                                                                                          |
| Change the tutorial (`/tutorial`, no game server)                    | Lessons are data in `lib/tutorial/lessons.ts` (`runner.ts` steps through them). `lib/tutorial/sim.ts` stands in for the server: `lib/arenaSocket.ts` hands it to `arenaEmit`/`useArenaSocket`, `session.ts` installs and removes it. Screens in `components/tutorial/*`; the scene is the match's (`ArenaScene.tsx`). Tests: `server/src/tutorial/tutorial.spec.ts`. A new event the arena needs from the server must be sent by the sim too |
| Change the local player's own health HUD (bottom bar)              | `components/game-components/gameInfo/PlayerStatus.tsx` reads `useGameInfoStore.health`, written by `useArenaSocket`'s targeted `hit`/`healthRegen` handlers (per-socket, not roomwide)                                  |
| Change how *other* players' health shows (circling orbs)        | `components/game-components/levels/RuneAura.tsx` (render), mounted by `opponents/Opponent.tsx`, fed by the `healthEvent` prop — sourced from `useArenaSocket`'s `remoteHealthEvent`, which fans out the roomwide `playerHealthChanged`/`playerRespawned` socket events (also remembered in `lib/playerHealth.ts`, so an opponent that mounts late starts right) — see `server/MODULE_MAP.md`'s `CombatService` section for where those are emitted |
| Change local (non-positional) sound                                  | `lib/sound.ts`                                                                                                                                                |
| Change remote/positional sound (opponent walk/shoot)                 | `lib/positionalSound.ts`, wiring in `opponents/Opponent.tsx`                                                                                                |
| Add a new remote-player visual/audio effect keyed off a server event | Add handler in`opponents/RemoteOpponents.tsx` (owns the socket listeners), pass down via `EventEmitter` prop to `opponents/Opponent.tsx`                  |
| Change component load-order/loading screen                           | `components/class/ComponentLoadingTracker.ts`, `ground/Ground.tsx` (`componentsToTrack`), `loading-page/loading-page.tsx`                               |
| Investigate/enable WebRTC path                                       | `lib/webrtc.ts` — currently not called from any scene component; confirm intent before building on it                                                        |

## Conventions

- **State**: Zustand for cross-component client state (`useRoomStore`, `useGameInfoStore`); local component state/refs for anything scene-local. Hot-path per-frame data (positions/velocities) lives in refs, not React state, to avoid re-renders (see `playerDataRef` in `page.tsx`, `latestSnapshotRef` in `RemoteOpponents.tsx`).
- **Networking**: all socket access goes through the single `lib/socket.ts` singleton — never instantiate a second `io()` client. Emits/listens are colocated in the component that owns the relevant visual/state effect (movement in `TPP.tsx`, remote roster in `RemoteOpponents.tsx`), not centralized in one dispatcher.
- **Per-frame logic**: use `useFrame` from `@react-three/fiber`; avoid `setInterval`/`requestAnimationFrame` for scene updates except for non-visual polling (e.g., ping check in `page.tsx`).
- **Component loading tracking**: subsystems under `Ground.tsx` report status through `ComponentLoadingTracker` (`logger.logStatus`) rather than local flags, so the parent scene can gate the loading screen centrally.
- **Sound**: two separate systems by design — Howler (`lib/sound.ts`) for local/ambient sound, three.js `PositionalAudio` (`lib/positionalSound.ts`) for distance-attenuated remote sound. Don't mix them.
- **Naming**: hooks prefixed `use*` in `hooks/`; one component per file matching the default export name; socket event names are camelCase strings matched exactly between client and server-nest gateway — grep server-nest before renaming any event.
