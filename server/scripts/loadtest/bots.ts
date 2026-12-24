/**
 * Load test players: the game's own bots (BotsService, unchanged) playing from
 * outside the server, each over its own connection like a real player.
 *
 * BotsService decides as it does in the game, every BOT_TICK_MS. What it asks of
 * the server's services is answered here from what the player's socket has been
 * told, and what it does goes out as the messages the real client sends. Between
 * two decisions the bot glides, telling the server where it is every SEND_MS.
 *
 * Run by run.sh. Settings come from the environment: URL, ROOMS, FIRST_ROOM,
 * PLAYERS, SEND_MS, WARMUP_S, MEASURE_S, OUT.
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { io, type Socket } from 'socket.io-client';
import { Vector3 } from 'three';

import { BOT_TICK_MS } from '../../src/game/bots/bots.constants';
import { BotsService } from '../../src/game/bots/bots.service';
import { PhysicsService } from '../../src/game/physics/physics.service';
import { PLAYER_HEIGHT, type Player } from '../../src/game/players/players.types';
import { TerrainService } from '../../src/game/terrain/terrain.service';
import { FIREBALL_MANA_COST, MANA_MAX } from '../../../shared/mana';
import { SPEED_MULTIPLIER } from '../../../shared/potions';
import { STOMP_MANA_COST } from '../../../shared/stomp';

const env = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
const URL = process.env.URL ?? 'http://127.0.0.1:4100';
const ROOMS = env('ROOMS', 1);
const FIRST_ROOM = env('FIRST_ROOM', 0);
const PLAYERS = env('PLAYERS', 10);
const SEND_MS = env('SEND_MS', 50);
const WARMUP_S = env('WARMUP_S', 8);
const MEASURE_S = env('MEASURE_S', 30);
const PING_MS = 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = ({ x, y, z }: Vector3) => ({ x, y, z });
const vector = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z);

interface Bot {
  id: string;
  room: Room;
  socket: Socket;
  /** What BotsService sees and moves. Everyone in a room sees the same, up to date. */
  player: Player;
  mana: number;
  knockback: Vector3 | null;
  speedUntil: number;
  // The glide from one decision to the next.
  from: Vector3;
  movedAt: number;
  velocity: Vector3;
  walking: boolean;
  nextSendAt: number;
}

interface Room {
  id: string;
  bots: Map<string, Bot>;
  potions: Map<string, { id: string; type: string; x: number; z: number }>;
}

const bots = new Map<string, Bot>();
const count = { sent: 0, moves: 0, received: 0, fireballs: 0, stomps: 0, deaths: 0, disconnects: 0, corrections: 0, aliveMs: 0 };
let pings: number[] = [];

function send(bot: Bot, event: string, payload?: unknown) {
  if (!bot.socket.connected) return;
  count.sent++;
  bot.socket.emit(event, payload);
}

// ── The server's services, as the bots use them ─────────────────────────────

/** Where the bot is right now, on its way from one decision to the next. */
function positionNow(bot: Bot, now = performance.now()): Vector3 {
  return bot.from.clone().lerp(bot.player.position, Math.min(1, (now - bot.movedAt) / BOT_TICK_MS));
}

function sendPosition(bot: Bot, position: Vector3) {
  physics.recordPosition(bot.id, position);
  count.moves++;
  send(bot, 'updatePositionAndCamera', {
    position: plain(position),
    velocity: plain(bot.velocity),
    cameraDirection: plain(bot.player.cameraDirection),
    roomId: bot.room.id,
  });
}

/** A slam is measured from the position the server has: get there first, as the client does. */
function arrive(bot: Bot) {
  bot.from.copy(bot.player.position);
  sendPosition(bot, bot.player.position);
}

