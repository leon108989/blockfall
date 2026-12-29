import { describe, expect, it } from 'vitest';
import { RoomManager } from '../server/rooms';

describe('RoomManager', () => {
  it('creates a room with the host on the first team', () => {
    const rm = new RoomManager();
    const room = rm.create('h', '2v2', 'Fun room');
    expect(room).toMatchObject({ name: 'Fun room', mode: '2v2', hostId: 'h', teams: [['h'], []], status: 'waiting' });
    expect(rm.roomOf('h')).toBe(room);
    expect(rm.all()).toHaveLength(1);
  });

  it('fills the smaller team as players join, and refuses when full', () => {
    const rm = new RoomManager();
    const room = rm.create('h', '2v2', 'r');
    rm.join(room.id, 'a');
    rm.join(room.id, 'b');
    rm.join(room.id, 'c');
    expect(room.teams).toEqual([['h', 'b'], ['a', 'c']]);
    expect(rm.isFull(room)).toBe(true);
    expect(rm.join(room.id, 'd')).toBe('That room is full.');
    expect(rm.join('nope', 'd')).toBe('That room no longer exists.');
  });

  it('refuses to join a room that is playing', () => {
    const rm = new RoomManager();
    const room = rm.create('h', '1v1', 'r');
    room.status = 'playing';
    expect(rm.join(room.id, 'a')).toBe('That room is already playing.');
  });

  it('lets players switch to a team with a free seat', () => {
    const rm = new RoomManager();
    const room = rm.create('h', '3v3', 'r');
    rm.join(room.id, 'a');
    expect(rm.switchTeam('a')).toBe(room);
    expect(room.teams).toEqual([['h', 'a'], []]);
    rm.join(room.id, 'b');
    rm.join(room.id, 'c');
    rm.join(room.id, 'd');
    expect(room.teams).toEqual([['h', 'a', 'd'], ['b', 'c']]);
    expect(rm.switchTeam('b')).toBeNull(); // team 0 is full
    expect(rm.switchTeam('h')).toBe(room);
    expect(room.teams).toEqual([['a', 'd'], ['b', 'c', 'h']]);
  });

  it('passes host to the next player and deletes empty rooms', () => {
    const rm = new RoomManager();
    const room = rm.create('h', '2v2', 'r');
    rm.join(room.id, 'a');
    rm.leave('h');
    expect(room.hostId).toBe('a');
    expect(rm.exists(room)).toBe(true);
    rm.leave('a');
    expect(rm.exists(room)).toBe(false);
    expect(rm.all()).toHaveLength(0);
  });

  it('moves a player out of their old room when they create or join another', () => {
    const rm = new RoomManager();
    const first = rm.create('h', '1v1', 'one');
    const second = rm.create('x', '1v1', 'two');
    rm.join(first.id, 'a');
    rm.join(second.id, 'a');
    expect(first.teams.flat()).toEqual(['h']);
    expect(rm.roomOf('a')).toBe(second);
    rm.create('a', '2v2', 'three');
    expect(second.teams.flat()).toEqual(['x']);
  });
});
