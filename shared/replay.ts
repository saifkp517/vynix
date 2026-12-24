// A recording of five minutes in an arena: gzipped JSON, one value per line. Its
// first events say all that was true when it began, so it can be played by itself. Written by the server
// (server/src/stats/replays.service.ts), played back by client/components/replay.
//
// Self-contained (no imports), like shared/fireball.ts.

/** Raise when old files could no longer be played correctly. */
export const REPLAY_VERSION = 3;

/** First line. */
export interface ReplayHeader {
  v: number;
  matchId: string;
  kind: 'quick' | 'custom';
  /** When this recording began, not the arena. */
  startedAt: number;
}

/** Players are numbered in the order they first appear, to keep position lines short. */
export type PlayerLine = ['i', index: number, id: string, name: string];
/** [player index, x, y, z, aim x, aim y, aim z], all in hundredths. */
export type PositionSample = [number, number, number, number, number, number, number];
/** Where everyone who moved was, `t` ms into the recording. */
export type PositionsLine = ['p', t: number, ...PositionSample[]];
/** A server event, exactly as the room received it. */
export type EventLine = ['e', t: number, name: ReplayEvent, payload: unknown];
/** Last line. Missing if recording was cut short. */
export type EndLine = ['end', t: number];
export type ReplayLine = PlayerLine | PositionsLine | EventLine | EndLine;

/** Time between position lines. */
export const REPLAY_SAMPLE_MS = 100;

/** Roomwide events worth keeping: everything the viewer draws. */
export const REPLAY_EVENTS = [
  'playerJoined',
  'playerLeft',
  'playerDead',
  'playerRespawned',
  'playerHealthChanged',
  'playerHitReaction',
  'playerRegen',
  'playerLevel',
  'playerEffect',
  'spawnShield',
  'kingChanged',
  'teamScores',
  'orbLevel',
  'shieldChanged',
  'shieldHit',
  'fireballSpawned',
  'fireballExploded',
  'stomped',
  'potionsState',
  'potionsAdded',
  'potionsRemoved',
  'potionTaken',
  'potionRespawned',
] as const;
export type ReplayEvent = (typeof REPLAY_EVENTS)[number];