let spawned: Player | null = null; // the last bot BotsService made, see newBrain
const players = {
  getAllPlayersFromRoom: (roomId: string) => roomPlayers(roomId),
  setPlayerInRoom: (player: Player) => void (spawned = player),
};
const movement = {
  move: (_s: unknown, _r: string, mover: { id: string }, position: Vector3, _v: Vector3, camera: Vector3) => {
    const bot = bots.get(mover.id)!;
    const now = performance.now();
    bot.from = positionNow(bot, now);
    bot.movedAt = now;
    bot.velocity = position.clone().sub(bot.from).multiplyScalar(1000 / BOT_TICK_MS);
    bot.player.position = position.clone();
    bot.player.cameraDirection = camera.clone();
    const walking = Math.hypot(bot.velocity.x, bot.velocity.z) > 0.5;
    if (walking !== bot.walking) send(bot, walking ? 'playerWalking' : 'playerStopped', {});
    bot.walking = walking;
  },
};
const combat = {
  // The server ends spawn shields, from the moves it sees.
  notePlayerMoved: () => {},
  shieldSpawn: () => {},
  setShield: (_r: string, id: string, up: boolean) => {
    const bot = bots.get(id)!;
    bot.player.shieldUp = up;
    send(bot, 'setShield', { roomId: bot.room.id, up });
  },
  takeKnockback: (id: string) => {
    const bot = bots.get(id)!;
    const impulse = bot.knockback;
    bot.knockback = null;
    return impulse;
  },
};
const fireballs = {
  castFireball: ({ id }: { id: string }, cast: object) => {
    const bot = bots.get(id)!;
    count.fireballs++;
    bot.mana -= FIREBALL_MANA_COST; // the server corrects it
    send(bot, 'castFireball', { ...cast, clientId: `${id}-${count.fireballs}` });
  },
};
const stomps = {
  startSlam: (id: string) => {
    const bot = bots.get(id)!;
    arrive(bot);
    send(bot, 'slam', { roomId: bot.room.id });
  },
  stomp: (_r: string, { id }: { id: string }) => {
    const bot = bots.get(id)!;
    count.stomps++;
    bot.mana -= STOMP_MANA_COST;
    arrive(bot);
    send(bot, 'stomp', { roomId: bot.room.id });
  },
};
const mana = {
  manaOf: (id: string) => bots.get(id)!.mana,
  canSpend: (id: string, amount: number) => bots.get(id)!.mana >= amount,
};
const potions = {
  speedMultiplier: (id: string) => ((bots.get(id)?.speedUntil ?? 0) > Date.now() ? SPEED_MULTIPLIER : 1),
  nearestSpot: (roomId: string, x: number, z: number, types: string[], max: number) => {
    let best: { x: number; z: number } | null = null;
    for (const box of rooms.get(roomId)?.potions.values() ?? []) {
      const distance = Math.hypot(box.x - x, box.z - z);
      if (types.includes(box.type) && distance < max) [best, max] = [box, distance];
    }
    return best;
  },
};
const nobody = { to: () => ({ emit: () => {} }) }; // a socket server with no one on it

const terrain = new TerrainService();
const physics = new PhysicsService(players as never, terrain);
const brain = new BotsService(
  players as never, movement as never, physics, combat as never, fireballs as never,
  terrain, potions as never, {} as never, mana as never, stomps as never,
);
// The parts of BotsService the game reaches through its own room loop.
const inner = brain as unknown as {
  botStates: Map<string, { roomId: string }>;
  spawnBot(roomId: string, server: unknown): void;
  tickBot(roomId: string, id: string, bot: Player, all: [string, Player][], cluster: Vector3, server: unknown): void;
  computeClusterCentroid(all: Player[]): Vector3;
};

/** A new bot as the game makes them (speed, aim, nerve), before it has a connection. */
function newBrain() {
  inner.spawnBot('none', nobody);
  const player = spawned!;
  const state = inner.botStates.get(player.playerId)!;
  inner.botStates.delete(player.playerId);
  return { player, state };
}

// ── Rooms ───────────────────────────────────────────────────────────────────

const rooms = new Map<string, Room>();
const roomPlayers = (roomId: string): Record<string, Player> =>
  Object.fromEntries([...(rooms.get(roomId)?.bots ?? [])].map(([id, bot]) => [id, { ...bot.player }]));

function ask<T>(socket: Socket, event: string, body?: unknown): Promise<T> {
  return socket.timeout(20_000).emitWithAck(event, body).then((reply: T & { error?: string }) => {
    if (reply?.error) throw new Error(`${event}: ${reply.error}`);
    return reply;
  });
}

