//src/game/players/players.service.ts

import { Injectable } from '@nestjs/common';

import { Player } from './players.types';

/**
 * Every room's players, in this process's memory: one object per player.
 *
 * Reads return the live object, not a copy. Change one only through this
 * service or CombatService, never keep one past the end of a room, and give
 * positions a new Vector3 rather than changing the one in place (others may
 * still be holding it). Nothing here is async, so a check and the change that
 * follows it can't be split by someone else's.
 */
@Injectable()
export class PlayersService {
  private readonly rooms = new Map<string, Record<string, Player>>();

  setPlayerInRoom(player: Player): void {
    let room = this.rooms.get(player.room);
    if (!room) this.rooms.set(player.room, (room = {}));
    room[player.playerId] = player;
  }

  getPlayerFromRoom(roomId: string, playerId: string): Player | null {
    return this.rooms.get(roomId)?.[playerId] ?? null;
  }

  /** Does nothing if the player has left. */
  updatePlayerInRoom(roomId: string, playerId: string, updates: Partial<Player>): void {
    const player = this.getPlayerFromRoom(roomId, playerId);
    if (player) Object.assign(player, updates);
  }

  /**
   * Adds `amount` to a living player's health, up to `max` (health already past
   * it is left alone). Returns the new health, or -1 when there is nothing to
   * heal: the player is dead, dying (health 0) or gone.
   */
  healIfAlive(roomId: string, playerId: string, amount: number, max: number): number {
    const player = this.getPlayerFromRoom(roomId, playerId);
    if (!player || player.isDead || player.health <= 0) return -1;
    if (player.health < max) player.health = Math.min(max, player.health + amount);
    return player.health;
  }

  deletePlayer(roomId: string, playerId: string): void {
    const room = this.rooms.get(roomId);
    if (room) delete room[playerId];
  }

  /**
   * Everyone with a body in the arena: who can be seen, hit, ranked. Leaves out
   * players who dropped a while ago but may still return (Player.bodyGone).
   * The players are live, the record holding them is the caller's own.
   */
  getAllPlayersFromRoom(roomId: string): Record<string, Player> {
    return Object.fromEntries(Object.entries(this.rooms.get(roomId) ?? {}).filter(([, p]) => !p.bodyGone));
  }

  /** Everyone with a seat, body or not: for counting real players and for saving. */
  getEveryoneInRoom(roomId: string): Record<string, Player> {
    return { ...this.rooms.get(roomId) };
  }

  /** Seats taken: bots have none. Those who dropped and may return keep theirs. */
  countRealPlayers(roomId: string): number {
    return Object.values(this.rooms.get(roomId) ?? {}).filter((p) => !p.isBot).length;
  }

  /** Everyone, bots included. */
  countPlayers(roomId: string): number {
    return Object.keys(this.rooms.get(roomId) ?? {}).length;
  }

  /** Forgets a removed room: its number will be reused. */
  clearRoom(roomId: string): void {
    this.rooms.delete(roomId);
  }
}
