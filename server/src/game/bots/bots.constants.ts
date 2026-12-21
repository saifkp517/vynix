const botNodeEnv = (globalThis as any).process?.env?.NODE_ENV;
export const BOT_ID_PREFIX =
  botNodeEnv === 'dev' ? 'bot-' : 'Guest_';

export const BOT_FILL_TARGET = 5;
// Quick matches in teams: bots fill each side up to this many, or to the size of
// the bigger side's real players once there are more of those.
export const BOT_TEAM_FILL_TARGET = 3;

// Server-side room loop. Movement/state transitions run on every tick now
// (see BotsService.tickBot) — only fresh target *acquisition* while idle is
// gated by the slower per-bot think cadence below, so bots read as always
// moving instead of stepping between long pauses.
export const BOT_TICK_MS = 250;

// Per-bot cadence for noticing a *new* target while idle (ROAMING). Once a
// bot has locked a target it stays locked (see tickBot's sticky-lock logic)
// regardless of this timer — this only randomizes when an idle bot's head
// "turns" to scan for someone to hunt, so bots don't all snap onto a
// newly-arrived player on the same beat.
export const BOT_THINK_INTERVAL_MIN_MS = 700;
export const BOT_THINK_INTERVAL_MAX_MS = 1300;

// Units moved per tick while closing on a target or the player cluster.
// Randomized per bot at spawn within this range so bots don't all move at
// identical speed.
export const BOT_MOVE_SPEED_MIN = 3;
export const BOT_MOVE_SPEED_MAX = 5;

// A bot only starts hunting once a player or bot enters this radius.
// Randomized per bot so awareness range varies like a real player's.
// Deliberately NOT scaled by BOT_VENGEANCE_RATE — detection range is what
// keeps fights reading as 1-on-1 duels instead of a swarm (only whoever's
// already close notices you; the rest keep roaming, unaware). Vengeance is
// reserved for how hard a bot fights once engaged (fire rate, aim, flee
// threshold) — scaling radius by it too used to mean high vengeance also
// meant every bot in the room noticing you at once and dogpiling.
export const BOT_ENGAGEMENT_RADIUS_MIN = 18;
export const BOT_ENGAGEMENT_RADIUS_MAX = 104;

// While locked on a target, a bot holds position once within this distance
// instead of closing to melee range — but keeps chasing if the target
// moves back out past it, so a fleeing target is never let go.
export const BOT_HOLD_DISTANCE_MIN = 12;
export const BOT_HOLD_DISTANCE_MAX = 18;

// Delay between acquiring a target and firing the first shot at it, so bots
// don't snap to a perfect headshot the instant someone enters range. Only
// applies to the first shot of an engagement — once ENGAGED, only
// BOT_ENGAGED_FIRE_COOLDOWN_* gates subsequent shots.
export const BOT_REACTION_DELAY_MIN_MS = 200;
export const BOT_REACTION_DELAY_MAX_MS = 600;

// Bots cast fireballs on the same server cooldown as players
// (FIREBALL_COOLDOWN_MS, shared/fireball.ts). Each bot adds a random extra
// delay up to this, fixed at spawn and scaled by BOT_VENGEANCE_RATE (higher =
// shorter), so a room of bots does not all cast on the same beat.
export const BOT_FIREBALL_COOLDOWN_EXTRA_MAX_MS = 300;

// ── Stomper bots ──
// Chance of a new bot being a stomper instead of a wizard. Fixed until the match ends.
export const BOT_STOMPER_CHANCE = 0.4;

// A stomper runs in to this distance (instead of BOT_HOLD_DISTANCE_*)...
export const BOT_STOMPER_HOLD_DISTANCE_MIN = 3;
export const BOT_STOMPER_HOLD_DISTANCE_MAX = 7;
// ...and leaps as soon as its target is this close. A stomp reaches 24 (STOMP_RADIUS),
// but the edge barely hurts.
export const BOT_STOMP_RANGE = 14;

// How high it leaps: a player's jump, so its slam hits about 1.3x (distancePower).
// Leap, fall and stomp take one BOT_TICK_MS each, so there is half a second to get away.
export const BOT_LEAP_HEIGHT = 9;

// How much of its horizontal knockback speed a bot keeps from one tick
// (BOT_TICK_MS) to the next; 0.5 plays a 25 u/s blast out over ~1 second.
export const BOT_KNOCKBACK_DECAY = 0.5;

// How far back (ms) a target's position history is read to estimate the
// velocity a bot leads its fireball by.
export const BOT_AIM_LEAD_WINDOW_MS = 400;

// Baseline max random cone (radians) applied to a bot's aim direction so
// fireballs aren't pixel-perfect every time. Scaled per-bot by BOT_VENGEANCE_RATE
// at spawn (see BotState.aimErrorMaxRad) — higher vengeance narrows the cone
// (more accurate), lower widens it (more deviation).
export const BOT_AIM_ERROR_MAX_RAD = 0.05;

