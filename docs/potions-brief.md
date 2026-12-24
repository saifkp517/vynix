# Brief: potions

Browser arena game: Next.js / React Three Fiber client (`client/`), NestJS + socket.io + Redis server (`server/`), rules both sides use in `shared/`. The server decides everything in combat; the client predicts its own movement.

**A potion system already exists but is switched off** (`POTION_SPOT_COUNT = 0`). Change it; do not build a second one. Paths and names below were checked at commit 3384e9d.

## What the user wants

| Potion | Colour | Comes from | Effect |
|---|---|---|---|
| Health | green | kill drop | restores HP |
| Mana | blue | kill drop | restores mana |
| Speed | yellow | map spawn | faster movement for 10 s |
| Poison | purple | map spawn | for 10 s, your attacks poison opponents |
| Invincibility | red | map spawn | immune to all damage for 10 s |

- A dying player breaks into several health and mana boxes. The higher the **victim's** level, the more boxes.
- Map potions are fairly rare, invincibility the rarest.
- Looks: plain hovering square boxes, like the yellow one in `player/Loot.tsx`. "Don't make it fancy, we don't wanna waste gpu on potions."

## Starting numbers

The user didn't give these. Keep them as named constants in `shared/potions.ts` so they are easy to tune.

- Health box +10 HP, mana box +10 mana.
- Boxes per death: level 1: 2 health + 2 mana; level 2: 3 + 3; level 3: 5 + 5. Uncollected boxes vanish after 20 s.
- On the map at once: 3 speed, 2 poison, 1 invincibility. After pickup, one of the same type appears at a **new** random spot: speed 30 s, poison 45 s, invincibility 90 s. Invincibility also starts the match absent and first appears after 90 s.
- Speed ×1.4 (the existing haste value).
- Poison: a damaging hit poisons the victim for 5 s at 4 HP per second. Another hit restarts the 5 s; it does not stack.

## Decisions

- Health and mana boxes are left on the ground by a player who is already full.
- A blast stopped by a shield does not poison. Poison already in someone ignores their shield.
- A poison kill goes to whoever poisoned the victim last, with no kill-style bonus (`style: null`). It counts for assists, streaks and drops like any kill, even if the poisoner is dead by then.
- Invincible players take no damage from fireballs, stomps or poison and cannot be newly poisoned. Knockback still applies.
- Dying clears all of that player's effects and any poison on them.
- Bots collect and use all five by the same rules.

## Server

- `shared/potions.ts`: types become `heal`, `mana`, `speed`, `poison`, `invincible`. Remove the volatile flask completely, including `volatileBlast` and its constants in `combat.service.ts`, and the client code only it uses. `resolveExplosion`'s `ignoreShields` goes with it; keep `radiusScale` and `damageScale`, which stomps use.
- `server/src/game/combat/potions.service.ts` owns boxes, pickups and effects. Give boxes ids that are unique within the room, since they now come and go.
- `server/src/game/combat/combat.service.ts` owns damage. It already depends on `PotionsService`, so do not make `PotionsService` depend on it: keep poison state in either one, but apply poison damage and kills from `CombatService` through `tryKill`.
- Start and stop any new timer with the room (`startRegen`/`stopRoom` show the pattern).

Traps:

