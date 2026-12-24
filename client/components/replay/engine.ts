// Plays a Replay: owns the clock, feeds events to the same stores and fireball
// code the live game uses, and publishes the rest to useReplayStore.
import { create } from "zustand";

import { onFireballExploded, onFireballSpawned, resetFireballs } from "@/lib/fireballs";
import { useLevelsStore } from "@/lib/levels";
import { resetOrbLevels, setOrbLevel } from "@/lib/mana";
import { usePotionsStore } from "@/lib/potions";
import { applyEvent, emptyState, type Kill, type MatchState, type PlayerState, type Replay, type TimedEvent } from "@/lib/replay";
import { useStatusStore } from "@/lib/status";
import { queueStomp, resetStomps } from "@/lib/stomps";
import type { OrbLevel } from "../../../shared/mana";
import { EFFECT_NAMES } from "../../../shared/potions";
import type { TeamScores } from "../../../shared/teams";
import { FIREBALL_MAX_LIFE_S } from "../../../shared/fireball";

interface ReplayStore {
  /** For the controls: updated a few times a second. Frame loops read engine.time. */
  time: number;
  playing: boolean;
  speed: number;
  players: Record<string, PlayerState>;
  kills: Kill[];
  teamScores: TeamScores | null;
}

export const useReplayStore = create<ReplayStore>(() => ({ time: 0, playing: true, speed: 1, players: {}, kills: [], teamScores: null }));

const CLOCK_MS = 100;

export class ReplayEngine {
  time = 0;
  private next = 0;
  private state: MatchState = emptyState();
  private shownAt = 0;

  constructor(readonly replay: Replay) {
    useReplayStore.setState({ time: 0, playing: true, speed: 1 });
    this.seek(0);
  }

  /** How fast match time runs right now; 0 when paused. */
  readonly rate = (): number => {
    const { playing, speed } = useReplayStore.getState();
    return playing ? speed : 0;
  };

  /** Moves on by `dt` real seconds. */
  advance(dt: number): void {
    const rate = this.rate();
    if (!rate) return;
    const { events, durationMs } = this.replay;
    this.time = Math.min(durationMs, this.time + dt * 1000 * rate);

    const first = this.next;
    while (this.next < events.length && events[this.next].t <= this.time) {
      const event = events[this.next++];
      applyEvent(this.state, event, true);
      if (event.name === "fireballSpawned") this.launch(event);
      else if (event.name === "fireballExploded") onFireballExploded(event.payload);
      else if (event.name === "stomped") queueStomp(event.payload);
    }
    if (this.next !== first) this.publish();
    if (this.time >= durationMs) useReplayStore.setState({ playing: false, time: this.time });
    else if (Math.abs(this.time - this.shownAt) >= CLOCK_MS * rate) this.showTime();
  }

  /** Jumps to `t` ms: rebuilds everything from the start, without effects. */
  seek(t: number): void {
    const { events, durationMs } = this.replay;
    this.time = Math.min(durationMs, Math.max(0, t));
    this.state = emptyState();
    this.next = 0;
    resetFireballs();
    resetStomps();
    const flying = new Map<string, TimedEvent>();
    while (this.next < events.length && events[this.next].t <= this.time) {
      const event = events[this.next++];
      applyEvent(this.state, event, false);
      if (event.name === "fireballSpawned" && this.time - event.t < FIREBALL_MAX_LIFE_S * 1000) flying.set(event.payload.id, event);
      else if (event.name === "fireballExploded") flying.delete(event.payload.id);
    }
    for (const event of flying.values()) this.launch(event);
    this.publish();
    this.showTime();
  }

  /** Clears what this put in the shared stores. */
  dispose(): void {
    resetFireballs();
    resetOrbLevels();
    useLevelsStore.getState().reset();
    useStatusStore.getState().reset();
    usePotionsStore.setState({ boxes: [], effects: {} });
  }

  private launch({ t, payload }: TimedEvent): void {
    // No "own" fireballs here: everyone's come from the recording.
    onFireballSpawned({ ...payload, clientId: null, age: (payload.age ?? 0) + (this.time - t) / 1000 }, "", 0);
  }

  private showTime(): void {
    this.shownAt = this.time;
    useReplayStore.setState({ time: this.time });
  }

  private publish(): void {
    const s = this.state;
    useReplayStore.setState({ players: { ...s.players }, kills: [...s.kills], teamScores: s.teamScores });
    useLevelsStore.setState({ levels: { ...s.levels } });
    useStatusStore.setState({ healing: { ...s.healing }, shielded: { ...s.shielded }, kingId: s.kingId });
    resetOrbLevels();
    for (const [id, level] of Object.entries(s.orbs)) setOrbLevel(id, level as OrbLevel);
    // The auras count down on the real clock.
    const until = (end = 0) => (end > this.time ? Date.now() + end - this.time : 0);
    usePotionsStore.setState({
      boxes: s.spots.filter((spot) => spot.available !== false),
      effects: Object.fromEntries(
        Object.entries(s.effects).map(([id, e]) => [id, Object.fromEntries(EFFECT_NAMES.map((name) => [name, until(e[name])]))]),
      ),
    });
  }
}
