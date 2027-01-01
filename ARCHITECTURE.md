# Vynix / Zentra — System Architecture

One doc, whole system: client, server, the data stores, and exactly how they're wired together.
Written from scratch by walking the actual code (2026-08-25), not by trusting prior docs — where
this disagrees with `server/MODULE_MAP.md` or `client/ARCHITECTURE.md`, this one is newer and
more thorough; those may still be useful for grep-friendly, module-scoped detail.

Vynix (marketed as "Zentra") is a browser-based multiplayer arena shooter: third-person, forest
map, real-time PvP with AI bots filling empty slots.

---

## 1. The pieces, at a glance

Full interactive diagram (pan/zoom, full-screen): **https://claude.ai/code/artifact/ebcb7566-bab3-4b7a-acbe-94299e4a261f**

It shows the old Supabase login and Postgres, so ignore its auth, profile and REST branches (accounts: §3). The rest
traces the causal chain covered in §3–§9b below: the socket.io connection, every `GameGateway` handler's internal call chain, and the data stores
each path writes to.

**Everything** between client and server (position, shooting, health, room state) goes over one
`socket.io` connection. The match itself lives in the server's memory and is forgotten when a room
ends. Optional accounts, and logged-in players' match results, live in SQLite behind a small REST API (§3).

---

## 2. Repo layout

```
vynix/
├── client/            Next.js + React Three Fiber game client
├── server/             NestJS backend (server-nest)
├── shared/            treeConstants.ts — geometry constants BOTH client and server import,
│                       so tree collision/occlusion math can never drift between them
├── nginx-conf/        reverse proxy config for prod deployment
├── monitor-scripts/   ops/monitoring shell scripts
├── docs/              engineering log
└── ecosystem.config.cjs   PM2 process config for prod
```

`shared/` is the one piece of code both sides literally import — see §6.

---

## 3. Identity

Login is **optional**. Anyone can open a socket; inside a match a player is identified by their socket id
plus a callsign. Logged-in players also have an `accountId`.

1. `client/app/page.tsx` fills the callsign with a random `Guest_xxxxxx` on load; the player can
   type over it. It lives in `usePlayerStore` (in memory only), so a page reload picks a new one.
2. "Find Match" calls `findMatch` in `client/hooks/useMatchmaking.ts`, which opens the socket
   (`client/lib/socket.ts`, `autoConnect: false`) and emits `requestMatchmaking` with the callsign.
3. `GameGateway.handleConnection` sets a fallback `socket.username` (`Guest_` + first 6 characters
   of the socket id) and calls `SocketStateService.add(socket)`.
4. `handleRequestMatchmaking` replaces the fallback with the account's username if the socket's token is
   valid, otherwise with the callsign. A guest using a registered name gets `matchmakingRejected`.

**Accounts** (`server/src/accounts/`): passwords are hashed with scrypt, one at a time to limit memory.
Signing up or logging in returns a random session token, valid for 30 days; only its hash is stored. The
client keeps it in `localStorage` (`client/lib/accounts.ts`) and sends it as a Bearer header and in the
socket handshake (`auth.token`). The match's player record gets `accountId`, which is removed from
`roomSnapshot`. If the database can't be opened, account endpoints return 503 and guests can still play.

Nothing checks that guest callsigns are unique or that a socket came from the real client; the CORS origin
list only restrains browsers.

### Visits: dropping out and coming back

A player is not a connection. Joining a room starts a **visit** (`VisitsService`, `server/src/game/visits/`), whose
random id is the `playerId`: the key of all game state and public to the room, so it proves nothing. A returning
player proves themselves by account when logged in, else by the secret `resumeToken` that `roomAssigned` gave them
alone. The server keeps its hash; the client keeps it in `localStorage` (`client/lib/run.ts`). Never broadcast,
log or record it.

| Time away | The player |
| --- | --- |
| 0–20 s (`BODY_STAYS_MS`) | Stands still (`Player.away`): no shield, healing or mana refill, and can be killed. Returns to the same spot |
| 20–60 s | No body (`Player.bodyGone`): not in `getAllPlayersFromRoom`, but still in `getEveryoneInRoom` with their seat and everything they had. Returns far from everyone |
| over 60 s (`VISIT_KEPT_MS`) | The visit ends (`GameGateway.endVisit`) |

- `handleDisconnect` → `goAway` → `removeBody` → `endVisit`; `resumeVisit` stops the clocks. A timer checks that the
  absence it was set for is still going on. Someone who died while away respawns when they return.
- **Leave** (`rooms:leave`, entering another arena) ends the visit at once, or after 5 s with the body left behind
  if they fought in the last 5 s.
- **The newest tab to enter an arena takes over** (Find Match, joining, opening the match page; not merely connecting).
  The old one gets `replaced`, says so, and does not reconnect.
- Pings (`gateway-options.ts`) notice a silent drop within 15 s.
- The match page (`useMatchLost`) shows "Reconnecting…" and asks `arena:resume` on each connect. Until it is
  answered, `arenaEmit` sends nothing: the page may be somewhere else than the server has it.

---

## 3b. Friends and player-made rooms

Code: `server/src/game/social/` (`FriendsGateway`, `RoomsGateway`, `PresenceService`),
`server/src/accounts/friends.service.ts`, `client/components/lobby/`, `client/lib/lobby.ts`.

**Requests** use socket.io acks: every one gets `{ error }` or a result (`lobbyRequest` on the client).

