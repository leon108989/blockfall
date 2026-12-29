import { describe, expect, it } from 'vitest';
import { COLS, ROWS, createGrid } from '../shared/board';
import { findBestPlacement } from '../shared/ai';
import { PIECES } from '../shared/pieces';
import type { ServerEvent, ServerPayload } from '../shared/protocol';
import { Match, type Participant } from '../server/match';
import { Matchmaker } from '../server/matchmaker';

class FakePlayer implements Participant {
  readonly bot = false;
  readonly avatar = '';
  inbox: Array<{ event: ServerEvent; data: unknown }> = [];
  constructor(readonly id: string, readonly name = id) {}
  deliver<E extends ServerEvent>(event: E, data: ServerPayload<E>): void {
    this.inbox.push({ event, data });
  }
  received(event: ServerEvent): unknown[] {
    return this.inbox.filter((m) => m.event === event).map((m) => m.data);
  }
}

describe('Matchmaker', () => {
  it('forms 1v1, 2v2 and 3v3 matches once enough players are waiting', () => {
    const mm = new Matchmaker();
    ['a', 'b', 'c'].forEach((id) => mm.join(id, '2v2'));
    expect(mm.takeMatches()).toEqual([]);
    mm.join('d', '2v2');
    mm.join('x', '1v1');
    mm.join('y', '1v1');
    const formed = mm.takeMatches();
    expect(formed).toContainEqual({ mode: '2v2', teams: [['a', 'c'], ['b', 'd']] });
    expect(formed).toContainEqual({ mode: '1v1', teams: [['x'], ['y']] });
    expect(mm.sizes()).toEqual({ '1v1': 0, '2v2': 0, '3v3': 0 });
  });

  it('lets players leave or switch queues', () => {
    const mm = new Matchmaker();
    mm.join('a', '3v3');
    mm.join('a', '1v1');
    expect(mm.modeOf('a')).toBe('1v1');
    expect(mm.leave('a')).toBe(true);
    expect(mm.sizes()['1v1']).toBe(0);
  });
});

describe('Match', () => {
  function threeVsThree() {
    const players = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'].map((id) => new FakePlayer(id));
    const ended: Match[] = [];
    const match = new Match('3v3', [players.slice(0, 3), players.slice(3)], (m) => ended.push(m), () => 0.5);
    match.start();
    return { players, match, ended };
  }

  it('gives every player their own piece seed and their team index', () => {
    const { players } = threeVsThree();
    const starts = players.map((p) => p.received('match:start')[0] as { seed: number; yourTeam: number });
    expect(new Set(starts.map((s) => s.seed)).size).toBe(6);
    expect(starts.map((s) => s.yourTeam)).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('rotates one attacker\'s garbage across living opponents', () => {
    const { players, match } = threeVsThree();
    const [a1, , , b1, b2, b3] = players;
    match.onAttack('a1', 2);
    match.onAttack('a1', 3);
    match.onAttack('a1', 4);
    expect(b1.received('game:garbage')).toEqual([{ from: 'a1', lines: 2, hole: COLS / 2 }]);
    expect(b2.received('game:garbage')).toHaveLength(1);
    expect(b3.received('game:garbage')).toHaveLength(1);
    expect(a1.received('game:garbage')).toHaveLength(0);

    match.onTopout('b2');
    match.onAttack('a1', 2);
    match.onAttack('a1', 2);
    expect(b2.received('game:garbage')).toHaveLength(1);
  });

  it('ignores invalid attacks and attacks from eliminated players', () => {
    const { players, match } = threeVsThree();
    match.onAttack('a1', 99);
    match.onAttack('a1', 0);
    match.onTopout('a2');
    match.onAttack('a2', 2);
    expect(players.slice(3).every((p) => p.received('game:garbage').length === 0)).toBe(true);
  });

  it('ends when a whole team is eliminated and reports the winner', () => {
    const { players, match, ended } = threeVsThree();
    match.onTopout('b1');
    match.onTopout('b2');
    expect(ended).toHaveLength(0);
    match.onTopout('b3');
    expect(ended).toEqual([match]);
    expect(players[0].received('match:end')[0]).toMatchObject({ winner: 0 });
  });

  it('a disconnect counts as elimination', () => {
    const players = [new FakePlayer('a'), new FakePlayer('b')];
    const match = new Match('1v1', [[players[0]], [players[1]]]);
    match.start();
    match.onLeave('b');
    expect(players[0].received('match:end')[0]).toMatchObject({ winner: 0 });
  });
});

describe('spectators', () => {
  const board = (score: number) => ({ cells: '0'.repeat(200), pending: 0, next: [1], lines: 0, sent: 0, score });

  it('get the latest boards on arrival, then every board, attack and the result', () => {
    const a = new FakePlayer('a');
    const b = new FakePlayer('b');
    const match = new Match('1v1', [[a], [b]], () => {}, () => 0.5);
    match.start();
    match.onBoard('a', board(100));
    match.onTopout('b');

    const seen = new FakePlayer('watcher');
    // A finished match can't be watched.
    expect(match.addSpectator('w', seen.deliver.bind(seen), 'x')).toBeNull();

    const c = new FakePlayer('c');
    const d = new FakePlayer('d');
    const live = new Match('1v1', [[c], [d]], () => {}, () => 0.5);
    live.start();
    live.onBoard('c', board(40));
    const begin = live.addSpectator('w', seen.deliver.bind(seen), 'My room')!;
    expect(begin.title).toBe('My room');
    expect(begin.boards.c.score).toBe(40);
    expect(begin.teams.map((t) => t.map((p) => p.id))).toEqual([['c'], ['d']]);
    expect(begin.eliminated).toEqual([]);

    live.onBoard('d', board(7));
    live.onAttack('c', 2);
    live.onTopout('d');
    expect(seen.received('game:board')).toEqual([{ id: 'd', board: board(7) }]);
    expect(seen.received('game:attack')).toHaveLength(1);
    expect(seen.received('game:garbage')).toHaveLength(0);
    expect(seen.received('game:eliminated')).toEqual([{ id: 'd' }]);
    expect(seen.received('match:end')).toEqual([expect.objectContaining({ winner: 0 })]);
    expect(live.spectatorCount).toBe(0);
  });

  it('stop receiving events once removed', () => {
    const c = new FakePlayer('c');
    const d = new FakePlayer('d');
    const live = new Match('1v1', [[c], [d]]);
    live.start();
    const seen = new FakePlayer('watcher');
    live.addSpectator('w', seen.deliver.bind(seen), 'Matchmaking');
    live.removeSpectator('w');
    live.onBoard('c', board(1));
    live.onTopout('d');
    expect(seen.inbox).toEqual([]);
  });
});

describe('bot AI', () => {
  it('takes a line clear when one is available', () => {
    const g = createGrid();
    for (let c = 0; c < COLS; c++) if (c < 3 || c > 6) g[ROWS - 1][c] = 1;
    const best = findBestPlacement(g, PIECES[0].matrix, 1);
    expect(best).not.toBeNull();
    expect(best!.x).toBe(3);
    expect(best!.matrix[1]).toEqual([1, 1, 1, 1]);
  });
});
