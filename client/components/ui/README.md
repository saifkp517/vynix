# Moonlight UI

Presentational components for Zentra. Pass plain data in, get callbacks out. They read no stores, open no sockets, keep no game timers and play no sounds.

Import everything from `@/components/ui`. Tokens are in `tokens.css`, already imported by `app/globals.css`.

## Style rules

- Night `#0a0c10`, soft white `#e2e8f0`, slate `#64748b` for lines, icons and bars.
- Secondary text is `moon-mute` `#94a3b8` on night, or `moon-haze` `#cbd5e1` straight on the game scene.
- Amber `#ffb930`, the orbs' fire, is for the one main button, what is picked (`moon-ember-tint`), rewards, first place, you in a list, and the logo's `.io`.
- Muted red `#d4777b` is only for low health.
- Text sits straight on the dark. Few panels, 6px corners. No outlines or hairlines: buttons are cut stone (`moon-stone`), choices and fields sit in a `moon-well`, list rows alternate. Line icons: `LINE` in menus, the heavier `BOLD` beside the game typeface.
- Shapes are cut like the orb (`Orb`, `moon-cut`): facets and corners rather than pills and thin ornaments.
- One typeface per component: a scoreboard or feed is all `font-game`.
- Sentence case. Changa One (`font-game`) for the logo, main buttons, titles, choices, scores and what happens in a fight; Geist in regular and medium for the rest. Tabular numbers.
- No gradients (hard facets excepted), backdrop blur, glow, bevels, tilted text or emoji.
- Motion is brief, opacity and transform only, and off under reduced motion.

## Gallery

Run the dev server and open `/ui`. It is not available in production.

## Components

Every component takes `className`, for positioning. None of them positions itself on the screen (`Dialog` excepted).

| Component | For |
| --- | --- |
| `KillMessage` | The local player's kill: "Slammed Player_7" |
| `ScorePopups` | "+100 Kingslayer" lines |
| `KillFeed` | Who killed whom |
| `LevelBanner` | "Level 3", or a short announcement |
| `DeathNotice` | "Eliminated by ..." and the respawn countdown |
| `EffectStatus` | One active effect and its seconds left |
| `RoomNotice` | "saif joined" |
| `MatchTimer`, `TeamScore` | Top of the screen |
| `StatBar` | Health or mana |
| `AbilityIndicator` | Slam or shield: ready, recharging, active, unavailable |
| `PlayerHud` | Health, mana and abilities together |
| `RadarFrame` | Radar ring; takes `blips` or your own drawing as children |
| `PingIndicator` | Ping |
| `Scoreboard`, `ScoreboardPanel` | In-match standings and the daily leaderboard |
| `MatchResults` | End of match |
| `Button`, `IconButton` | Actions |
| `Toggle`, `SegmentedControl`, `Slider`, `TextField` | Settings and forms |
| `Panel`, `Divider`, `Dialog` | Layout and modals |
| `PlayerBadge`, `ListRow` | Who you are, friends, lobby slots |
| `Spinner`, `Notice` | Searching, info and error messages |

## Example

```tsx
import { KillFeed, MatchTimer, PlayerHud } from "@/components/ui";

<div className="pointer-events-none fixed inset-0 z-30">
  <MatchTimer ms={remainingMs} className="absolute top-2 left-1/2 -translate-x-1/2" />
  <KillFeed entries={feed} maxRows={4} className="absolute top-2 left-2" />
  <PlayerHud
    health={health}
    mana={mana}
    abilities={[{ name: "Slam", icon: "slam", hint: "E", cooldown: slamLeft }]}
    className="absolute bottom-4 left-1/2 -translate-x-1/2"
  />
</div>
```

## What the caller has to do

- **Lifetimes.** Add and remove popups, feed rows, notices and banners yourself. The old ones lasted: popups 1.6s, feed rows 10s, level banner 2.6s.
- **Order.** `Scoreboard` shows rows as given; sort them first. `rank` defaults to the row's position. Level 1 is not labelled. A column appears only if a row has that value, so a leaderboard needs just `name` and `score`.
- **Narrow scoreboards** drop assists, then deaths, then the visible "(You)".
- **Labels.** Pass sentence case. `lib/scorePopups.ts` `SCORE_TEXT` has the wording for every score reason.
- **Countdowns.** `cooldown`, `secondsLeft`, `ms` and `respawnInSeconds` are values, not clocks. For a smooth cooldown, update about ten times a second.
- **Clicks.** If your HUD layer has `pointer-events-none`, put `pointer-events-auto` on anything with buttons (`ScoreboardPanel`, `MatchResults`).
- **Game input.** `Dialog` handles focus and Escape, but releasing pointer lock and blocking game input is still yours. Give `PointerLockControls` `selector="canvas"`: by default it re-locks the mouse on any click on `document`, and `stopPropagation` cannot prevent that because React listens there too. Stop `mousedown` on a wrapper, or the press also fires.
- **Exit on results.** Nothing is focused on `MatchResults`, so a held Space cannot skip it. Do not add autofocus.

## Where it is used

The match HUD (`game-components/gameInfo`, `toast`, `levels`, `potions`) and every menu screen (`menu`, `lobby`, `account`, `settings`). Not used: `MatchTimer` and `MatchResults`, because arenas have no end, and `Toggle`.

Kill and style sounds are in `lib/killSounds.ts`.

Not covered by the kit: crosshair and hit markers, touch controls, rotate-to-landscape prompt, hit flash and low-health vignette, the menu backdrop and logo, the character preview, the tutorial panel, and the `/stats` and replay pages.