| Event | Payload | Notes |
| --- | --- | --- |
| `friends:list` | — | friends with `online`, `playing` and the `room` they host; incoming and outgoing requests |
| `friends:add` | `{ username }` | accepts instead if they already asked you |
| `friends:accept` / `friends:remove` | `{ accountId }` | remove also declines and cancels |
| `rooms:list` | — | public player-made rooms and open public arenas (these carry `botCount`); the client polls every 3 s while the list is open |
| `rooms:create` | `{ visibility, mode }` | logged-in only, one hosted room per account; `mode` is `ffa` (default) or `teams` |
| `rooms:join` | `{ roomId, username }` | private: the host's friends only; `username` is for guests. For a public arena the reply's `room` is null and the client goes straight in |
| `arena:resume` | `{ roomId, resumeToken? }` | the match page on opening and after every reconnect: `in` (after sending everything about the arena, `visitResumed` first) or `over`, with `boot`, this run of the server |
| `arena:current` | `{ resumeToken? }` | for the lobby: the run this person could return to, or null |
| `rooms:setTeam` | `{ team }` | switch sides in the waiting room of a teams room; refused when that side is full or 2+ players ahead, or play has started |
| `rooms:start` / `rooms:leave` | — | start: host only, 2+ players, and in teams at least one on each side |

**Pushed by the server:** `friends:changed` (reload the list), `roomUpdated { room }` (new host),
`roomClosed { message }`, `teamChanged { id, team }`, `roomNotice { name, joined }` (someone joined or left, bots too: they pass for players). `roomAssigned` carries `room` for player-made rooms only; the client then shows
a waiting room and goes to the match on `gameStarted`.

- Logged-in players stay connected in the lobby (`useLobbyConnection`); guests connect when needed.
- **Room numbers are 4 digits and reused.** Anything kept per room must be dropped in
  `GameGateway.clearRoom`, which runs on every `RoomsService.removeRoom`. Saved results use
  `roomMeta.matchId` (a UUID) instead.
- What creates, joins, starts, leaves or ends a room runs through `RoomsService.exclusive`, one
  at a time. Don't nest it. Dropping out and returning don't: they never wait for anything.
- In-match events use the room the socket is in, never the payload's, and are ignored until the match starts.
- When the host leaves, the logged-in player who has waited longest takes over. With only guests left, a
  waiting room closes and a running room continues without a host. Unstarted rooms close after 30 minutes.
- No bots, and no end either. Whoever does nothing for 3 minutes in a running room is taken out (`removed { message }`,
  `IDLE_KICK_MS`): seats across these rooms are limited.
- Limits and their load-test numbers are in `rooms.constants.ts`.

### Arenas

An arena has no timer and no end: it goes on for as long as it has a real player, one who dropped out and may still
return included. `GameGateway.endVisit` closes it (`reapIfNoRealPlayersLeft`) after the last visit.

- **Find Match** goes to the arena in that mode with the most real players and a free seat, or opens a new one at once.
- **Seats** (`MAX_PLAYERS`, 20) are for real players. The whole server takes `MAX_SERVER_PLAYERS` (40, or the environment
  variable); beyond that Find Match and rooms answer that it is full.
- **Bots** (public arenas only): `clamp(15 - real players, 0, 5)`, see `botsWanted`. `BotsService.balance` runs on every
  join and leave. A new arena opens with its bots already in it; any missing later come one at a time. One too many goes when it can be spared: dead first, then not
  fighting, lowest score first, after 30 s at the latest (`dismissSurplus`).

### Teams

Chosen by the host of a player-made room, or in the menu for Find Match (`requestMatchmaking { username, mode }`;
only arenas of the same mode are joined). The room's `mode` is in `roomMeta`. The rules both sides share are in `shared/teams.ts`.

- A player's `team` (`blue` or `orange`, up to 10 each) is stored with the player and sent in `playerJoined`.
  Without teams it is undefined and `sameTeam` is always false, so the same combat code serves both modes.
- Newcomers join the side with fewer real players; if even, the losing one. Nobody can join a side that is
  already 2 real players ahead (`canJoinTeam`). Sides are fixed once play starts.
- **Bots** (public arenas) fill each side to 3, or to the bigger side's number of real players, 5 at most together (`teamBotsWanted`).
  Bots are only ever told about enemies, so they never chase, shoot or flee from teammates.
- **No friendly fire:** direct hits skip teammates (`FireballService`), and so do blasts, pushes and poison
  (`CombatService.resolveExplosion`). The attacker's team travels with the attack, so it holds after they leave.
- **Points:** a team's score is the sum of its members' current lives, bots and those away included (`CombatService.teamScoresOf`),
  so it falls when they die. Sent as `teamScores { blue, orange }` at the start, on every change and to late joiners.
- **Places:** `PhysicsService.teamStartPositions` starts the sides opposite each other. `getRespawnPosition` brings a
  player back near a living teammate and away from enemies, or 100+ units from everyone. The client uses the
  position in `playerRespawned`; it no longer picks its own.

---

## 4. The socket event contract (this *is* the connection)

Every real-time interaction between client and server is one of these events. This table is the
actual coupling between the two codebases — a mismatch here (wrong event name, wrong payload
shape) is the single most common way client and server silently stop talking to each other.

### Client → Server (emits)

| Event                       | Payload                                                                                          | Client emit site                              | Server handler                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------- | --------------------------------------------------------------------------- |
| `requestMatchmaking`      | `{ username, mode }`; older pages send just the name                                                                             | `app/page.tsx`                              | `GameGateway.handleRequestMatchmaking`                                    |
| `cancelMatchmaking`       | —                                                                                               | `app/page.tsx`                              | `GameGateway.handleCancelMatchmaking`                                     |
| `updatePositionAndCamera` | `{ position, velocity, cameraDirection, moving, roomId }` (`moving`: the player is steering) — **one object**, not positional args | `components/game-components/player/TPP.tsx` | `GameGateway.handleUpdatePositionAndCamera`                               |
| `playerWalking`           | `{ userId }`                                                                                   | `player/TPP.tsx`                            | `GameGateway.handlePlayerWalking` (pure relay)                            |
| `playerStopped`           | `{ userId }`                                                                                   | `player/TPP.tsx`                            | `GameGateway.handlePlayerStopped` (pure relay)                            |
| `shoot`                   | `{ userId, shootObject: { rayOrigin, rayDirection, muzzleOrigin }, roomId }`                   | `player/Gun.tsx`                            | `GameGateway.handleShoot` → `CombatService.handleShoot`                |
| `useAbility`              | `{ roomId }`                                                                                   | `gameInfo/GameInfo.tsx` (key `Q`)         | `GameGateway.handleUseAbility` → `CombatService.activateInvincibility` |
| `ping-check`              | `clientTime: number`                                                                           | `app/forest/[id]/page.tsx`                  | `GameGateway.handlePing` → echoes `pong-check`                         |
| `debug:connections`       | —                                                                                               | (dev tooling)                                 | `GameGateway.handleDebugConnections`                                      |

