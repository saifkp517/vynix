"use client";

// Every Moonlight component with sample data: first laid out like the style
// sheet, then the extra pieces and states, then the in-match pieces over a game
// screenshot so legibility can be judged.
import { useState, type ReactNode } from "react";
import { BarChart3, Settings, Users } from "lucide-react";

import {
  AbilityIndicator,
  Button,
  DeathNotice,
  Dialog,
  Divider,
  EffectStatus,
  IconButton,
  KillFeed,
  KillMessage,
  LevelBanner,
  ListRow,
  MatchResults,
  MatchTimer,
  Notice,
  Panel,
  PingIndicator,
  PlayerBadge,
  PlayerHud,
  RadarFrame,
  RoomNotice,
  Scoreboard,
  ScoreboardPanel,
  ScorePopups,
  SegmentedControl,
  Slider,
  Spinner,
  StatBar,
  TeamScore,
  TextField,
  Toggle,
  type AbilityIndicatorProps,
  type KillFeedEntry,
  type RadarBlip,
  type ScoreboardPlayer,
  type ScoreboardTeam,
  type ScorePopup,
} from "@/components/ui";

const FEED: KillFeedEntry[] = [
  { id: 1, killer: "Player_1", victim: "Player_4", killerIsYou: false },
  { id: 2, killer: "Player_2", victim: "Player_5", method: "fireball" },
  { id: 3, killer: "Player_7", victim: "Player_1", method: "slam" },
  { id: 4, killer: "Player_3", victim: "Player_9", method: "fireball" },
];

const PLAYERS: ScoreboardPlayer[] = [
  ["Player_2", 14, 2, 2850],
  ["Player_7", 11, 4, 2100],
  ["Player_1", 9, 5, 1850],
  ["Player_5", 8, 6, 1600],
  ["Player_4", 7, 6, 1450],
  ["Player_8", 5, 7, 1100],
  ["Player_3", 4, 8, 950],
  ["Player_6", 2, 9, 500],
].map(([name, kills, deaths, score]) => ({
  id: String(name),
  name: String(name),
  kills: Number(kills),
  deaths: Number(deaths),
  score: Number(score),
  isYou: name === "Player_1",
}));

const TEAMS: ScoreboardTeam[] = [
  { id: "blue", name: "Blue", color: "#60a5fa", score: 6300, isYours: true },
  { id: "orange", name: "Orange", color: "#fb923c", score: 5100 },
];

const TEAM_PLAYERS: ScoreboardPlayer[] = PLAYERS.map((p, i) => ({
  ...p,
  name: i === 1 ? "A_very_long_player_name_indeed" : p.name,
  teamId: i % 2 ? "orange" : "blue",
  assists: (i * 3) % 5,
  level: i === 0 ? 3 : i === 2 ? 2 : 1,
  isKing: i === 0,
  isDead: i === 3,
}));

const POPUPS: ScorePopup[] = [
  { id: 1, points: 100, label: "Kingslayer", emphasis: true },
  { id: 2, label: "Double kill" },
];

const ABILITIES: AbilityIndicatorProps[] = [
  { name: "Slam", icon: "slam" },
  { name: "Shield", icon: "shield" },
];

const BLIPS: RadarBlip[] = [
  { id: 1, x: -0.4, y: -0.42 },
  { id: 2, x: 0.4, y: -0.4 },
  { id: 3, x: -0.23, y: 0.22 },
  { id: 4, x: 0.34, y: 0.38 },
];

const SWATCHES = [
  ["#0a0c10", "bg-moon-night"],
  ["#e2e8f0", "bg-moon-white"],
  ["#64748b", "bg-moon-slate"],
  ["#2fa37c", "bg-moon-green"],
  ["#94a3b8", "bg-moon-mute"],
  ["#d4777b", "bg-moon-red"],
] as const;

const noop = () => {};

