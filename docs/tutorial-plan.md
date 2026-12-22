# Plan: tutorial level (client only)

## Agreed with the user

- New players can play a tutorial level that teaches the controls and every core mechanic.
- It runs entirely in the client: no room, no matchmaking, no server connection needed, nothing saved to stats, replays or accounts.
- It includes a climb from the low ground up a cliff onto a table land, pressing Space several times. No boxes or platforms.

## Smaller decisions (change any of these)

- Its own page, `/tutorial`, opened from a Tutorial button that is always in the menu.
- First-time visitors get a "Play tutorial" prompt they can dismiss. Finished or dismissed is remembered in localStorage (`zentra.tutorial`), tolerating blocked storage.
- "Stomp damage over time" is taken as damage growing with drop height. There is no lingering stomp damage in the game and none is added.
- The climb comes just before the high slam, so the height is used at once.
- The player can't drop below 1 health before the final fight. In the final fight, dying restarts that lesson.
- Every lesson has Skip lesson, and Exit is always available.

## Lessons

Numbers shown to the player must come from `shared/`, never be typed into the text.

| # | Lesson | Done when | Teaches |
|---|---|---|---|
| 1 | Move | Looked around, reached a marker, jumped | Controls, with touch wording on touch devices |
| 2 | Direct hit | 2 dummies killed by direct hits | A direct hit kills from full health; casting costs mana |
| 3 | Splash | A dummy damaged by splash only, once near and once from far | Splash fades from the centre; a longer flight widens the blast |
| 4 | Shield | 3 shots blocked from a shooting dummy | Covers the front only, no casting while up, blocks earn mana (start with mana partly spent) |
| 5 | Potions | Health, speed, poison and invincibility each taken and used | Start hurt for health; poison ticks on a dummy that survives the hit; invincible under live fire |
| 6 | Stomp | One slam hits 3 dummies at different distances | More damage up close, falling to the edge; show each number |
| 7 | Climb | Reached the high area | Pressing Space again and again to get up, jump by jump |
| 8 | High slam | A slam from the high area hits dummies below with a clearly higher multiplier | Drop height multiplies damage; a health box takes health past 100 (either role) |
| 9 | Levels | Level 2, then level 3 reached | Kills without dying raise damage (3x for a level 3 wizard), blast size and healing; dying resets to level 1 |
| 10 | Final fight | Easy scripted opponent beaten as wizard or stomper (player picks) | Ends on a screen with Find Match and Replay tutorial |

## How it is built

- The match screen sends actions through `client/lib/arenaEmit.ts` and reacts to socket events in `client/hooks/useArenaSocket.ts`. In the tutorial a local simulation takes those actions and delivers the same events with the same payloads, so movement, fireballs, effects and HUD are reused rather than copied. Other direct uses of `socket` in the match components must be covered too.
- Normal matches must behave exactly as before. Leaving the tutorial by any route restores the real socket path, input state and the remembered role.
- The simulation is plain TypeScript without React or three.js scene objects, with an injectable clock, so it can be tested.
- Direct-hit and splash damage and knockback (`server/src/game/combat/explosion.ts`) and the shield angle check (`shieldBlocks` in `combat.service.ts`) move to `shared/`, self-contained. The server imports them from there and behaves the same. This is the only server change.
- Lessons are data: text, setup, goal check. Adding or reordering one must not touch the simulation.
- The level uses the existing forest terrain and trees at fixed, checked places. The climb is a natural cliff, about 27 units high, with the real movement physics.

## Checks

- Server unit tests, both type checks and the client production build pass.
- Tests for the simulation: direct hit, near and far splash, shield front and back, block mana, each potion, poison ticks, stomp falloff and drop multiplier, stacking past 100, levels up and reset, health floor.
- Every lesson can be finished by playing it, and by Skip.
- A normal quick match still starts and plays after leaving the tutorial.