### Server → Client (emits, broadcast scope noted)

| Event                                 | Payload                                                                 | Scope                           | Client listener(s)                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------- |
| `searchingForMatch`                 | —                                                                      | caller only                     | `hooks/useSocketHandlersMain.ts`                                                           |
| `gameStarted` | `{ startTime }` | room (on start + late joiners) | `useMatchmaking`: go to the arena page |
| `removed` | `{ message }` | caller only: taken out of a room for idling | `hooks/useMatchLost.ts` |
| `spawnPoint`                        | `Vector3`                                                             | caller only                     | `hooks/useSocketHandlersMain.ts`, `CombatService` respawn                                |
| `roomAssigned`                      | `{ roomId }`                                                          | caller only                     | `hooks/useSocketHandlersMain.ts` — triggers `router.push('/forest/[id]')`               |
| `roomSnapshot`                      | `{ roomPlayers: Record<playerId, Player> }`                           | caller only                     | `hooks/useSocketHandlersMain.ts`                                                           |
| `playerJoined`                      | `{ id, username, position, velocity, health, kills, deaths, isDead }` | room (others)                   | `hooks/useSocketHandlersMain.ts`, `gameInfo/Scoreboard.tsx`                              |
| `cancelledMatchmaking`              | —                                                                      | caller only                     | `hooks/useSocketHandlersMain.ts`                                                           |
| `playerLeft`                        | `{ id }`                                                              | room                            | (roster cleanup)                                                                             |
| `playerDisconnected`                | `playerId, username` (positional!)                                    | room                            | `opponents/RemoteOpponents.tsx`                                                            |
| `playerMoved`                       | `{ id, username, position, velocity, cameraDirection }`       | nearby (grid-filtered)          | `opponents/RemoteOpponents.tsx`                                                            |
| `playerShot`                        | `{ id, rayOrigin, rayDirection }`                                     | nearby (grid-filtered)          | `opponents/RemoteOpponents.tsx` — tracer VFX only, never the hit itself                   |
| `hit`                               | `{ rayOrigin, health }`                                               | victim only                     | `gameInfo/GameInfo.tsx`, `player/HitImpact.tsx` — **authoritative health**        |
| `hitBlocked`                        | `{ rayOrigin }`                                                       | victim only                     | (blocked-shot spark VFX, victim was invincible)                                              |
| `youHit`                            | `{ targetId }`                                                        | shooter only                    | `player/Gun.tsx` — drives the crosshair hit-marker                                        |
| `playerHitReaction`                 | `{ targetId }`                                                        | room                            | `opponents/RemoteOpponents.tsx` — visible hit-react on the target's avatar                |
| `youDied`                           | `{ score, best, record?, wouldPlace? }`                                                         | victim only                     | `app/forest/[id]/page.tsx`                                                                 |
| `playerDead`                        | `{ killerSocketId, victimSocketId, killerName, victimName }`          | room                            | `app/forest/[id]/page.tsx`, `opponents/RemoteOpponents.tsx`, `gameInfo/Scoreboard.tsx` |
| `playerRespawned`                   | `{ id, position }`                                                    | room                            | `gameInfo/GameInfo.tsx`                                                                    |
| `healthRegen`                       | `{ id, health }`                                                      | healing player only             | `gameInfo/GameInfo.tsx`                                                                    |
| `potionsState` / `potionsSnapshot` | `{ spots }` (every box); the snapshot also `effects: [{ id, effect, durationMs }]` and replaces what the client had | room at match start / a player joining or asking (`requestPotions`) | `lib/potions` → `potions/PotionBoxes.tsx` |
| `potionsAdded` / `potionsRemoved` | `{ spots: [{ id, type, x, y, z, amount? }] }` / `{ spotIds }` (expired drops) | room | `lib/potions` |
| `potionTaken` | `{ spotId, playerId, type }` | room | `lib/potions`, pickup sound |
| `playerEffect` | `{ id, effect: speed\|poison\|invincible\|poisoned, durationMs }` (0 ends it) | room | `lib/potions` → `potions/PotionAura.tsx`, `potions/PotionStatus.tsx` |
| `spawnShield` | `{ id, up }`: just spawned, can't be hurt (§5c-3) | room | `lib/status` → `status/SpawnBubble.tsx`, `potions/PotionStatus.tsx` |
| `positionCorrection` | `{ position }`: the move they sent was refused (§5c-4) | that player only | `lib/teleport` → `player/TPP.tsx` |
| `poisonTick` | `{ id, damage }`: poison just hurt them | room | `lib/poisonNumbers` → `potions/PoisonNumbers.tsx` |
| `orbLevel` | `{ id, level }` (0 gone, 1 low, 2 medium, 3 bright) | room, bots included, only when it changes | `lib/mana` → `player/WizardOrb.tsx`: how full a player's mana looks |
| `abilityActivated`                  | `{ id, invincibleUntil, abilityCooldownUntil }`                       | room                            | `gameInfo/GameInfo.tsx`, `opponents/RemoteOpponents.tsx` (shield VFX)                    |
| `abilityOnCooldown`                 | `{ remainingMs }`                                                     | caller only                     | (ability UI feedback)                                                                        |
| `playerWalking` / `playerStopped` | `{ userId }`                                                          | broadcast (relay)               | `opponents/RemoteOpponents.tsx` (footstep audio/anim)                                      |
| `updateForest`                      | `{ id, position }`                                                    | (server-pushed world event)     | `ground/Ground.tsx`                                                                        |
| `pong-check`                        | `clientTime: number`                                                  | caller only                     | `app/forest/[id]/page.tsx` (ping display)                                                  |

