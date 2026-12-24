# Plan: player teams

**Start only when the potions work is finished and checked.** Both change `combat.service.ts`, `bots.service.ts`, `Opponent.tsx`, `useArenaSocket.ts` and the replay files. Line numbers may have moved by then.

## Agreed with the user

- Two teams, up to 10 players each.
- Custom rooms first: the host picks "Free for all" or "Teams". Quick Match stays free for all.
- The team with the most points when time runs out wins.
- Teammates cannot hurt each other.
- Enemies keep the red, nameless health bar. Teammates get a green one with their name.

## Smaller decisions (change any of these)

- The teams are called **Blue** and **Orange**. These names appear in the lobby and on scores only; in the match, colour means friend or enemy, and everyone keeps the same ball.
- Each new arrival in the waiting room is put on the smaller team. Anyone can switch in the waiting room if the other side has room. Teams lock when the match starts.
- The host can start with at least one player on each side. Uneven sides are allowed, with a warning.
- Someone who joins mid-match goes to the smaller team; on a tie, to the losing one.
- Points stay with the team when the player who earned them leaves.
- If a whole side leaves, the match continues so others can join. No early finish.
- An equal score is a draw.
- Fireballs pass through teammates and hit what is behind them. Blasts neither damage nor push teammates; you can still push yourself.
- Crown, streak levels, kill styles and kill points are unchanged and stay individual.
- Potions are first come, first served, for both teams.

## Steps

Each step leaves free for all working exactly as before.

### 1. Team on each player

- New `shared/teams.ts`: `Team = 'blue' | 'orange'`, the mode, team size, and `sameTeam(a, b)`, which is false unless both have a team.
- `team?` on the server `Player`, copied everywhere `role` is: `players.types.ts`, `players.service.ts`, `enrollPlayer`, the `playerJoined` broadcast in `game.gateway.ts`, and the replay's first lines in `replays.service.ts`. On the client: `useRoomStore`, `useMatchmaking` (it copies fields one by one) and `useArenaSocket`.
- The mode goes in `CustomRoomOptions` / `RoomMeta` (`rooms.service.ts`) and in `RoomInfo`, which is written out in both `game.gateway.ts` and `client/lib/lobby.ts`.

### 2. No friendly fire

- `CombatService.resolveExplosion` skips teammates of the caster. This covers fireballs and stomps at once. Pass the caster's team in with the caster: they may have left while the fireball was in the air.
- `FireballService` skips teammates in its direct-hit test.
- Poison needs no rule of its own if it only starts from a damaging hit; test it.

### 3. Lobby

- `CreateRoomDialog`: a "Mode" choice. `rooms:create` checks it like the other options.
- New `rooms:setTeam` request in `rooms.gateway.ts`, inside `rooms.exclusive` so two people cannot take the last place. It refuses a full side and a match that has started, then tells the room with a new `teamChanged` event.
- `WaitingRoom`: two columns with a "Join Blue" / "Join Orange" button. Usable by touch and keyboard.
- `rooms:start` refuses an empty side and says why.
- The public room list shows the mode.

### 4. Friend or enemy at a glance

- `Opponent.tsx`: green bar and name for teammates. The name must not cover the bar at a distance.
- `RadarUI`: green dots for teammates. The crown's gold still wins.
- `aimAssist.ts`: `consider` skips teammates, or touch players are pulled towards friends.
- `castFireball.ts`: check that its aim ray also ignores teammates, to match the server.

### 5. Spawning

- `getSpawnPosition` (`physics.service.ts`) gets the player's team. Among spots at least 70 units from enemies, prefer one near a living teammate. Fall back to the current rule.
- First spawn: the two teams start on opposite sides of the map. Players in a waiting room are placed when they join, before teams are final, so place them again when the match starts.
- **Respawns are really decided by the client.** The server picks a spot, but `TPP.tsx` ("respawn logic") then picks its own, 100 to 200 units from other players, counting everyone as a threat. Changing only the server would do nothing for real players. Make the client use the server's spot in both modes, keeping free-for-all distances as they are now.

### 6. Scores and ending

- The server keeps a total per team and sends `teamScores` when it changes and to anyone joining. **Do not add up the players' scores:** a leaver's record is deleted, so the total would drop.
- Totals change in `tryKill`, where kill and assist points are given, and are cleared in `stopRoom`.
- HUD: both totals next to the timer, yours marked. It must fit on a phone.
- `Scoreboard` and `GameOverScreen`: grouped by team, with "Your team won", "Your team lost" or "Draw". `gameOver` carries the final totals, because the client disconnects right after it.

### 7. Replays

- Add `teamScores` to `REPLAY_EVENTS`; read `team` from `playerJoined`. The viewer has no "own side", so show Blue and Orange as colours there. Older recordings must still open.

### Later, not part of this

Teams in Quick Match, with bots filling both sides. `bots.service.ts` then needs to skip teammates in both places it picks a target and when it decides to raise its shield. Also later: balancing roles, and friends staying on the same side.

## Checks before it is done

- Server tests: teammates unharmed by fireball, stomp and poison; a fireball passes through a teammate; a caster who left mid-flight; free for all unchanged; full side refused; two people taking the last place; locked after start; late joiner placement; team total kept after a leaver; draw; spawn distances.
- All server tests pass, both type checks are clean, and the production client build works.
- A real match with at least three browser tabs (two against one), plus one free-for-all room and one Quick Match to see nothing changed.
- `ARCHITECTURE.md`, `client/ARCHITECTURE.md` and `PRODUCT.md` updated.
