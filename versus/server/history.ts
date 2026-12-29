import { asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Mode } from '../shared/config';
import type { LeaderboardRow, MatchRecord, MatchListItem, PlayerProfile } from '../shared/protocol';
import type { Db } from './db';
import { matchPlayers, matches, userStats, users } from './db/schema';

export const START_RATING = 1000;
const K = 32;

export interface FinishedMatch {
  id: string;
  mode: Mode;
  kind: MatchRecord['kind'];
  title: string;
  startedAt: number;
  endedAt: number;
  /** Winning team index, or -1. */
  winner: number;
  teams: Array<Array<{
    userId: number | null; name: string; avatar: string; bot: boolean; score: number; lines: number; sent: number;
  }>>;
}

/**
 * Team Elo: each team counts as its players' average rating (guests count as START_RATING),
 * and every signed-in player on a team moves by the same amount.
 * Returns the change for team 0; team 1 gets the opposite.
 */
export function eloChange(team0: number, team1: number, winner: 0 | 1): number {
  const expected0 = 1 / (1 + 10 ** ((team1 - team0) / 400));
  return Math.round(K * ((winner === 0 ? 1 : 0) - expected0));
}

/** Only real contests change ratings: not practice, no bots, and a winner. */
export function isRated(m: FinishedMatch): boolean {
  return m.kind !== 'practice' && m.winner >= 0 && m.teams.length === 2
    && m.teams.every((t) => t.length > 0 && t.every((p) => !p.bot))
    && m.teams.some((t) => t.some((p) => p.userId !== null));
}

export class History {
  constructor(private db: Db) {}

  /**
   * Saves a finished match and updates every signed-in player's stats and rating, in one transaction.
   * Returns each signed-in player's rating before and after (only for rated matches).
   */
  async record(m: FinishedMatch): Promise<Map<number, { before: number; after: number }>> {
    const changes = new Map<number, { before: number; after: number }>();
    const rated = isRated(m);
    const userIds = [...new Set(m.teams.flat().flatMap((p) => (p.userId === null ? [] : [p.userId])))];

    await this.db.transaction(async (tx) => {
      const ratings = new Map<number, number>();
      if (userIds.length > 0) {
        for (const userId of userIds) await tx.insert(userStats).values({ userId }).onConflictDoNothing().run();
        const rows = await tx.select({ userId: userStats.userId, rating: userStats.rating }).from(userStats)
          .where(inArray(userStats.userId, userIds)).all();
        for (const r of rows) ratings.set(r.userId, r.rating);
      }

      if (rated) {
        const avg = (t: FinishedMatch['teams'][number]) =>
          t.reduce((sum, p) => sum + (p.userId === null ? START_RATING : ratings.get(p.userId)!), 0) / t.length;
        const delta0 = eloChange(avg(m.teams[0]), avg(m.teams[1]), m.winner as 0 | 1);
        m.teams.forEach((team, i) => {
          for (const p of team) {
            if (p.userId === null) continue;
            const before = ratings.get(p.userId)!;
            changes.set(p.userId, { before, after: Math.max(0, before + (i === 0 ? delta0 : -delta0)) });
          }
        });
      }

      await tx.insert(matches).values({
        id: m.id, mode: m.mode, kind: m.kind, title: m.title, startedAt: m.startedAt, endedAt: m.endedAt,
        winnerTeam: m.winner, rated,
      }).run();

      for (const [team, players] of m.teams.entries()) {
        for (const p of players) {
          const won = team === m.winner;
          const change = p.userId === null ? undefined : changes.get(p.userId);
          await tx.insert(matchPlayers).values({
            matchId: m.id, userId: p.userId, name: p.name, avatar: p.avatar, bot: p.bot, team,
            score: p.score, lines: p.lines, sent: p.sent, won,
            ratingBefore: change?.before ?? null, ratingAfter: change?.after ?? null,
          }).run();
          if (p.userId === null) continue;
          await tx.update(userStats).set({
            games: sql`${userStats.games} + 1`,
            wins: sql`${userStats.wins} + ${won ? 1 : 0}`,
            lines: sql`${userStats.lines} + ${p.lines}`,
            sent: sql`${userStats.sent} + ${p.sent}`,
            bestScore: sql`max(${userStats.bestScore}, ${p.score})`,
            ...(change ? { rating: change.after } : {}),
          }).where(eq(userStats.userId, p.userId)).run();
        }
      }
    });
    return changes;
  }

  async profile(userId: number, recentCount = 10): Promise<PlayerProfile | null> {
    const row = await this.db.select({ user: users, stats: userStats }).from(users)
      .leftJoin(userStats, eq(userStats.userId, users.id)).where(eq(users.id, userId)).get();
    if (!row) return null;
    const recent = await this.db.select({
      id: matches.id, mode: matches.mode, kind: matches.kind, title: matches.title, endedAt: matches.endedAt,
      won: matchPlayers.won, score: matchPlayers.score,
      ratingBefore: matchPlayers.ratingBefore, ratingAfter: matchPlayers.ratingAfter,
    }).from(matchPlayers).innerJoin(matches, eq(matches.id, matchPlayers.matchId))
      .where(eq(matchPlayers.userId, userId)).orderBy(desc(matches.endedAt)).limit(recentCount).all();
    const s = row.stats;
    return {
      userId: row.user.id,
      username: row.user.username,
      name: row.user.displayName,
      avatar: row.user.avatar,
      joinedAt: row.user.createdAt,
      stats: {
        games: s?.games ?? 0, wins: s?.wins ?? 0, lines: s?.lines ?? 0, sent: s?.sent ?? 0,
        bestScore: s?.bestScore ?? 0, rating: s?.rating ?? START_RATING,
      },
      recent: recent.map((r): MatchListItem => ({
        id: r.id, mode: r.mode as Mode, kind: r.kind as MatchListItem['kind'], title: r.title, endedAt: r.endedAt,
        won: r.won, score: r.score,
        ratingChange: r.ratingBefore === null || r.ratingAfter === null ? null : r.ratingAfter - r.ratingBefore,
      })),
    };
  }

  /** Highest ratings first, among players who have finished at least one match. */
  async leaderboard(limit = 20): Promise<LeaderboardRow[]> {
    const rows = await this.db.select({
      userId: users.id, name: users.displayName, avatar: users.avatar,
      rating: userStats.rating, games: userStats.games, wins: userStats.wins,
    }).from(userStats).innerJoin(users, eq(users.id, userStats.userId))
      .where(gt(userStats.games, 0))
      .orderBy(desc(userStats.rating), desc(userStats.wins), asc(users.id)).limit(limit).all();
    return rows.map((r, i) => ({ rank: i + 1, ...r }));
  }

  async match(id: string): Promise<MatchRecord | null> {
    const m = await this.db.select().from(matches).where(eq(matches.id, id)).get();
    if (!m) return null;
    const players = await this.db.select().from(matchPlayers)
      .where(eq(matchPlayers.matchId, id)).orderBy(asc(matchPlayers.team), asc(matchPlayers.id)).all();
    const teams: MatchRecord['teams'] = [[], []];
    for (const p of players) {
      (teams[p.team] ??= []).push({
        userId: p.userId, name: p.name, avatar: p.avatar, bot: p.bot, score: p.score, lines: p.lines, sent: p.sent,
        ratingBefore: p.ratingBefore, ratingAfter: p.ratingAfter,
      });
    }
    return {
      id: m.id, mode: m.mode as Mode, kind: m.kind as MatchRecord['kind'], title: m.title,
      startedAt: m.startedAt, endedAt: m.endedAt, winner: m.winnerTeam, rated: m.rated, teams,
    };
  }
}