**Known asymmetry:** `playerDisconnected` is emitted with **positional args**
(`socket.id, socket.username`), while every other event in this table is a single object payload —
if you add a listener for it, don't destructure it like the others.

### REST endpoints

| Method & path               | Auth                  | Handler                               | Purpose                                                                                                                  |
| --------------------------- | --------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/data`           | none (client-local)   | `client/app/api/data/route.ts`      | Next.js route handler serving vegetation placement data to the client's own forest scene — never touches`server-nest` |

`server-nest` serves `GET /` (a hello string) and:

| Method & path           | Auth   | Purpose                                                       |
| ----------------------- | ------ | ------------------------------------------------------------- |
| `POST /accounts/signup` | none   | Create an account; returns `{ token, account }`. 10/hour per IP |
| `POST /accounts/login`  | none   | Log in; returns `{ token, account }`. 20 per 15 min per IP    |
| `POST /accounts/logout` | Bearer | End that session                                              |
| `GET /accounts/me`      | Bearer | The logged-in account                                         |
| `GET /accounts/me/stats` | Bearer | The caller's own record: totals over every match, and the latest 50 (a match left and rejoined counts once) |
| `GET /leaderboard?mode=ffa\|teams` | none, or Bearer for one's own place | The best lives of the day (§5d-3; format `shared/leaderboard.ts`) |
| `GET /stats?period=24h\|7d\|30d&hide=name,name` | Bearer `STATS_KEY` | Operator dashboard data (§5e). 503 if `STATS_KEY` is unset; 10 wrong keys per IP per 15 min, then 429 |

CORS for both REST (`main.ts` → `app.enableCors`) and socket.io (`game.gateway.ts` →
`@WebSocketGateway({ cors: ... })`) independently allow-list the same three origins
(`http://localhost:3000`, `https://vynix-kohl.vercel.app`, `https://zentra-io.vercel.app`) with
`credentials: true` — **both configs must be kept in sync**; a `'*'` origin can never be combined
with `credentials: true`, so a new deploy domain needs updating in two places.

---

## 5. Full request lifecycles

### 5a. Find Match → an arena

```
Client                                          Server
──────                                          ──────
useMatchmaking.findMatch: socket.connect()
                                          ──────► GameGateway.handleConnection
                                                    set fallback name, SocketStateService.add
socket.emit('requestMatchmaking', { username, mode })
                                          ──────► GameGateway.handleRequestMatchmaking
                                                    emit 'searchingForMatch'
                                                    RoomsService.findAvailableRoom(mode)
                                                      ├─ room exists → joinSocketToRoom (below)
                                                      └─ none → createRoom, joinSocketToRoom,
                                                           startMatch (regen, potions, mana,
                                                             recording; 'gameStarted' to room),
                                                           BotsService.open → bots are in at once

joinSocketToRoom (per player):
                                          ◄────── MatchmakingService.enrollPlayer
                                                    → PhysicsService.getSpawnPosition (safe, ≥70
                                                      units from other players)
                                                    → PlayersService.setPlayerInRoom
                                                    → PhysicsService.updatePlayerCell (grid)
                                                  socket.join(roomId), BotsService.balance
'spawnPoint', 'roomAssigned',
'gameStarted' (if room already
running), 'roomSnapshot'          ◄──────
router.push('/forest/[roomId]')

Every other player in room       ◄────── 'playerJoined' (spawn position, not (0,0,0))
```

### 5b. Movement tick (at most 20 a second per player, plus slam start and landing: `POSITION_SEND_MS` in TPP.tsx)

```
TPP.tsx (client player controller)
  computes new position/velocity/cameraDirection from input + physics
  socket.emit('updatePositionAndCamera', { position, velocity, cameraDirection, roomId })
                                          ──────► GameGateway.handleUpdatePositionAndCamera
                                                    MovementService.process(...)
                                                      PlayersService.updatePlayerInRoom
                                                      PhysicsService.updatePlayerCell (grid)
                                                      PhysicsService.recordPosition (lag-comp
                                                        history buffer, 400ms window)
                                                    → nearbySocketIds (3×3 grid cells)
'playerMoved' to each nearby id  ◄──────
RemoteOpponents.tsx interpolates
Opponent.tsx dead-reckons/corrects
```

Bots run through the **identical** `MovementService.process` call from `BotsService.tickBot` —
there is no separate bot movement path, which is why bots are subject to the same grid/broadcast
rules (and the same server authority) as real players.

### 5c. A shot, start to finish

```
Gun.tsx: raycast from camera, build { rayOrigin, rayDirection, muzzleOrigin }
  socket.emit('shoot', { userId, shootObject, roomId })
                                          ──────► CombatService.handleShoot(shooter, roomId, shot, server)
                                                    emit 'playerShot' to nearby (tracer VFX only)
                                                    for real shooters: rewind target position via
                                                      PhysicsService.getPositionAt(targetId,
                                                        now - 500ms)  ← lag compensation
                                                    for each other player in room:
                                                      rayIntersectsVerticalCapsule(...)
                                                        → miss? skip
                                                      isPathOccluded(...) — terrain, tree canopy,
                                                        top-canopy crown, trunk cylinder
                                                        → occluded? skip (hill/tree blocked it)
                                                      target invincible? emit 'hitBlocked', skip
                                                      else: -10 health , stamp
                                                        lastHitAt (resets regen clock)
'hit' { rayOrigin, health }      ◄────── (victim only — authoritative health, not client-guessed)
'playerHitReaction'              ◄────── (room — visible hit-react)
'youHit'                          ◄────── (shooter only — crosshair marker)
                                                    health <= 0?
                                                      kill: synchronous, so no double count
                                                        (prevents double-kill on simultaneous hits)
'youDied'                         ◄────── (victim)
'playerDead'                      ◄────── (room — kill feed)
                                                    scheduleRespawn (5s) → new spawn point,
                                                      full health, isDead=false
'spawnPoint', 'playerRespawned'  ◄────── (after 5s)
```

