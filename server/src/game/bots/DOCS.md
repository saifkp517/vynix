# Bot execution flow — visual doc

https://claude.ai/code/artifact/6fde3dda-f9a5-4971-b1cb-2a781c1da512

Traces how `bots.service.ts` ticks a room and decides each bot's targeting, movement, aim, and fire, tick by tick, with numbers pulled from `bots.constants.ts`.

## Skills (same rules as players)

All of these go through the ordinary services; nothing is special-cased. Constants live at the top of `bots.service.ts`.

- **Shield** (`updateShield`, `CombatService.setShield`): raised when an enemy (player or bot) within 60 units has line of sight and its crosshair is within ~25 degrees of the bot. Chance per bot tick: 15% when within 35 units, 5% farther, 50% while fleeing/healing, certain when the bot cannot afford two fireballs (blocking earns mana). Held 0.5-2s (1.5-3s when out of mana), then a 1.5-4s cooldown (0.5s when out of mana). Dropped early, after a 0.5s minimum, when the threat is gone or the bot is ready to cast (shielded players can't cast, so a shielded bot holds fire). While up, the bot faces the threat (the blocking arc follows `cameraDirection`), also while running away. A stun drops it server-side; stunned bots return early and never raise it.
- **Stun traps** (`maybeDropTrap`, `TrapsService.place`): one drop at most every 15-25s per bot (first one 8-20s after spawn). While fleeing with an enemy within 45 units (the chaser runs into it), or on patrol with a 10% chance per tick when within 14 units of a flask and with 25 mana to spare. `place` charges the mana and replaces the bot's previous trap.
- **Mana**: below 20 mana a roaming bot heads for a mana flask up to 50 units away (20 normally), and a bot in a duel walks to one within 30 units instead of standing still.