function Piece({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-w-0 flex-col gap-4 ${className}`}>
      <h2 className="text-xs text-moon-mute">{title}</h2>
      {children}
    </section>
  );
}

const GRID = "grid grid-cols-1 gap-x-12 gap-y-14 md:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.15fr)]";

export function Gallery() {
  const [sound, setSound] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"ffa" | "teams">("ffa");
  const [sensitivity, setSensitivity] = useState(1);
  const [dialog, setDialog] = useState(false);
  const [scene, setScene] = useState<"night" | "day">("night");

  return (
    <main className="min-h-screen bg-moon-night px-5 py-10 font-sans text-moon-white [color-scheme:dark] sm:px-10 lg:px-16">
      <h1 className="mb-14 text-sm text-moon-mute">Moonlight UI style sheet: multiplayer arena (night)</h1>

      <div className={GRID}>
        <Piece title="01. Kill message">
          <KillMessage method="slam" victim="Player_7" />
        </Piece>
        <Piece title="02. Score popups">
          <ScorePopups popups={POPUPS} />
        </Piece>
        <Piece title="03. Kill feed">
          {/* Pulled out by its own padding, to line up with the label. */}
          <KillFeed entries={FEED} className="-mx-3 max-w-62" />
        </Piece>
        <Piece title="04. In-match scoreboard" className="lg:row-span-2">
          <Scoreboard players={PLAYERS} />
        </Piece>

        <Piece title="05. Match HUD">
          <MatchTimer ms={765_000} />
          <PlayerHud health={100} mana={80} maxMana={80} abilities={ABILITIES} />
        </Piece>
        <Piece title="Radar">
          <RadarFrame blips={BLIPS} className="self-center" />
        </Piece>
        <Piece title="06. Level banner">
          <LevelBanner level={3} />
        </Piece>

        <Piece title="07. Death screen">
          <DeathNotice killer="Player_7" respawnInSeconds={4} className="my-auto" />
        </Piece>
        <Piece title="08. Match results">
          <MatchResults title="Match over" top={PLAYERS.map((p) => ({ ...p, isYou: false }))} onPlayAgain={noop} className="bg-transparent p-0" />
        </Piece>
        <Piece title="09. Menu pieces">
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Button>Enter match</Button>
              <Button variant="secondary">Settings</Button>
            </div>
            <div className="flex items-center gap-3">
              <Toggle label="Sound" hideLabel checked={sound} onChange={setSound} />
              <IconButton label="Settings" icon={Settings} />
            </div>
            <Panel title="Session stats" />
            <TextField label="Player name" hideLabel placeholder="Enter player name…" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </Piece>
        <Piece title="10. Palette and typography">
          <ul className="grid grid-cols-6 gap-2 lg:grid-cols-4 lg:gap-3">
            {SWATCHES.map(([hex, bg]) => (
              <li key={hex} className="text-[11px] text-moon-mute tabular-nums">
                <span className={`mb-1 block aspect-square rounded-moon border border-moon-line ${bg}`} />
                {hex}
              </li>
            ))}
          </ul>
          <div className="text-[13px]">
            <p className="text-moon-mute">Geist</p>
            <p className="mt-1">The quick brown fox jumps</p>
            <p className="mt-1 font-medium">The quick brown fox jumps</p>
          </div>
        </Piece>
      </div>

      <Divider className="my-16" />
      <h2 className="mb-10 text-sm text-moon-mute">More pieces and states</h2>
      <div className={GRID}>
        <Piece title="Health and mana">
          <StatBar label="Health" value={250} max={100} stacked />
          <StatBar label="Health" value={720} max={100} stacked />
          <StatBar label="Health" value={18} max={100} />
          <StatBar label="Mana" value={35} max={100} tone="mana" />
        </Piece>
        <Piece title="Abilities">
          <div className="flex flex-col items-start gap-2">
            <AbilityIndicator name="Slam" icon="slam" hint="E" />
            <AbilityIndicator name="Slam" icon="slam" hint="E" cooldown={0.6} />
            <AbilityIndicator name="Slam" icon="slam" hint="E" unavailable />
            <AbilityIndicator name="Shield" icon="shield" hint="Right mouse" active />
          </div>
        </Piece>
        <Piece title="Match status">
          <div className="flex items-start gap-4">
            <TeamScore name="Blue" score={6300} color="#60a5fa" isYours />
            <MatchTimer ms={8_000} />
            <TeamScore name="Orange" score={5100} color="#fb923c" />
          </div>
          <PingIndicator ms={42} />
          <EffectStatus name="Speed" secondsLeft={8} />
          <EffectStatus name="Poisoned" secondsLeft={3} color="#a3b18a" />
          <RoomNotice name="saif" event="joined" />
          <RoomNotice name="Player_9" event="left" />
        </Piece>
        <Piece title="Messages">
          <KillMessage method="fireball" victim="Player_4" streak="Double kill" />
          <LevelBanner level={3} message="saif is unstoppable" />
          <Spinner label="Searching for players" />
          <Notice>Room 4821 is waiting for one more player.</Notice>
          <Notice tone="error">Could not reach the server.</Notice>
        </Piece>

        <Piece title="Team scoreboard" className="md:col-span-2">
          <ScoreboardPanel title="Scoreboard" count={8} onClose={noop} className="max-h-96">
            <Scoreboard players={TEAM_PLAYERS} teams={TEAMS} />
          </ScoreboardPanel>
        </Piece>
        <Piece title="Daily leaderboard">
          <Scoreboard caption="Daily leaderboard" players={PLAYERS.slice(0, 5).map(({ id, name, score, isYou }) => ({ id, name, score, isYou }))} />
        </Piece>
        <Piece title="Results with standings">
          <MatchResults title="Your team won" placing={{ rank: 3, of: 8 }} top={PLAYERS} standings={{ players: PLAYERS }} onPlayAgain={noop} onExit={noop} className="max-h-128 border border-moon-line" />
        </Piece>

        <Piece title="Settings controls">
          <SegmentedControl
            label="Mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: "ffa", label: "Free for all" },
              { value: "teams", label: "Teams" },
            ]}
          />
          <Slider label="Mouse sensitivity" value={sensitivity} min={0.25} max={3} step={0.05} onChange={setSensitivity} format={(v) => `${v.toFixed(2)}x`} />
          <Toggle label="Sound" checked={sound} onChange={setSound} />
          <TextField label="Username to add" defaultValue="sa" error="Usernames need at least 3 characters." />
        </Piece>
        <Piece title="Buttons">
          <div className="flex flex-wrap gap-2">
            <Button disabled>Disabled</Button>
            <Button variant="secondary" disabled>
              Disabled
            </Button>
            <Button variant="secondary" size="sm">
              Join
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setDialog(true)}>
              Open dialog
            </Button>
          </div>
          <div className="flex gap-4">
            <IconButton label="Friends" caption="Friends" icon={Users} count={2} />
            <IconButton label="Stats" caption="Stats" icon={BarChart3} aria-current="page" />
            <IconButton label="Settings" caption="Settings" icon={Settings} disabled />
          </div>
          <PlayerBadge name="saif" detail="Guest" />
        </Piece>
        <Piece title="Friends and lobby rows" className="md:col-span-2">
          <ul>
            <ListRow name="Player_2" status="Hosting room 4821 · 3/10" online>
              <Button variant="secondary" size="sm">
                Join
              </Button>
            </ListRow>
            <ListRow name="saif" status="Host" isYou />
            <ListRow name="Player_5" status="Offline" online={false}>
              <Button variant="secondary" size="sm">
                Remove
              </Button>
            </ListRow>
            <ListRow name="Open slot" empty />
          </ul>
        </Piece>
      </div>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Settings"
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog(false)}>
              Cancel
            </Button>
            <Button onClick={() => setDialog(false)}>Save</Button>
          </>
        }
      >
        <Slider label="Mouse sensitivity" value={sensitivity} min={0.25} max={3} step={0.05} onChange={setSensitivity} format={(v) => `${v.toFixed(2)}x`} />
        <Toggle label="Sound" checked={sound} onChange={setSound} className="w-full" />
      </Dialog>

      <Divider className="my-16" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-sm text-moon-mute">Over the game</h2>
        <SegmentedControl
          label="Scene brightness"
          hideLabel
          value={scene}
          onChange={setScene}
          options={[
            { value: "night", label: "Night" },
            { value: "day", label: "Bright (worst case)" },
          ]}
          className="w-full max-w-80"
        />
      </div>
      <InMatch bright={scene === "day"} />
    </main>
  );
}

/** Positioned the way a match screen would place them. */
function InMatch({ bright }: { bright: boolean }) {
  return (
    <div className="relative isolate overflow-hidden rounded-moon">
      {/* The screenshot is a daytime one; dimmed it stands in for the night. */}
      <div aria-hidden className={`absolute inset-0 -z-10 scale-110 bg-cover bg-center ${bright ? "" : "brightness-40"}`} style={{ backgroundImage: "url('/images/background.png')" }} />
      <div className="grid min-h-[34rem] grid-cols-[minmax(0,1fr)_auto] content-between gap-4 p-3 sm:p-5 lg:aspect-video lg:grid-cols-[1fr_auto_1fr]">
        <KillFeed entries={FEED} maxRows={3} className="order-2 justify-self-start lg:order-1" />
        <div className="order-1 col-span-2 flex items-start justify-center gap-4 lg:order-2 lg:col-span-1">
          <TeamScore name="Blue" score={6300} color="#60a5fa" isYours />
          <MatchTimer ms={765_000} />
          <TeamScore name="Orange" score={5100} color="#fb923c" />
        </div>
        <div className="order-2 flex flex-col items-start gap-2 lg:order-3 lg:items-end">
          <RadarFrame blips={BLIPS} className="max-sm:size-24!" />
          <PingIndicator ms={42} />
        </div>

        <div className="order-3 col-span-2 flex flex-col items-center gap-4 lg:col-span-3">
          <LevelBanner level={3} />
          <DeathNotice killer="Player_7" respawnInSeconds={4} />
          <KillMessage method="slam" victim="Player_7" />
          <ScorePopups popups={POPUPS} />
        </div>

        <div className="order-4 flex flex-col justify-end gap-2">
          <RoomNotice name="saif" event="joined" />
          <EffectStatus name="Speed" secondsLeft={8} />
        </div>
        <PlayerHud health={160} mana={55} abilities={[{ name: "Slam", icon: "slam", hint: "E", cooldown: 0.4 }, { name: "Shield", icon: "shield", active: true }]} className="order-5 col-span-2 justify-self-center lg:col-span-1" />
      </div>
      <div className="p-3 sm:p-5">
        <ScoreboardPanel count={8} onClose={noop} className="max-h-72">
          <Scoreboard players={PLAYERS} />
        </ScoreboardPanel>
      </div>
    </div>
  );
}