### 5c-1. Potions

Numbers are in `shared/potions.ts`. `PotionsService` owns the boxes, pickups and timed effects; `CombatService` owns all damage.

- **Drops:** `tryKill` reads the victim's level (before the kill resets their streak) and `PotionsService.onDeath` scatters
  health boxes (`HEAL_AMOUNT` 25 each; there are no mana boxes) on the ground there, and clears the dead player's effects and poison. Drops expire after 20 s.
- **Health stacks:** anyone can go past 100 health: a health box is taken at any health, with no cap, and
  counts for its own `amount` (spilled boxes carry one; `PotionBox.amount`, absent = `HEAL_AMOUNT`).
  The stack is just `health` above 100: a direct hit subtracts 100 (times `LEVEL_DAMAGE`, so 300 at level 3), regeneration stops at 100
  and never lowers a stack. `PotionsService` keeps each player's peak health this life (`stacks`, with a life count so a pickup
  still in flight at death leaves nothing for the next life) and on death spills `STACK_SPILL_SHARE` (a quarter) of peak minus 100
  as at most 8 extra boxes, scattered 3 to 12 units out (`spillAmounts` in `shared/potions.ts`). The rest leaves the match.
- **Map potions:** speed, poison and invincibility are placed at random walkable spots; a taken one reappears elsewhere later
  (invincibility also first appears 45 s into the match).
- **Pickup:** every 150 ms, along the path each player moved since the last check, so nobody runs past a box. Coming within
  `POTION_PICKUP_RADIUS` (8) takes it at once; the client then flies it to that player in 0.2 s (`pullBox`). A box is taken before anything is awaited. Health is added with `healIfAlive` (uncapped).
- **Effects:** speed is applied by the client to itself (and by bots on the server). Invincible players are pushed but take no
  damage. A damaging hit from someone with the poison effect poisons the target; a shield-blocked one doesn't. Poison damage
  runs on the regen tick (`CombatService.tickPoison`), goes through shields, and sends the victim `healthRegen` rather than
  `hit`, so there is no impact flash. A poison kill goes to the last poisoner, with no kill-style bonus.

### 5c-2. The two attacks

