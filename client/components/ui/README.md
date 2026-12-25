# Moonlight UI

Presentational components for Zentra. Pass plain data in, get callbacks out. They read no stores, open no sockets, keep no game timers and play no sounds.

Import everything from `@/components/ui`. Tokens are in `tokens.css`, already imported by `app/globals.css`.

## Style rules

- Night `#0a0c10`, soft white `#e2e8f0`, slate `#64748b` for lines, icons and bars.
- Secondary text is `moon-mute` `#94a3b8` on night, or `moon-haze` `#cbd5e1` straight on the game scene.
- Green `#2fa37c` is only for rewards, first place and the main button.
- Muted red `#d4777b` is only for low health.
- Text sits straight on the dark. Few panels, hairline dividers, 6px corners, thin line icons.
- Sentence case. Geist in regular and medium. Tabular numbers.
- No gradients, backdrop blur, glow, bevels, tilted text or emoji.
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
- **Labels.** Pass sentence case. `shared/scoring.ts` `SCORE_LABELS` is upper case ("DIRECT HIT!!"), so map it to "Direct hit" before passing it in. The same goes for level announcements.
- **Countdowns.** `cooldown`, `secondsLeft`, `ms` and `respawnInSeconds` are values, not clocks. For a smooth cooldown, update about ten times a second.
- **Clicks.** If your HUD layer has `pointer-events-none`, put `pointer-events-auto` on anything with buttons (`ScoreboardPanel`, `MatchResults`).
- **Game input.** `Dialog` handles focus and Escape, but releasing pointer lock and blocking game input is still yours. Clicks bubble to `document`, where `PointerLockControls` would re-lock the mouse: stop them on a wrapper.
- **Exit on results.** Nothing is focused on `MatchResults`, so a held Space cannot skip it. Do not add autofocus.

## What replaces what

Paths are under `client/components/`. Nothing has been wired in yet.

| New | Replaces |
| --- | --- |
| `PlayerHud`, `StatBar`, `AbilityIndicator` | Bottom bar in `game-components/gameInfo/GameInfo.tsx`; `game-components/HealthPips.tsx` |
| `PingIndicator`, `DeathNotice` | Ping pill and death toast in `GameInfo.tsx` |
| `IconButton`, `Dialog`, `Slider` | Settings gear and panel in `GameInfo.tsx`; `settings/SensitivitySlider.tsx` |
| `RadarFrame` | The ring and cross hairs in `gameInfo/RadarUI.tsx` (keep its tracking logic) |
| `KillFeed` | Feed in `gameInfo/Scoreboard.tsx` |
| `ScoreboardPanel`, `Scoreboard` | Panel in `gameInfo/Scoreboard.tsx`; `gameInfo/TeamHeading.tsx` |
| `MatchTimer`, `TeamScore` | `MatchTimer` in `gameInfo/GameOverSequence.tsx`; `gameInfo/TeamScore.tsx` |
| `MatchResults` | `gameInfo/GameOverScreen.tsx` |
| `Panel`, `Notice`, `Button` (composed) | `gameInfo/MatchLostScreen.tsx` |
| `RoomNotice` | `gameInfo/RoomNotices.tsx`, `gameInfo/PlayerJoinLeaveFeed.tsx` |
| `KillMessage` | `toast/KillFeed.tsx` (the on-screen toast only) |
| `ScorePopups` | `toast/ScorePopups.tsx` |
| `LevelBanner` | `levels/LevelBanner.tsx` |
| `EffectStatus` | `potions/PotionStatus.tsx` |
| `Button`, `IconButton`, `Panel`, `TextField` | `menu/theme.ts` |
| `SegmentedControl` | `menu/Segmented.tsx` |
| `PlayerBadge`, `IconButton` | `menu/Header.tsx` |
| `Notice` | `ErrorNote` in `menu/Frame.tsx` |
| `Button`, `SegmentedControl`, `Spinner`, `Notice` | `lobby/HomeScreen.tsx` |
| `Spinner`, `ListRow` | `lobby/SearchingScreen.tsx`, `lobby/WaitingRoomScreen.tsx`, `lobby/PlayerSlot.tsx` |
| `ListRow`, `TextField`, `Button` | `lobby/FriendsScreen.tsx`, `lobby/PrivateMatchScreen.tsx` |

Keep the sounds: `toast/KillFeed.tsx` plays the kill beeps and `toast/ScorePopups.tsx` the style ping. Move that code before deleting either file.

Not covered, keep the existing ones: crosshair and hit markers, touch controls, rotate-to-landscape prompt, hit flash and low-health vignette, the "Game over" intro, the menu backdrop and logo, and the character preview.
