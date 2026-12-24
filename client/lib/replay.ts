// A recorded match (format: shared/replay.ts): downloading, parsing, and working
// out what was true at any moment. No React and no three.js here.
import type { StreakLevel } from "../../shared/levels";
import type { OrbLevel } from "../../shared/mana";
import { EFFECT_NAMES, POTION_COLOR, type EffectName, type PotionBox } from "../../shared/potions";
import type { Team, TeamScores } from "../../shared/teams";
import {
  REPLAY_SAMPLE_MS,
  REPLAY_VERSION,
  type ReplayEvent,
  type ReplayHeader,
  type ReplayLine,
} from "../../shared/replay";
import { fetchOperator, StatsError } from "@/lib/stats";

/** Where one player was: `at[i]` ms goes with the six numbers from `values[i * 6]` (position, aim). */
interface Track {
  at: number[];
  values: number[];
}

export interface ReplayPlayer {
  id: string;
  name: string;
  track: Track;
}

export interface TimedEvent {
  t: number;
  name: ReplayEvent;
  // Whatever the server sent; each reader knows its own event's shape.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
}

export interface Replay {
  header: ReplayHeader;
  durationMs: number;
  players: ReplayPlayer[];
  events: TimedEvent[];
}

export class ReplayError extends Error {}

export async function fetchReplay(key: string, id: string, signal: AbortSignal): Promise<Replay> {
  let res: Response;
  let text: string;
  try {
    res = await fetchOperator(`/stats/replays/${encodeURIComponent(id)}`, key, signal);
    text = await res.text();
  } catch (err) {
    if (err instanceof StatsError && err.status === 404) {
      throw new ReplayError("There is no such replay. Replays are deleted after an hour, or sooner if they need the space.");
    }
    if (err instanceof StatsError && err.kind === "bad_key") {
      throw new ReplayError("The saved stats key was not accepted. Open the stats page and enter it again.");
    }
    throw new ReplayError("Couldn’t load the replay. Check that the game server is running, then reload the page.");
  }
  return parseReplay(text);
}

export function parseReplay(text: string): Replay {
  const lines = text.split("\n").filter(Boolean);
  const header = JSON.parse(lines[0] ?? "{}") as ReplayHeader;
  if (header.v !== REPLAY_VERSION) {
    throw new ReplayError("This replay was recorded by a different version of the game and can’t be played.");
  }
  const byId = new Map<string, ReplayPlayer>();
  const byIndex: ReplayPlayer[] = [];
  const events: TimedEvent[] = [];
  let durationMs = 0;

  const player = (id: string, name: string) => {
    let p = byId.get(id);
    if (!p) byId.set(id, (p = { id, name, track: { at: [], values: [] } }));
    return p;
  };

  for (let i = 1; i < lines.length; i++) {
    const line = JSON.parse(lines[i]) as ReplayLine;
    if (line[0] === "i") {
      byIndex[line[1]] = player(line[2], line[3]);
      continue;
    }
    durationMs = Math.max(durationMs, line[1]);
    if (line[0] === "p") {
      for (let k = 2; k < line.length; k++) {
        const [index, ...values] = line[k] as number[];
        const { track } = byIndex[index];
        track.at.push(line[1]);
        for (const v of values) track.values.push(v / 100);
      }
    } else if (line[0] === "e") {
      const event = { t: line[1], name: line[2], payload: line[3] } as TimedEvent;
      events.push(event);
      // These two say where someone suddenly is.
      if (event.name === "playerJoined" || event.name === "playerRespawned") {
        const p = player(event.payload.id, event.payload.username ?? "");
        const pos = event.payload.position;
        if (pos) {
          p.track.at.push(event.t);
          p.track.values.push(pos.x, pos.y, pos.z, 0, 0, 0);
        }
      }
    }
  }
  return { header, durationMs, players: [...byId.values()], events };
}

