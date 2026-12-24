// Every outbound in-match message (client -> server). Inbound: hooks/useArenaSocket.ts.
// Lobby traffic: hooks/useMatchmaking.ts. roomId is read from useRoomStore, never passed.
//
//   updatePositionAndCamera  TPP       { position, velocity, cameraDirection, moving, roomId }  -- at most 20 a second (POSITION_SEND_MS), plus slam start/landing
//   playerWalking            TPP       {}  -- the server adds who we are
//   playerStopped            TPP       {}
//   castFireball             TPP       { roomId, origin, direction, clientId }  -- direction is the unit launch
//                                      direction (fireballs fly straight); clientId is echoed in 'fireballSpawned'
//   slam                     TPP       { roomId }  -- a stomper's slam starts; the drop from here multiplies its damage
//   stomp                    TPP       { roomId }  -- a stomper's slam landed; the server uses the position it has
//   setShield                TPP       { roomId, up }
//   ping-check               page.tsx  { t: startTime, rtt }

import type { Vector3 } from 'three';
import { arenaSocket } from '@/lib/arenaSocket';
import { useRoomStore } from '@/hooks/useRoomStore';

// socket.io queues emits while disconnected and replays them on the next connect,
// which would leak this match's messages into the next one. Drop them instead.
function send(event: string, payload: unknown) {
  const socket = arenaSocket();
  if (live && socket.connected) socket.emit(event, payload);
}

// Off while the match page is getting (back) into its arena (hooks/useMatchLost.ts):
// after a dropped connection this page may be somewhere else than the server has us.
let live = true;
export function setArenaLive(on: boolean) {
  live = on;
}

// The arena page publishes roomId on mount. If it's missing, the match isn't
// really running -- drop the emit rather than send it to an empty room.
function currentRoomId(event: string): string | null {
  const roomId = useRoomStore.getState().roomId;
  if (!roomId) {
    console.error(`[arenaEmit] "${event}" dropped: roomId not set`);
    return null;
  }
  return roomId;
}

export function emitPositionAndCamera(position: Vector3, velocity: Vector3, cameraDirection: Vector3, moving: boolean) {
  const roomId = currentRoomId('updatePositionAndCamera');
  if (!roomId) return;
  send('updatePositionAndCamera', { position, velocity, cameraDirection, roomId });
}

export function emitPlayerWalking() {
  send('playerWalking', {});
}

export function emitPlayerStopped() {
  send('playerStopped', {});
}

export function emitCastFireball(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
  clientId: string,
) {
  const roomId = currentRoomId('castFireball');
  if (!roomId) return;
  send('castFireball', {
    roomId,
    origin: { x: origin.x, y: origin.y, z: origin.z },
    direction: { x: direction.x, y: direction.y, z: direction.z },
    clientId,
  });
}

export function emitSlam() {
  const roomId = currentRoomId('slam');
  if (!roomId) return;
  send('slam', { roomId });
}

export function emitStomp() {
  const roomId = currentRoomId('stomp');
  if (!roomId) return;
  send('stomp', { roomId });
}

export function emitSetShield(up: boolean) {
  const roomId = currentRoomId('setShield');
  if (!roomId) return;
  send('setShield', { roomId, up });
}

export function emitPing(startTime: number, rtt: number) {
  // rtt (last measured round trip) sizes the server's lag-compensation rewind.
  send('ping-check', { t: startTime, rtt });
}