1. **Victim level.** `tryKill` calls `recordKill`, which resets the victim's streak, before `potionsService.onDeath`. Read `levelOf(playerId)` before that, or every death drops the level 1 amount.
2. **Drop position.** Players die in mid-air (stompers especially). Put boxes on the ground with `terrainHeight`, spread a few units apart, and out of trunks with `physicsService.resolveGroundObstacles`. The `player` passed to `tryKill` is typed with only `username`; widen it.
3. **Double pickup.** Ticks are async on a `setInterval` and can overlap. Mark a box taken synchronously, before the first `await`, as `drink` does now.
4. **Healing.** `apply('heal')` writes `player.health + amount` from an old read, so it can undo a hit or revive the dead. Use `redisService.healIfAlive`, as `tickRegen` does; several boxes picked up at once must add up.
5. **Teardown.** `tick` returns early when no box is available. Do not hang poison or box expiry off that path.
6. **Leaving players.** Drop poison dealt by and on a player in `forgetPlayer`. Otherwise a kill credited to someone who left runs `hincrby` on a deleted key and creates a ghost player in Redis.
7. **Poison ticks** must set `lastHitAt` and call `manaService.noteHit` like other hits, and send `playerHealthChanged` to the room. The victim's own HUD ignores that event: it takes health from `hit` or `healthRegen`. `hit` also sets off the impact burst and screen flash, so use `healthRegen` for poison ticks.
8. **Missed pickups.** Pickup is checked every 150 ms within 3 units, and a boosted touch player covers about 7.5 units in that time. Check the path between ticks (or tick faster) so nobody runs through a box. Keep the height check, so flying far overhead does not collect.

Bots (`bots/bots.service.ts`): `nearestSpot` already steers them to heal and mana. Add the three map types to what a roaming bot wants. `speedMultiplier` is already applied in `moveOnTerrain`. Update `bots/DOCS.md`.

## Client

- `client/lib/potions.ts`: store and `potionSpeedMultiplier`. `TPP.tsx` already multiplies its speed by it, and the server does not check speed, so the boost needs no further movement work.
- `client/hooks/useArenaSocket.ts`: potion events. Boxes are now added and removed mid-match, so add events for that (one event can carry all of a death's boxes). `handlePotionsSnapshot` skips empty lists; an empty list must now clear.
- Replace `potions/PotionFlasks.tsx` with boxes. One `InstancedMesh`, or one shared box geometry and one shared unlit `MeshBasicMaterial` per colour. Bob and spin only. No `pointLight` (Loot has one per box), no glow shells, no transparency, no per-box material clones (the current disc does this).
- `potions/PotionAura.tsx`: make the effects cheap too. Replace the 10-sphere haste trail and pulsing glow with one simple coloured ring or shell per active effect, visible on opponents as well. Players must be able to see that someone is invincible. A poisoned victim needs a small purple cue.
- HUD: a small line per active effect with its colour, name and seconds left. Update once a second, not every frame.
- Remove the yellow box at the map centre (`EnhancedLoot` in `ground/Ground.tsx`): it does nothing and would look like a speed potion. **'Loot' is registered with the component loading tracker**; remove it from the list near line 243 of `Ground.tsx` too, or the loading screen may never finish. Then delete `Loot.tsx` if unused.

## Replays

Matches are recorded and played back. Add new roomwide events to `REPLAY_EVENTS` in `shared/replay.ts`, handle them in `applyEvent` in `client/lib/replay.ts`, and update the effect names in `client/components/replay/engine.ts`, which lists haste and volatile by hand. Existing recordings must still open: ignore unknown effect names and keep handling `potionRespawned`.

## Done means

- Server tests cover: drop counts at all three levels; one box, two players, one pickup; heal cap, two heals at once, and no heal for the dead; full players leaving boxes; box expiry and respawn; poison damage, refresh, kill credit and a poisoner who left; shield block does not poison; invincibility against fireball, stomp and poison; effects cleared on death.
- `npm --prefix server test` passes (155 tests passed before this work), and `npx tsc --noEmit` is clean in `server/` and `client/`.
- Checked in a real match against bots, using the `server` and `client` entries in `.claude/launch.json`: a kill drops boxes, each type can be picked up and works, the HUD counts down, no console errors. Start a new match after editing client files: hot reload wipes opponents from a running one.
- `ARCHITECTURE.md`, `client/ARCHITECTURE.md` and `PRODUCT.md` updated where they mention any of this.
- Do not commit, push or change unrelated code. `.claude/launch.json` and `.claude/worktrees/` stay untracked. Finish by reporting what was tested and what was not.
