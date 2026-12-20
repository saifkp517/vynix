// Every outbound in-match message (client -> server). Inbound: hooks/useArenaSocket.ts.
// Lobby traffic: hooks/useMatchmaking.ts. roomId is read from useRoomStore, never passed.
//
//   updatePositionAndCamera  TPP       { position, velocity, cameraDirection, roomId }  -- per frame, keep allocation-free
//   playerWalking            TPP       { userId }
//   playerStopped            TPP       { userId }
//   castFireball             TPP       { roomId, origin, direction, clientId }  -- direction is the unit launch
//                                      direction (already lifted for drop); clientId is echoed in 'fireballSpawned'
//   setShield                TPP       { roomId, up }
//   placeTrap                input.ts  { roomId }  -- the server enforces cooldown and the 2-trap limit
//   sendMessage              GameInfo  { roomId, userId, message }
//   ping-check               page.tsx  { t: startTime, rtt }

import type { Vector3 } from 'three';
import socket from '@/lib/socket';
import { useRoomStore } from '@/hooks/useRoomStore';

// socket.io queues emits while disconnected and replays them on the next connect,
// which would leak this match's messages into the next one. Drop them instead.
function send(event: string, payload: unknown) {
  if (socket.connected) socket.emit(event, payload);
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

export function emitPositionAndCamera(position: Vector3, velocity: Vector3, cameraDirection: Vector3) {
  const roomId = currentRoomId('updatePositionAndCamera');
  if (!roomId) return;
  send('updatePositionAndCamera', { position, velocity, cameraDirection, roomId });
}

export function emitPlayerWalking(userId: string) {
  send('playerWalking', { userId });
}

export function emitPlayerStopped(userId: string) {
  send('playerStopped', { userId });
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

export function emitSetShield(up: boolean) {
  const roomId = currentRoomId('setShield');
  if (!roomId) return;
  send('setShield', { roomId, up });
}

export function emitPlaceTrap() {
  const roomId = currentRoomId('placeTrap');
  if (!roomId) return;
  send('placeTrap', { roomId });
}

export function emitSendMessage(userId: string, message: string) {
  const roomId = currentRoomId('sendMessage');
  if (!roomId) return;
  send('sendMessage', { roomId, userId, message });
}

export function emitPing(startTime: number, rtt: number) {
  // rtt (last measured round trip) sizes the server's lag-compensation rewind.
  send('ping-check', { t: startTime, rtt });
}
