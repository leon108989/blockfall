import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthError, Accounts, cleanSettings } from '../server/accounts';
import { openDatabase, type Db } from '../server/db';
import { authTokens, users } from '../server/db/schema';
import { type FinishedMatch, History, eloChange, isRated } from '../server/history';

let db: Db;
let close: () => void;
let clock = 1_000_000;
const now = () => clock;
const guestProfile = { name: 'Ana', avatar: '🦊' };
const noSettings = { keys: null, muted: false };

beforeEach(async () => {
  ({ db, close } = await openDatabase(':memory:'));
  clock = 1_000_000;
});
afterEach(() => close());

describe('Accounts', () => {
  it('signs up, then finds the account by its token', async () => {
    const accounts = new Accounts(db, now);
    const { token, user } = await accounts.signUp('  Ana_1 ', 'secret12', guestProfile, noSettings);
    expect(user).toMatchObject({ username: 'ana_1', displayName: 'Ana', avatar: '🦊' });
    expect(await accounts.userForToken(token)).toEqual(user);
    // Only a hash of the token is stored, and no plain password.
    const stored = await db.select().from(authTokens).all();
    expect(stored[0].tokenHash).not.toBe(token);
    const row = await db.select().from(users).get();
    expect(row!.passwordHash).toMatch(/^scrypt\$/);
    expect(row!.passwordHash).not.toContain('secret12');
  });

  it('refuses bad or taken usernames and short passwords', async () => {
    const accounts = new Accounts(db, now);
    await expect(accounts.signUp('a', 'secret12', guestProfile, noSettings)).rejects.toThrow(AuthError);
    await expect(accounts.signUp('ana', '123', guestProfile, noSettings)).rejects.toThrow(/at least 6/);
    await accounts.signUp('ana', 'secret12', guestProfile, noSettings);
    await expect(accounts.signUp('ANA', 'other123', guestProfile, noSettings)).rejects.toThrow(/taken/);
  });

  it('logs in with the right password only, and locks after many wrong tries', async () => {
    const accounts = new Accounts(db, now);
    await accounts.signUp('ana', 'secret12', guestProfile, noSettings);
    await expect(accounts.logIn('ana', 'wrong123')).rejects.toThrow(/Wrong username or password/);
    await expect(accounts.logIn('nobody', 'secret12')).rejects.toThrow(/Wrong username or password/);
    const ok = await accounts.logIn('Ana', 'secret12');
    expect(ok.user.username).toBe('ana');
    for (let i = 0; i < 8; i++) await accounts.logIn('ana', 'nope').catch(() => {});
    await expect(accounts.logIn('ana', 'secret12')).rejects.toThrow(/Too many tries/);
    clock += 11 * 60 * 1000;
    await expect(accounts.logIn('ana', 'secret12')).resolves.toBeTruthy();
  });

  it('logging out or expiry ends a token; using it extends it', async () => {
    const accounts = new Accounts(db, now);
    const a = await accounts.signUp('ana', 'secret12', guestProfile, noSettings);
    const b = await accounts.logIn('ana', 'secret12');
    await accounts.logOut(a.token);
    expect(await accounts.userForToken(a.token)).toBeNull();
    expect(await accounts.userForToken(b.token)).not.toBeNull(); // other device still signed in
    clock += 29 * 24 * 3600 * 1000;
    expect(await accounts.userForToken(b.token)).not.toBeNull(); // used: 30 more days
    clock += 31 * 24 * 3600 * 1000;
    expect(await accounts.userForToken(b.token)).toBeNull();
    expect(await accounts.userForToken('short')).toBeNull();
  });

  it('saves profile changes and settings', async () => {
    const accounts = new Accounts(db, now);
    const { user } = await accounts.signUp('ana', 'secret12', guestProfile, { keys: { left: 'KeyJ' }, muted: true });
    expect(await accounts.getSettings(user.id)).toEqual({ keys: { left: 'KeyJ' }, muted: true });
    await accounts.saveSettings(user.id, { keys: null, muted: false });
    expect(await accounts.getSettings(user.id)).toEqual({ keys: null, muted: false });
    await accounts.updateProfile(user.id, 'Ana B', '🐼');
    const { token } = await accounts.logIn('ana', 'secret12');
    expect(await accounts.userForToken(token)).toMatchObject({ displayName: 'Ana B', avatar: '🐼' });
  });

  it('cleans settings sent by a client', () => {
    expect(cleanSettings({ keys: { left: 'KeyA', 'bad key': 'KeyB', right: '<script>' }, muted: 'yes' }))
      .toEqual({ keys: { left: 'KeyA' }, muted: false });
    expect(cleanSettings(null)).toEqual({ keys: null, muted: false });
  });
});

