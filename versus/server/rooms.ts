import { randomUUID } from 'node:crypto';
import { MODES, type Mode } from '../shared/config';

export interface Room {
  id: string;
  name: string;
  mode: Mode;
  hostId: string;
  /** Player ids per team. */
  teams: [string[], string[]];
  status: 'waiting' | 'playing';
}

/** Player-made rooms: create, join, switch team, leave. No networking here, so it is easy to test. */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private memberOf = new Map<string, string>(); // player id -> room id

  create(hostId: string, mode: Mode, name: string): Room {
    this.leave(hostId);
    const room: Room = { id: randomUUID().slice(0, 8), name, mode, hostId, teams: [[hostId], []], status: 'waiting' };
    this.rooms.set(room.id, room);
    this.memberOf.set(hostId, room.id);
    return room;
  }

  /** Joins the team with fewer players. Returns an error message, or the room. */
  join(roomId: string, id: string): Room | string {
    const room = this.rooms.get(roomId);
    if (!room) return 'That room no longer exists.';
    if (this.memberOf.get(id) === roomId) return room;
    if (room.status !== 'waiting') return 'That room is already playing.';
    const size = MODES[room.mode];
    if (room.teams[0].length >= size && room.teams[1].length >= size) return 'That room is full.';
    this.leave(id);
    const team = room.teams[0].length <= room.teams[1].length && room.teams[0].length < size ? 0 : 1;
    room.teams[team].push(id);
    this.memberOf.set(id, room.id);
    return room;
  }

  /** Moves a player to the other team if it has a free seat. */
  switchTeam(id: string): Room | null {
    const room = this.roomOf(id);
    if (!room || room.status !== 'waiting') return null;
    const from = room.teams[0].includes(id) ? 0 : 1;
    const to = 1 - from;
    if (room.teams[to].length >= MODES[room.mode]) return null;
    room.teams[from] = room.teams[from].filter((p) => p !== id);
    room.teams[to].push(id);
    return room;
  }

  /** Removes a player from their room. Returns the room (null if they were in none). */
  leave(id: string): Room | null {
    const room = this.roomOf(id);
    if (!room) return null;
    this.memberOf.delete(id);
    room.teams = [room.teams[0].filter((p) => p !== id), room.teams[1].filter((p) => p !== id)];
    const left = [...room.teams[0], ...room.teams[1]];
    if (left.length === 0) this.rooms.delete(room.id);
    else if (room.hostId === id) room.hostId = left[0];
    return room;
  }

  roomOf(id: string): Room | null {
    const roomId = this.memberOf.get(id);
    return roomId ? this.rooms.get(roomId) ?? null : null;
  }

  get(roomId: string): Room | null {
    return this.rooms.get(roomId) ?? null;
  }

  exists(room: Room): boolean {
    return this.rooms.get(room.id) === room;
  }

  isFull(room: Room): boolean {
    const size = MODES[room.mode];
    return room.teams[0].length === size && room.teams[1].length === size;
  }

  members(room: Room): string[] {
    return [...room.teams[0], ...room.teams[1]];
  }

  all(): Room[] {
    return [...this.rooms.values()];
  }
}
