import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Database tables. Times are milliseconds since 1970 (Date.now()).
 * After changing this file run `npm run db:generate` to write a new migration.
 */

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Lower-case login name, unique. */
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  /** '' = letter avatar, an emoji, or a small image data: URL (see shared/avatars.ts). */
  avatar: text('avatar').notNull().default(''),
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at').notNull(),
  lastSeen: integer('last_seen').notNull(),
});

/** One row per signed-in device. Only a SHA-256 hash of the token is stored. */
export const authTokens = sqliteTable('auth_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  lastUsed: integer('last_used').notNull(),
}, (t) => [index('auth_tokens_user').on(t.userId)]);

export const userSettings = sqliteTable('user_settings', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** JSON object: action -> KeyboardEvent.code, or null for the default keys. */
  keyBindings: text('key_bindings'),
  muted: integer('muted', { mode: 'boolean' }).notNull().default(false),
});

export const userStats = sqliteTable('user_stats', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  games: integer('games').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  lines: integer('lines').notNull().default(0),
  sent: integer('sent').notNull().default(0),
  bestScore: integer('best_score').notNull().default(0),
  rating: integer('rating').notNull().default(1000),
}, (t) => [index('user_stats_rating').on(t.rating)]);

/** A finished match. The id is the same one used while it was live (and for /watch). */
export const matches = sqliteTable('matches', {
  id: text('id').primaryKey(),
  mode: text('mode').notNull(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at').notNull(),
  /** Winning team index, or -1 for no winner. */
  winnerTeam: integer('winner_team').notNull(),
  /** Whether the match changed anyone's rating. */
  rated: integer('rated', { mode: 'boolean' }).notNull(),
}, (t) => [index('matches_ended').on(t.endedAt)]);

export const matchPlayers = sqliteTable('match_players', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  /** Null for guests and bots. */
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  avatar: text('avatar').notNull(),
  bot: integer('bot', { mode: 'boolean' }).notNull(),
  team: integer('team').notNull(),
  score: integer('score').notNull(),
  lines: integer('lines').notNull(),
  sent: integer('sent').notNull(),
  won: integer('won', { mode: 'boolean' }).notNull(),
  ratingBefore: integer('rating_before'),
  ratingAfter: integer('rating_after'),
}, (t) => [index('match_players_match').on(t.matchId), index('match_players_user').on(t.userId)]);

export const schema = { users, authTokens, userSettings, userStats, matches, matchPlayers };