Every player has both: the fireball (§5c, left click) and the slam (E; `shared/stomp.ts` has its numbers). They spend the
same mana, 5 and 15, but each has its own cooldown. No fireball can be cast from the start of a slam to its landing, and
a raised shield stops both. Bots throw fireballs, and slam whoever is within `BOT_STOMP_RANGE`: leap, land a tick later
and stomp through `StompService` like a player. (Until December 2026 players chose one of two roles, wizard or stomper;
replays from then still carry `role`, and draw the stomper's band.)

- **Distance bonus:** one multiplier for both attacks, `distancePower` (`shared/distancePower.ts`): ×1 plus ×1 per 30 units
  covered, ×4 at most. It multiplies a stomp's damage by the drop, and a fireball's blast radius (on top of the caster's
  level) by the flight. A fireball's damage does not depend on the flight. The server sends its multiplier as `reach`
  in `fireballExploded`.
- **Fireball damage** (`combat/explosion.ts`, times the level's): a direct hit does 100, a kill from full health; anyone else in the blast takes
  splash, 30 at the centre falling steeply (cubed) to 1 at the edge.
- **Kill styles** (`shared/scoring.ts`): a fireball's direct-hit kill earns +100 (`directHit`), a splash kill no bonus. A
  slam's bonus grows with the drop: each multiplier level (×1 to ×4) has its own name and points (`STOMP_STYLES`). Sent
  with the kill in `scored` and `playerDead` and shown by `ScorePopups`.
- **Stomp:** E makes the client send `slam { roomId }` and hop (airborne: hang while E is held, 1.2 s at most),
  then drop straight down. On landing it draws its own shockwave and sends `stomp { roomId }`. The server checks
  cooldown, mana, death and shield, multiplies the damage by the drop between the positions it had at the two
  messages (`distancePower`), sends the room `stomped { id, point, radius, power }` and applies the damage with
  `CombatService.resolveExplosion`: straight-line falloff from the stomper to the edge, larger with streak level,
  through terrain and trunks, blocked by a shield that faces the stomper.

### 5d. The end of an arena

There is no game over. The last real player's visit ends (`endVisit`) → `RoomsService.removeRoom` → `clearRoom` drops
everything kept under the room's number. On the client a run ends with a death, Leave, or a minute away.

### 5d-2. Lives and visits

A **life** runs from a spawn to a death, or to the end of the visit. `Player.score` and `lifeKills` are its own, like the
level, health stack and crown, and are gone with it; `kills`, `deaths`, `assists` and `bestLife` last the visit.

- `CombatService.kill` ends the victim's life. An attack carries the life it was made in (`ShooterIdentity.life`): if that is
  over when it kills, the kill only adds to the visit's totals.
- The crown goes to the best current life with a kill in it. A team's score is the sum of its members' current
  lives, bots and players in their return window included.
- `LivesService` (`server/src/accounts/lives.service.ts`) keeps two tables, for real players only:

| Table | One row per | Holds |
| --- | --- | --- |
| `visits` | stay in an arena | account (NULL for guests), arena (`matchId`), start, end, kills, deaths, assists, best life |
| `lives` | life | visit, mode, player-made room or not, start, end, score, kills, how it ended: killed by a `player` or `bot`, `left`, `timed out`, `server stopped` |

- Saved when it ends. Running ones are also saved every 15 s in one transaction (`GameGateway.checkpoint`) and on
  shutdown; what a crash leaves running is closed as `server stopped` on the next start, as of its last checkpoint.
- Guests' rows have no name and are deleted after 90 days. `match_results` holds matches from before this.

### 5d-3. Best lives

Both are read from `lives`; neither is stored. Only finished lives of accounts in public arenas count: no guests, bots or
player-made rooms.

- **All-time best** (`LivesService.allTimeBest`), over both modes. In the lobby, on the player's stats page, and on the
  death screen when a life beats it: `GameGateway.judgeLife` compares before the life is saved and adds `record` to `youDied`.
- **Daily leaderboard** (`LeaderboardService`, rules at the top of the file): one place per account for its best life of
  the UTC day, a board per mode, 20 places shown plus the caller's own. Kept in memory for 30 s, so a new place can take
  that long to show. A guest whose life would have made it is told on the death screen (`wouldPlace`).

### 5e. Match stats (operator dashboard)

Code: `server/src/stats/` (`StatsService` collects, `stats.queries.ts` aggregates in SQL, `StatsController`
serves, `WireMeter` counts bytes), `client/app/stats/page.tsx` and `client/components/stats/`. The page is
not linked from the lobby and is marked noindex; it asks for the key once, keeps it in `localStorage`
(`Forget key` removes it), and calls `GET /stats` with it as a Bearer header every 30 s. Only the NestJS
server opens the database.

`GameGateway` calls `StatsService` at: `afterInit` (start counting bytes), `startMatch`, `joinSocketToRoom`,
`resumeVisit`, `endVisit` and `clearRoom`. Per-room memory is dropped in `clearRoom` and
keyed by room number, with `roomMeta.matchId` as the permanent id. Each stay is written as it
ends, together with the arena's totals so far, so a server crash loses only the stays going on at that moment. Stats errors are
caught inside the service; without a database it does nothing.

| Table | One row per | Holds |
| --- | --- | --- |
| `stat_matches` | arena that opened | kind (`quick` = public, `custom` = player-made), start, end, length, stays, bytes sent/received (all real players). `planned_ms` and `full_time` are left over from timed matches, always 0 now |
| `stat_stays` | stay (visit) of a real player | guest/account flag, start, end, bytes sent/received |

No names, addresses or socket ids are stored in these tables (replays, §5f, do hold names and socket ids). Definitions:

- **Visit length:** from entering the arena (or the start of a player-made room) until the visit ends. Guests count;
  bots and waiting-room time never do. Coming back within the minute is the same visit.
- **How visits went** (`players.queries.ts`, from the `visits` table): under a minute, at the same time as another real
  player in that arena, and kills and deaths. Only visits that have ended.
- **Hide my visits** (`hide`, usernames) leaves out those accounts' visits and lives, and arenas nobody else played in.
  `stat_stays` doesn't say whose a stay is, so it is matched to a row of `visits` by arena, start and end. Guests can't
  be hidden, and "open now" counts everyone.
- **Life length:** from a spawn to the death or the end of the visit, from the `lives` table (`LivesService.lengths`).
- **Arena length:** from opening to closing. Arenas still open are left out. A waiting room that never starts is not one.
- **Bandwidth:** bytes over real players' sockets during their stays, read from counters at join and at
  leave/end, so the movement path pays nothing. WebSocket: Node's `bytesRead`/`bytesWritten` on the TCP
  socket (frame headers included). Polling: request and response headers plus bodies, once per HTTP request. A
  player who upgrades is counted on both. Not counted: TLS and TCP/IP overhead (the real figure is a few percent
  higher behind nginx), the WebSocket upgrade handshake, a poll still pending at leave. If the counters can't be
  found, bandwidth is stored as NULL rather than a wrong number.

Arenas, visits and lives each belong to the period they ended in; the endpoint also returns the previous
period of the same length, medians, a guest/account split, a public/player-made split, trend bars and the latest arenas.
`live` is the number of arenas open now, their players and the longest time so far, read from memory and never
part of the averages.

### 5c-3. The spawn shield

Whoever spawns (joining, the start of a player-made room, every respawn, coming back in a new body; bots too) can't be
hurt, pushed or poisoned until `SPAWN_SHIELD_MS` after their first own step, and without limit before it. Looking
around, falling and being pushed is no step: the client says when the player steers (`moving`), and the server takes a
move of more than `SPAWN_SHIELD_SLACK` for one regardless. Casting or slamming ends it at once, and bots don't aim at
anyone under it. It lives in `Player.spawnShield`; `CombatService` grants it (`shieldSpawn`), starts its end
(`notePlayerMoved`) and sends `spawnShield`. Numbers: `shared/spawnShield.ts`. Not to be confused with the shield
players raise themselves (`shieldUp`), which it doesn't affect.

### 5c-4. Movement checks

Clients move themselves and report where they are. `MovementGuard` (`server/src/game/movement/movement.guard.ts`)
refuses what the client's own movement can't do: more than the joystick's running speed (times the speed potion),
rising higher above the last footing than a canopy jump, staying in the air too long, leaving the map. Knockback adds
to what is allowed (`CombatService.onPush`), and a pause in the messages lets the moves saved up arrive at once. After a
refusal the player stays where they last were and gets `positionCorrection`. When the server itself moves someone, it
ignores what they sent before hearing of it. Everything set on `Player.position` from outside
`MovementService.moveClient` counts as such a placement: always assign a new vector, never change the old one.
**Changing how fast or high the client can move (`TPP.tsx`) means changing the numbers at the top of that file**; the
load test's bots move like players and report every refused move.

---

### 5f. Replays

`ReplaysService` (`server/src/stats/replays.service.ts`) wraps the socket.io adapter's `broadcast`, so it sees every
event a room is sent and keeps those in `REPLAY_EVENTS`. `MovementService.move` reports positions, sampled every
100 ms. Lines (format: `shared/replay.ts`) go through gzip to a `.gz.part` file every 2 s. An arena has no end, so
every 5 minutes the recording is finished (renamed to `replays/<matchId>.<kind>.<startedAt>.gz`) and a new one begins with
everything that is true at that moment (`GameGateway.replayStart`), so each can be played by itself. They are deleted
after an hour, checked every minute, and the name and date of the file are all that is known about one. Nothing else may
depend on recordings; lives have their own table (§5d-2). Recording trouble drops the piece, never the match. **A new
roomwide event that changes what players see must be added to `REPLAY_EVENTS`, handled in `client/lib/replay.ts`, and, if
it lasts, added to `replayStart` or `standingEvents`.** Raise `REPLAY_VERSION` if old files would play wrongly (e.g. a
new terrain or tree layout: the viewer draws today's map).

`GET /stats` lists them (`recordings`) and `GET /stats/replays/:id` (same key) sends the file as is.
`client/components/replay/` plays it at `/stats/replay/<id>`: `ReplayEngine` owns the clock and feeds the stores and
fireball code the live game uses; seeking rebuilds the state from the start.

---

## 6. Shared code: `shared/treeConstants.ts`

The only file both `client/` and `server/` literally import (not duplicate — actually the same
module on disk, imported by relative path from each). It defines the geometry constants for tree
canopy/trunk colliders (`CANOPY_PLATE_RADIUS`, `TRUNK_COLLIDER_RADIUS`, etc.) so that:

- **Client** (`Tree.tsx`, `TreeColliders` in `TPP.tsx`) uses them to render trees and resolve real
  player movement collision against trunks/canopies.
- **Server** (`PhysicsService.loadCanopies`) uses the exact same constants to build world-space
  canopy ellipsoids and trunk cylinders from `client/public/POS.json` (yes — the server reads a
  file that lives under `client/`, see below) for shot occlusion and bot line-of-sight/pathing.

If a shot passes through what looks like solid tree cover, or a hill occludes shots inconsistently
with how it renders, check that `shared/treeConstants.ts` and the terrain height formula in
`server/src/game/terrain/terrain.service.ts` are still byte-for-byte in sync with their client
counterparts (`Ground.tsx`'s height function) — these are the two places where client rendering
and server authority are required to independently compute the *same* answer, with zero wire sync
between them.

**`server/src/game/physics/physics.service.ts` reads `client/public/POS.json` directly off disk**
at startup (tries three candidate relative paths to survive both `ts-node` dev runs and a built
`dist/` deploy). This is a real cross-package filesystem dependency, not just a shared-types
import — if `client/public/POS.json` doesn't exist or moves, server-side tree occlusion silently
stops working (a startup warning logs why, nothing else breaks).

---

## 7. Data stores

| Store                                                                     | What lives there                                                                                                                                                                                                                                     | Lifetime                                                                                                    | Written/read by                                                          |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **Server memory** | `RoomsService.rooms` (kind, match id, start; host and visibility for player-made rooms), `PlayersService.rooms` (position/health/kills/deaths/etc, bots included), plus what each combat service keeps per player | Per match, forgotten by `RoomsService.removeRoom`. Logged-in players' results so far go to SQLite every 15 s and on shutdown, so a crash loses little | Synchronous services, live objects |
| **SQLite** | `accounts`, `sessions`, `match_results`, `friendships`, `stat_matches`, `stat_stays` (§5e) | Permanent; file at `ACCOUNTS_DB` (`/var/lib/vynix/accounts.sqlite` on the VPS, `server/data/accounts.sqlite` in dev) | `AccountsService` |
| **In-process memory (server)**                                      | Spatial proximity grid (`PhysicsService.grid`), per-socket position history for lag comp (`positionHistory`), tree canopy/trunk obstacle lists, bot FSM state (`BotsService.botStates`/`botTargets`), regen/bot tick `setInterval` handles | Until process restart —**none of this survives a restart or works across multiple server instances** | `PhysicsService`, `BotsService`, `CombatService`                   |
| **`client/public/POS.json`**                                      | Baked vegetation placement (tree positions/rotations/scale) generated at build/content time                                                                                                                                                          | Static asset                                                                                                | Client renders from it; server reads it directly for occlusion (see §6) |

**The in-memory grid is the load-bearing scaling limit of this whole architecture**: `PhysicsService`'s
spatial grid and lag-compensation history are plain JS `Map`s inside one Node process.
Running more than one `server-nest` instance (for horizontal scaling) would silently break
proximity broadcasts and hit detection for players split across instances — there's no
cross-instance sync for this state. The players are in memory too (`PlayersService`).

---

## 8. Bots — how they fit into the real-time loop

Bots are not a separate simulation bolted on the side — they are ordinary `Player{ isBot: true }`
`Player` records with **no socket and no `SocketStateService` entry**, driven by a per-room
`setInterval` (`BotsService`, 250ms tick) that calls the same `MovementService.move`,
`FireballService.castFireball`, `StompService.startSlam`/`stomp` and `ManaService` a real client's
socket events end up in. So bots are bound by the same cooldowns, mana and drop measurement as real
players. Movement is the exception the server takes on trust from everyone, so `bots/bots.air.ts`
moves a bot with a player's own physics (walking, jumping up cliffs, leaping and falling).

Each bot runs an independent 4-state FSM (`ROAMING` → `HUNTING` → `ENGAGED`, and `RECOVERING` when
hurt), with per-bot randomized traits (move speed, engagement radius, reaction delay, fire cooldown,
aim error, how keen it is on slamming from height) seeded at spawn so a room of bots doesn't
move/fire/retarget in lockstep.
Full behavioral detail is in `server/MODULE_MAP.md`'s `BotsService` section — the point for this
doc is: **from the client's perspective, a bot is indistinguishable from a real player** (same
events, same payload shapes, `BOT_ID_PREFIX` even renders as `Guest_` in production) — there is no
bot-specific code anywhere in `client/`.

---

## 9. Known architectural gaps (worth knowing before you build on top of these)

- **No horizontal scaling.** §7 — the spatial grid, position history, and bot state are all
  single-process memory. Scaling past one server instance needs this moved to a shared
  store first.
- **Arenas don't survive a restart.** Lives and visits are saved (§5d-2), but the arena, its bots and boxes are memory only:
  after a restart the client finds another one.
- **Real players' movement is checked, not simulated** (§5c-4). A modified client can still run at the joystick's
  speed on a keyboard, walk through trees and rocks, and hang in the air for some seconds.
- **No matchmaking skill/region logic.** `RoomsService.findAvailableRoom` returns the busiest arena with a free seat.
- **Shot-diagnostics tooling exists but is disabled by default** (`CombatService`,
  `PhysicsService.describeOcclusion`) — a per-shot JSONL tracer, commented out because it costs a
  synchronous disk write per shot. It's the fastest path to re-diagnosing a hit-detection
  regression; see the inline comments in `combat.service.ts` for how to re-enable it.
- **`GameLoggerService` is dead code** — defined, never injected anywhere.

---

## 9b. Client-only systems (never touch the server — no event, no packet)

These are real gameplay systems that live entirely in `client/`, verified by reading
`TPP.tsx`/`Gun.tsx`/`Opponent.tsx` directly — they don't appear in §4's event table because they
generate no network traffic at all. Listed so nothing is missing from this map.

- **Local movement collision & rebound** (`TPP.tsx`) — a depth-based, multi-pass (5 passes)
  contact resolver against the scene's `obstacles` array (trees, rocks, terrain), fully
  client-side. A domed canopy top is walkable (upward-facing normal → grounded, no braking); a
  wall-like contact slides along the tangential component; a genuine head-on hit into a tree trunk
  (`object.name === 'tree'`, closing speed > `TRUNK_REBOUND_MIN_SPEED`) triggers a hard rebound +
  `INPUT_BLOCK_DURATION` (0.4s) input lock + `hitWood` sound. None of this is validated or
  mirrored server-side beyond the equivalent trunk/canopy math `PhysicsService` uses for
  *occlusion* (§5c) — a determined client could walk through walls without the server ever
  knowing, since the server only cares whether a reported position is a valid shot origin, not
  whether it was reachable by legal movement.
- **Grenades** (`Fireball.tsx`/`Explosion.tsx`, spawned from `TPP.tsx`'s `handleFireballShoot`,
  bound to the grenade key) — purely a client-local visual/physics prop with a 5s cooldown
  (`grenadeCoolDownRef`). **No socket event exists for it at all** — it is not visible to other
  players, does not damage anyone, and the server has no concept of it. Don't assume grenade
  damage/visibility works multiplayer-wide; it currently doesn't.
- **Sniper scope / FOV zoom** (`TPP.tsx`) — right-mouse-held ADS narrows the camera's FOV through
  discrete stops (`lib/scope.ts`'s `ZOOM_LEVELS`), scroll-adjustable while scoped. This also thins
  scene fog density and scales mouse sensitivity down with magnification. Entirely a camera/HUD
  effect — the aim ray Gun.tsx fires is always `camera.getWorldDirection()`, so FOV change doesn't
  affect where a shot actually goes, and none of it is sent to or known by the server.
- **Camera pivot / aim-ray coupling** (`TPP.tsx`) — third-person "boom" camera orbits a pivot at
  `smoothedHead + cameraHeight`, with `forward` built directly from mouse angles (not
  `lookAt(player)`), specifically so the camera's forward axis, the on-screen crosshair, and the
  ray `Gun.tsx` sends to the server as `shootObject.rayOrigin`/`rayDirection` are always the exact
  same vector. The in-code comments flag this was previously broken (camera aimed *at* the player,
  which put ~26.6° of unintended downward pitch into every "level" shot) — if shots ever start
  visibly diverging from the crosshair again, this coupling is the first thing to check.
- **Opponent dead reckoning** (`Opponent.tsx`) — a remote player is never snapped directly to
  server positions. It continuously self-integrates its last known velocity every frame, and each
  new `playerMoved` snapshot only nudges (`CORRECTION_RATE = 6`/sec lerp) the extrapolated position
  toward the fresh server truth, so motion reads as continuous regardless of the ~jittery
  broadcast tick. Past `MAX_DEAD_RECKON_MS` (600ms) since the last packet, extrapolation is capped
  so a lagging opponent holds position instead of drifting away indefinitely. Real players are
  culled from rendering entirely past 40 units from the local player (`setVisible` distance check)
  — a client-side draw-distance optimization, unrelated to the server's proximity grid, which
  governs *network* fan-out (§7) rather than what gets drawn.
- **Local vs. shared player radius** — `TPP.tsx` uses its own `PLAYER_COLLISION_RADIUS = 1.2` for
  local movement collision, deliberately distinct from the shared `PLAYER_RADIUS = 1`
  (`types/types.ts`, mirrored server-side in `players.types.ts`) that shot detection and opponent
  rendering use — a slightly fatter local capsule avoids visual clipping into geometry. If you're
  chasing a "shots feel like they should hit but don't near obstacles" bug, don't conflate these
  two constants.
- **Players never block each other** (`Opponent.tsx`, explicit comment in source) — opponents are
  deliberately *not* registered in the shared `obstacles` array `Gun.tsx`/`TPP.tsx` raycast/collide
  against, so players walk through each other freely and shooting a player produces no local
  impact-particle VFX (those only fire on a raycast hit against `obstacles`). This has zero effect
  on actual hit registration, which is entirely server-side sphere/capsule intersection
  (`CombatService.handleShoot`) — a client never raycasts against other players for damage
  purposes, only for the cosmetic impact-spark decision.
