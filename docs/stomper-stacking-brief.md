# Brief: stompers stack health

Browser arena game: Next.js / React Three Fiber client (`client/`), NestJS + socket.io + Redis server (`server/`), rules both sides use in `shared/`. The server decides everything in combat.

## Before you start

- This builds on work in `/data/vynix` that may not be committed yet: direct hits do 100 (`DIRECT_HIT_DAMAGE` in `server/src/game/combat/explosion.ts`), a magnet-like pickup with radius 8, glowing boxes, poison numbers. **If `DIRECT_HIT_DAMAGE` is not 100 in your checkout, stop and say so**: you are on an old copy.
- Another session may be editing the same files. Run `git status` and read each file right before you change it. Never stash, reset, switch branches or undo changes you did not make.
- Names below were checked on 2026-12-22. Search for them rather than trusting positions in a file.

## What the user wants

Agar.io style: players who last get stronger. After discussion, that growth belongs to **stompers only**, because fighting up close exposes them to direct hits.

| | Wizard | Stomper |
|---|---|---|
| Health | 100 at most | 100 plus a stack, **no cap** |
| Health box | heals up to 100; left on the ground when full (as now) | always taken, always adds its full amount |
| Direct hit | kills | takes 100, one bar; kills when that is all they have |

- A stomper's stack shows as extra bars above the normal health bar, one per 100.
- When a stomper dies, part of their stack spills over the battlefield as health boxes. Not all of it: the user doesn't want health boxes to become abundant.
- Mana boxes are removed. Mana itself stays: it refills by itself and from shield blocks.

## Decisions

- **One number.** The stack is just `health` above 100. No second field, and no special case in damage: a direct hit already subtracts 100. Streak damage multipliers still apply (a level 3 direct hit does 140).
- **Regeneration still stops at 100.** Anything above comes only from boxes.
- **What spills.** Damage uses up the stack before anyone can die, so at death health is 0 and there is nothing left to read. Spill **a quarter of the highest stack they had in this life** (peak health minus 100), so most collected health leaves the match for good. Keep the peak in memory in `PotionsService`; reset it on death.
- The spill comes on top of the normal drop.
- Out of scope: stomper speed, the charge skill, stack drain, body growth, bot aim, mana costs, any other damage number.

## Starting numbers

Named constants in `shared/potions.ts`.

- `HEAL_AMOUNT`: 25 (was 10), for both roles.
- Normal drop: 2 / 3 / 5 health boxes by victim level, as now, with no mana boxes beside them.
- `STACK_SPILL_SHARE`: 0.25. The spill is `floor(peak stack * 0.25)` health: a peak of 500 extra spills 125, in 5 boxes. Nothing spills if that is 0.
- At most 8 boxes, together worth exactly the spill. Use `min(8, ceil(spill / 25))` boxes and split the amount evenly in whole numbers, with the remainder spread over the first ones.
- Spilled boxes scatter wider than a normal drop: 3 to 12 units. They vanish after 20 s like other drops.

## Server

- `shared/potions.ts`: remove `'mana'` from `PotionType` and `MANA_POTION_AMOUNT`. Add an optional `amount` to `PotionBox` for spilled boxes; without it a box is worth `HEAL_AMOUNT`. Correct the header comments.
- `combat/potions.service.ts`:
  - `take`: a stomper takes heal boxes at any health, with no maximum passed to `healIfAlive` (use a very large number, since the Redis script needs one). Wizards keep the limit of 100 and the "already full" check. Use the box's own amount. Record the peak from the health that `healIfAlive` returns.
  - `drop` / `onDeath`: add the spill. Read the peak before clearing it.
  - `boxesIn` copies fields one by one: include `amount`, or late joiners lose it.
  - Clear the peak in `forgetPlayer` and `stopRoom` as well.
- `combat/combat.service.ts`: regeneration skips anyone at 100 or more, which is already right for a stacked stomper. Check it and cover it with a test.
- `bots/bots.service.ts`: remove everything about mana boxes (`BOT_MANA_*`, the `lowMana` detours). Stomper bots want heal boxes at any health; wizard bots still only below 80.

## Client

- **Everyone's floating bar** (`opponents/Opponent.tsx`): pips above the bar, one per 100 extra, in the bar's colour. The bar itself shows the current hundred. Agree these cases and put the maths in one tested function in `shared/`:

  | Health | Bar | Pips |
  |---|---|---|
  | 60 | 60% | 0 |
  | 100 | full | 0 |
  | 150 | 50% | 1 |
  | 200 | full | 1 |
  | 600 | full | 5 |

  Above 5 pips, show one pip and "x7" instead of a row. Everyone sees them: enemies need to know who is loaded.
- **Our own HUD** (`gameInfo/GameInfo.tsx`): the same pips above the health bar, with the total as the number. The number's box is `w-7`; give it room for four digits without moving the mana row. Low-health colours and the red vignette depend on total health, so a stacked stomper is never shown as low.
- **`gameInfo/Scoreboard.tsx`** draws health as a percentage with no upper limit: keep the bar inside its box.
- **`potions/PotionBoxes.tsx`**: draw boxes with a bigger `amount` larger (up to about 1.8 times). Stay with the existing instanced meshes: no new meshes, lights or draw calls. Potions must stay cheap.
- **`replay/ReplayWizard.tsx`**: same pips.
- Update the lobby tips in `app/page.tsx` for stackable health.

## Traps

1. **Late joiners.** `Opponent` starts its health at 100 and only learns more from the next `playerHealthChanged`, so someone joining late would see a loaded stomper as normal. The real value is in `roomSnapshot`, but the store's copy is not kept up to date afterwards. Fix this so a late joiner, or an opponent that mounts again, shows the right health.
2. **Old recordings** contain `mana` boxes. They must still open and play: ignore unknown box types instead of reading an undefined colour.
3. **Overlapping pickups.** A box must still be marked as taken before the first `await`, and be put back if `healIfAlive` returns -1.
4. **Peak and death racing.** A pickup that finishes while its player is dying must not leave a peak behind for their next life.
5. **Test harnesses** make players without a role. Treat a missing role as wizard.
6. **Box capacity.** `PotionBoxes` holds 256 at once. Check the worst case with 20 players and spills.

## Done means

- New server tests cover: a stomper stacks past 100 and a wizard does not; two boxes picked up at once add up; a direct hit on a stomper at 300 leaves 200; one at 100 kills; a full wizard leaves the box; regeneration never adds above 100 and never lowers a stack; the spill is a quarter of the peak even when the stack was worn down first; at most 8 boxes, adding up exactly; the peak resets after death and between rooms; no mana boxes drop; the bar maths in the table above.
- `npm --prefix server test` passes, and `npx tsc --noEmit` is clean in both `server/` and `client/`. Report how many tests passed before and after.
- Checked in a real match against bots with the `server` and `client` entries in `.claude/launch.json` (reuse them if they are already running): play a stomper, stack past 100, see the pips on the HUD, take a direct hit, die and see the spill. Check a phone-sized screen too. No new console errors. Saving client files mid-match can break a running match, so start a new one after editing.
- `ARCHITECTURE.md`, `client/ARCHITECTURE.md`, `PRODUCT.md` and `server/src/game/bots/DOCS.md` updated where they mention any of this.
- Do not commit or push. Leave unrelated code alone. Finish by reporting what you changed, what you tested, and what you could not test.