// Idle (no target) bots steer toward the player cluster centroid plus this
// per-bot random offset, so they don't all converge on one exact point.
export const BOT_ROAM_OFFSET_RADIUS = 32;

// Side length of the density buckets used to find the player cluster.
export const BOT_CLUSTER_CELL_SIZE = 50;

// Hard cap on how many bots can be locked onto the same target at once —
// keeps every fight a 1-on-1 duel (bot-on-player or bot-on-bot) instead of a
// pile-on, regardless of how many bots are nearby or how high vengeance is.
export const BOT_MAX_ENGAGERS_PER_TARGET = 1;

// Bots trickle into a room one at a time, waiting a random delay in this
// range between joins, so it reads as real players joining rather than a
// room instantly filling up.
export const BOT_JOIN_DELAY_MIN_MS = botNodeEnv === 'dev' ? 500 : 2000;
export const BOT_JOIN_DELAY_MAX_MS = botNodeEnv === 'dev' ? 500 : 8000;

// ── Low health: recovering ──
// Bots heal exactly like players do (CombatService.tickRegen: nothing for the
// first 10 s after a hit, then 10 hp/s, in any state), so recovering only means
// staying out of trouble while that happens. Nothing here depends on
// BOT_VENGEANCE_RATE: the 50% line is the same for every bot at every setting.

// Health (out of 100) at or below which a bot stops fighting and retreats, and
// above which it is willing to fight. Entering is exactly this line; going
// back to fighting needs BOT_FIGHT_BACK_HEALTH, so the two don't flip on a
// single point of regen.
export const BOT_FIGHT_HEALTH = 50;

// A retreating bot turns on someone who comes at it only once it has healed
// this far. The 5 points of gap stop a bot sitting right on the line from
// swapping between fighting and backing away with every health change; a
// bot that was hit back under BOT_FIGHT_HEALTH is a retreater again at once.
export const BOT_FIGHT_BACK_HEALTH = 55;

// Health at which a recovering bot is done and goes back to roaming and
// hunting. Well above the fight line (30 points, 3 s of regen) so a bot that
// just got away is not back in a duel with half a health bar.
export const BOT_RECOVERED_HEALTH = 80;

// An enemy this close makes a retreating bot put its shield up (facing the
// closest one) and back away from it; the shield comes down only once nobody
// is within BOT_FLEE_SAFE_DISTANCE, so a bot sitting on the edge of this
// radius doesn't raise and drop it every tick. A bot above the fight line
// fights anyone this close that it can see.
export const BOT_DANGER_RADIUS = 40;

// A recovering bot sprints from anyone nearer than this and, once everyone is
// farther, keeps moving at BOT_CALM_SPEED_FACTOR of its speed. Also the
// distance the shield stays up until.
export const BOT_FLEE_SAFE_DISTANCE = 50;

// Only enemies within this distance steer the retreat (nearer ones count for
// more); with nobody that near the bot wanders instead of heading anywhere.
export const BOT_RETREAT_AWARE_RADIUS = 150;

// Share of its normal speed a bot moves at while recovering and nobody is
// within BOT_FLEE_SAFE_DISTANCE: a calm walk away from the fights, never a
// stop.
export const BOT_CALM_SPEED_FACTOR = 0.5;

// A wandering recovering bot changes heading by up to this many radians every
// BOT_CALM_TURN_MS, so it drifts about instead of walking into a wall.
export const BOT_CALM_TURN_MAX_RAD = 1;
export const BOT_CALM_TURN_MS = 4000;

// The retreat bends back toward the middle of the map once a bot is this
// close to the mountain wall (MAP_HALF_EXTENT in shared/terrain.ts), so it never backs into it.
export const BOT_EDGE_MARGIN = 80;

// A shield raised for a retreat stays up at least this long, so a bot at the
// edge of BOT_DANGER_RADIUS can't flick it on and off.
export const BOT_RETREAT_SHIELD_MIN_MS = 500;

// Single tunable "aggression" dial for the whole bot roster — scales fire
// cadence and aim accuracy (when to retreat is the fixed BOT_FIGHT_HEALTH).
// Deliberately does NOT scale engagement radius (see BOT_ENGAGEMENT_RADIUS_*)
// — that stays constant so raising vengeance makes fights harder, not more
// crowded. Hardcoded for now; the intent is to eventually set this per-room
// from the average XP of the real players in it (harder bots vs. strong
// players) once player XP/profiles exist. >1 = more aggressive/vengeful,
// <1 = more cautious. 6 is about the top: every bot then casts as often as the
// cooldown and BOT_TICK_MS allow (each 750 ms), so more only tightens the aim.
export const BOT_VENGEANCE_RATE = botNodeEnv === 'dev' ? 0 : 2;