/** Index of the last entry at or before `t` in an ascending list; -1 if none. */
function lastAtOrBefore(at: number[], t: number): number {
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export interface Pose {
  x: number; y: number; z: number;
  ax: number; ay: number; az: number;
}

// Farther than anyone moves between two samples: a respawn, not a run.
const TELEPORT = 12;

/** Writes where a player was at `t` into `out`; false if they hadn't appeared yet. */
export function poseAt({ at, values }: Track, t: number, out: Pose): boolean {
  const i = lastAtOrBefore(at, t);
  if (i < 0) return false;
  const a = i * 6;
  let k = 0;
  if (i + 1 < at.length) {
    // No samples are written while someone stands still, so only the last stretch before the next one is movement.
    const from = Math.max(at[i], at[i + 1] - REPLAY_SAMPLE_MS * 1.5);
    const far = Math.hypot(values[a + 6] - values[a], values[a + 7] - values[a + 1], values[a + 8] - values[a + 2]) > TELEPORT;
    if (!far && t > from) k = (t - from) / (at[i + 1] - from);
  }
  const mix = (n: number) => (k ? values[a + n] + (values[a + 6 + n] - values[a + n]) * k : values[a + n]);
  out.x = mix(0); out.y = mix(1); out.z = mix(2);
  out.ax = mix(3); out.ay = mix(4); out.az = mix(5);
  return true;
}

// ── State at a moment ────────────────────────────────────────────────────────

export interface PlayerState {
  /** Missing in recordings made before roles existed. */
  /** Only in recordings from when players were either 'wizard' or 'stomper'. */
  role?: string;
  team?: Team;
  present: boolean;
  dead: boolean;
  /** Died while being watched (not skipped over): plays the death burst. */
  burst: boolean;
  health: number;
  shield: boolean;
  /** Go up with each hit taken / shot blocked while being watched. */
  hits: number;
  blocks: number;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
}

export interface Kill {
  t: number;
  killer: string;
  victim: string;
}

export interface MatchState {
  players: Record<string, PlayerState>;
  kills: Kill[];
  levels: Record<string, StreakLevel>;
  healing: Record<string, true>;
  shielded: Record<string, true>;
  kingId: string | null;
  /** Null unless the match was played in teams. */
  teamScores: TeamScores | null;
  orbs: Record<string, OrbLevel>;
  /** Old recordings mark a taken box unavailable and later refill it. */
  spots: (PotionBox & { available?: boolean })[];
  /** When each effect ends, in match time. */
  effects: Record<string, Partial<Record<EffectName, number>>>;
}

export const emptyState = (): MatchState => ({
  players: {}, kills: [], levels: {}, healing: {}, shielded: {}, kingId: null, teamScores: null, orbs: {}, spots: [], effects: {},
});

const newPlayer = (): PlayerState => ({
  present: true, dead: false, burst: false, health: 100, shield: false, hits: 0, blocks: 0, kills: 0, deaths: 0, assists: 0, score: 0,
});

/** Applies one event. `watched` is false when seeking past it. */
export function applyEvent(s: MatchState, { t, name, payload: p }: TimedEvent, watched: boolean): void {
  const edit = (id: string, change: (now: PlayerState) => Partial<PlayerState>) => {
    const now = s.players[id];
    if (now) s.players[id] = { ...now, ...change(now) };
  };
  switch (name) {
    case "playerJoined":
      s.players[p.id] = {
        ...newPlayer(), health: p.health ?? 100, role: p.role, team: p.team,
        // Someone here when the recording began, or back after dropping out, has these already.
        dead: !!p.isDead,
        kills: p.kills ?? 0, deaths: p.deaths ?? 0, assists: p.assists ?? 0, score: p.score ?? 0,
      };
      break;
    case "playerLeft":
      edit(p.id, () => ({ present: false }));
      delete s.healing[p.id];
      delete s.shielded[p.id];
      if (s.kingId === p.id) s.kingId = null;
      break;
    case "playerDead":
      edit(p.victimId, (v) => ({ dead: true, burst: watched, shield: false, health: 0, deaths: v.deaths + 1, score: 0 }));
      edit(p.killerId, (k) => ({ kills: k.kills + 1, score: p.killerScore ?? k.score }));
      for (const a of p.assisters ?? []) edit(a.id, () => ({ assists: a.assists, score: a.score }));
      delete s.healing[p.victimId];
      s.kills.push({ t, killer: p.killerName, victim: p.victimName });
      break;
    case "playerRespawned":
      edit(p.id, () => ({ dead: false, burst: false, health: p.health ?? 100 }));
      break;
    case "playerHealthChanged":
      edit(p.id, () => ({ health: p.health }));
      break;
    case "playerHitReaction":
      if (watched) edit(p.targetId, (v) => ({ hits: v.hits + 1 }));
      break;
    case "shieldChanged":
      edit(p.id, () => ({ shield: p.up }));
      break;
    case "shieldHit":
      if (watched) edit(p.id, (v) => ({ blocks: v.blocks + 1 }));
      break;
    case "playerRegen":
      if (p.on) s.healing[p.id] = true;
      else delete s.healing[p.id];
      break;
    case "spawnShield":
      if (p.up) s.shielded[p.id] = true;
      else delete s.shielded[p.id];
      break;
    case "playerLevel":
      s.levels[p.id] = p.level;
      break;
    case "kingChanged":
      s.kingId = p.id ?? null;
      break;
    case "teamScores":
      s.teamScores = p;
      break;
    case "orbLevel":
      s.orbs[p.id] = p.level;
      break;
    case "playerEffect":
      // Older recordings have effects that no longer exist.
      if (!EFFECT_NAMES.includes(p.effect)) break;
      s.effects[p.id] = { ...s.effects[p.id], [p.effect]: t + p.durationMs };
      break;
    case "potionsState":
    case "potionsAdded":
      // Boxes of types that no longer exist are left out.
      s.spots = [...(name === "potionsAdded" ? s.spots : []), ...p.spots.filter((spot: PotionBox) => spot.type in POTION_COLOR)];
      break;
    case "potionsRemoved":
      s.spots = s.spots.filter((spot) => !p.spotIds.includes(spot.id));
      break;
    case "potionTaken":
    case "potionRespawned":
      s.spots = s.spots.map((spot) => (spot.id === p.spotId ? { ...spot, available: name === "potionRespawned" } : spot));
      break;
  }
}