async function connect(token?: string): Promise<Socket> {
  const socket = io(URL, { auth: { token }, forceNew: true, reconnection: false });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

/** Only logged-in players can host. The account lives in the test's own throwaway database. */
async function hostToken(index: number): Promise<string> {
  const response = await fetch(`${URL}/accounts/signup`, {
    method: 'POST',
    // Sign-ups are limited per address.
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${index >> 8}.${index & 255}` },
    body: JSON.stringify({ username: `loadhost${index}`, password: crypto.randomUUID() }),
  });
  const body = (await response.json()) as { token?: string; message?: string };
  if (!body.token) throw new Error(`Could not sign up a host: ${body.message}`);
  return body.token;
}

async function addPlayer(room: Room | null, index: number): Promise<Room> {
  const { player, state } = newBrain();
  const socket = await connect(room ? undefined : await hostToken(index));
  let id = ''; // Player.playerId, given with the room
  socket.on('disconnect', () => count.disconnects++);
  socket.onAny(() => count.received++);

  // Before joining, so nothing the server says on the way in is missed.
  const bot: Bot = {
    id, socket, player, room: room!, mana: MANA_MAX, knockback: null, speedUntil: 0,
    from: player.position.clone(), movedAt: 0, velocity: new Vector3(), walking: false, nextSendAt: 0,
  };
  const stand = (at: { x: number; y: number; z: number }) => {
    player.position = vector(at);
    player.position.y = terrain.getHeight(at.x, at.z) + PLAYER_HEIGHT;
    bot.from = player.position.clone();
    bot.velocity.set(0, 0, 0);
  };
  const boxes = (spots: { id: string; type: string; x: number; z: number }[]) => {
    for (const spot of spots) bot.room?.potions.set(spot.id, spot);
  };
  socket.on('roomAssigned', (e) => void (id = bot.id = e.playerId));
  socket.on('spawnPoint', stand);
  // The server refused a move: a sign that its movement check is too strict, as these bots don't cheat.
  socket.on('positionCorrection', (e) => {
    count.corrections++;
    player.position = vector(e.position);
    bot.from = player.position.clone();
    bot.velocity.set(0, 0, 0);
  });
  socket.on('playerHealthChanged', (e) => void (e.id === id && (player.health = e.health)));
  socket.on('playerDead', (e) => {
    if (e.victimId !== id) return;
    count.deaths++;
    player.isDead = true;
    player.health = 0;
    player.shieldUp = false;
  });
  socket.on('playerRespawned', (e) => {
    if (e.id !== id) return;
    stand(e.position);
    player.health = e.health;
    player.isDead = false;
    bot.knockback = null;
  });
  socket.on('shieldChanged', (e) => void (e.id === id && (player.shieldUp = e.up)));
  socket.on('manaChanged', (e) => void (bot.mana = e.mana));
  socket.on('knockback', (e) => void (bot.knockback = (bot.knockback ?? new Vector3()).add(vector(e.impulse))));
  socket.on('playerEffect', (e) => {
    if (e.id === id && e.effect === 'speed') bot.speedUntil = Date.now() + e.durationMs;
  });
  socket.on('potionsSnapshot', (e) => boxes(e.spots));
  socket.on('potionsState', (e) => boxes(e.spots));
  socket.on('potionsAdded', (e) => boxes(e.spots));
  socket.on('potionsRemoved', (e) => e.spotIds.forEach((spot: string) => bot.room.potions.delete(spot)));
  socket.on('potionTaken', (e) => void bot.room.potions.delete(e.spotId));
  socket.on('pong-check', (sentAt: number) => void pings.push(performance.now() - sentAt));

  if (room) {
    await ask(socket, 'rooms:join', { roomId: room.id });
  } else {
    const made = await ask<{ room: { roomId: string } }>(socket, 'rooms:create', {
      visibility: 'public', mode: 'ffa',
    });
    room = { id: made.room.roomId, bots: new Map(), potions: new Map() };
    rooms.set(room.id, room);
  }
  Object.assign(player, { playerId: id, room: room.id });
  bot.room = room;
  bots.set(id, bot);
  room.bots.set(id, bot);
  state.roomId = room.id; // it only leaps when its room has space for one more in the air
  inner.botStates.set(id, state);
  return room;
}

/** One decision for every living bot in the room: BotsService.tickRoom without its housekeeping. */
function tickRoom(room: Room) {
  const all = Object.entries(roomPlayers(room.id));
  const cluster = inner.computeClusterCentroid(all.map(([, p]) => p));
  for (const [id, player] of all) {
    if (!player.isDead) inner.tickBot(room.id, id, player, all, cluster, nobody);
  }
}

/** Sends every position that is due. Late timers are made up for, so the rate holds. */
let lastDue = 0;
function sendDue() {
  const now = performance.now();
  const passed = lastDue ? now - lastDue : 0;
  lastDue = now;
  for (const bot of bots.values()) {
    if (!bot.player.isDead) count.aliveMs += passed;
    if (now < bot.nextSendAt) continue;
    bot.nextSendAt = Math.max(bot.nextSendAt + SEND_MS, now - SEND_MS);
    if (!bot.player.isDead) sendPosition(bot, positionNow(bot, now));
  }
}

async function main() {
  for (let r = 0; r < ROOMS; r++) {
    let room: Room | null = null;
    for (let i = 0; i < PLAYERS; i++) room = await addPlayer(room, FIRST_ROOM + r);
    await ask([...room!.bots.values()][0].socket, 'rooms:start');
    // Spread out, as rooms started by people would be.
    setTimeout(() => setInterval(() => tickRoom(room!), BOT_TICK_MS), Math.random() * BOT_TICK_MS);
    for (const bot of room!.bots.values()) {
      bot.nextSendAt = performance.now() + Math.random() * SEND_MS;
      send(bot, 'requestPotions');
      setTimeout(() => setInterval(() => send(bot, 'ping-check', { t: performance.now(), rtt: pings.at(-1) ?? 0 }), PING_MS), Math.random() * PING_MS);
    }
  }
  setInterval(sendDue, 4);

  // Wait for the runner, so every process measures the same stretch.
  process.stdout.write('ready\n');
  await new Promise((resolve) => process.stdin.once('data', resolve));
  await sleep(WARMUP_S * 1000);

  const before = { ...count };
  const from = performance.now();
  const cpu = process.cpuUsage();
  const startedAt = Date.now();
  pings = [];
  await sleep(MEASURE_S * 1000);
  const seconds = (performance.now() - from) / 1000;
  const used = process.cpuUsage(cpu);
  const during = Object.fromEntries(Object.entries(count).map(([k, n]) => [k, n - before[k as keyof typeof count]]));
  writeFileSync(process.env.OUT!, JSON.stringify({
    startedAt, endedAt: Date.now(), seconds, players: bots.size, ...during, pings,
    cpu: (used.user + used.system) / 1e4 / seconds,
  }));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
