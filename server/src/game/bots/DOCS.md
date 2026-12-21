# Bot execution flow — visual doc

https://claude.ai/code/artifact/6fde3dda-f9a5-4971-b1cb-2a781c1da512

Traces how `bots.service.ts` ticks a room and decides each bot's targeting, movement, aim, and fire, tick by tick, with numbers pulled from `bots.constants.ts`.

## Skills (same rules as players)

All of these go through the ordinary services; nothing is special-cased. Constants live at the top of `bots.service.ts`.

- **Shield** (`updateShield`, `CombatService.setShield`): raised when an enemy (player or bot) within 60 units has line of sight and its crosshair is within ~25 degrees of the bot. Chance per bot tick: 15% when within 35 units, 5% farther, certain when the bot cannot afford two fireballs (blocking earns mana). Held 0.5-2s (1.5-3s when out of mana), then a 1.5-4s cooldown (0.5s when out of mana). Dropped early, after a 0.5s minimum, when the threat is gone or the bot is ready to cast (shielded players can't cast, so a shielded bot holds fire). While up, the bot faces the threat (the blocking arc follows `cameraDirection`).
- **Potions** (rules in `shared/potions.ts`, pickup in `PotionsService`): a roaming bot detours up to 20 units for a speed, poison or invincibility box, for health below 80 and for mana when not full. Below 20 mana it heads for a mana box up to 50 units away, and a bot in a duel walks to one within 30 units instead of standing still. A retreating bot doesn't seek boxes, but takes what it runs over. The effects work on bots as on players.
- **Low health** (`updateRecovering`, `tickRecovery`; constants `BOT_FIGHT_HEALTH`... in `bots.constants.ts`): bots heal by the player rules (`CombatService.tickRegen`: 10 s after the last hit, then 10 hp/s, whatever they are doing). At or below 50 health a bot is RECOVERING and stops fighting. With an enemy within 40 units it raises its shield facing the closest one (re-aimed each tick, kept up until nobody is within 50) and backs away from it at full speed; with an enemy within 50 it just sprints away; farther than that it keeps walking calmly (half speed) away from everyone within 150 units, or wanders. "Away" is recomputed every tick from everyone near (closer pushes harder) and is bent off the mountain wall. From 55 health up, a recovering bot fights anyone within 40 units it can see (without chasing), and back under 50 it retreats again. At 80 it goes back to roaming and hunting. None of this depends on `BOT_VENGEANCE_RATE`.