describe('History', () => {
  async function twoUsers() {
    const accounts = new Accounts(db, now);
    const ana = (await accounts.signUp('ana', 'secret12', { name: 'Ana', avatar: '' }, noSettings)).user;
    const ben = (await accounts.signUp('ben', 'secret12', { name: 'Ben', avatar: '' }, noSettings)).user;
    return { ana, ben };
  }
  const player = (userId: number | null, name: string, score = 100, bot = false) =>
    ({ userId, name, avatar: '', bot, score, lines: 4, sent: 2 });
  const finished = (over: Partial<FinishedMatch>): FinishedMatch => ({
    id: 'm1', mode: '1v1', kind: 'queue', title: 'Matchmaking', startedAt: 10, endedAt: 70, winner: 0, teams: [], ...over,
  });

  it('team Elo: equal teams move 16, an upset moves more', () => {
    expect(eloChange(1000, 1000, 0)).toBe(16);
    expect(eloChange(1000, 1000, 1)).toBe(-16);
    expect(eloChange(900, 1100, 0)).toBeGreaterThan(16);
  });

  it('only rates real contests', () => {
    const humans = [[player(1, 'Ana')], [player(2, 'Ben')]];
    expect(isRated(finished({ teams: humans }))).toBe(true);
    expect(isRated(finished({ teams: humans, kind: 'practice' }))).toBe(false);
    expect(isRated(finished({ teams: humans, winner: -1 }))).toBe(false);
    expect(isRated(finished({ teams: [[player(1, 'Ana')], [player(null, 'Bot', 0, true)]] }))).toBe(false);
    expect(isRated(finished({ teams: [[player(null, 'Guest')], [player(null, 'Guest 2')]] }))).toBe(false);
  });

  it('records a match, updates stats and ratings, and shows it in profile, leaderboard and match views', async () => {
    const { ana, ben } = await twoUsers();
    const history = new History(db);
    const changes = await history.record(finished({ teams: [[player(ana.id, 'Ana', 500)], [player(ben.id, 'Ben', 200)]] }));
    expect(changes.get(ana.id)).toEqual({ before: 1000, after: 1016 });
    expect(changes.get(ben.id)).toEqual({ before: 1000, after: 984 });

    const profile = (await history.profile(ana.id))!;
    expect(profile.stats).toEqual({ games: 1, wins: 1, lines: 4, sent: 2, bestScore: 500, rating: 1016 });
    expect(profile.recent).toEqual([expect.objectContaining({ id: 'm1', won: true, score: 500, ratingChange: 16 })]);

    const board = await history.leaderboard();
    expect(board.map((r) => [r.rank, r.name, r.rating])).toEqual([[1, 'Ana', 1016], [2, 'Ben', 984]]);

    const record = (await history.match('m1'))!;
    expect(record.rated).toBe(true);
    expect(record.teams[1][0]).toMatchObject({ name: 'Ben', ratingBefore: 1000, ratingAfter: 984 });
    expect(await history.match('nope')).toBeNull();
  });

  it('practice with bots counts for stats but not rating; guests are stored by name', async () => {
    const { ana } = await twoUsers();
    const history = new History(db);
    const changes = await history.record(finished({
      id: 'p1', kind: 'practice', teams: [[player(ana.id, 'Ana', 300), player(null, 'Guest')], [player(null, 'Bot Ace', 50, true)]],
    }));
    expect(changes.size).toBe(0);
    const profile = (await history.profile(ana.id))!;
    expect(profile.stats).toMatchObject({ games: 1, wins: 1, rating: 1000, bestScore: 300 });
    expect(profile.recent[0].ratingChange).toBeNull();
    const record = (await history.match('p1'))!;
    expect(record.teams[0].map((p) => p.name)).toEqual(['Ana', 'Guest']);
    expect(record.teams[1][0]).toMatchObject({ bot: true, userId: null });
  });
});
