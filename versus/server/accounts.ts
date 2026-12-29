import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { UserSettings } from '../shared/protocol';
import type { Db } from './db';
import { authTokens, userSettings, userStats, users } from './db/schema';

const TOKEN_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const USERNAME = /^[a-z0-9_]{3,16}$/;
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 128;
/** Failed logins allowed per username within FAIL_WINDOW before it is locked for the rest of the window. */
const MAX_FAILS = 8;
const FAIL_WINDOW = 10 * 60 * 1000;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** A problem to show the player (wrong password, name taken, …). */
export class AuthError extends Error {}

export interface User {
  id: number;
  username: string;
  displayName: string;
  avatar: string;
}

export interface Session {
  token: string;
  user: User;
}

function hashPassword(password: string, salt = randomBytes(16)): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) => {
      if (err) reject(err);
      else resolve(`scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`);
    });
  });
}

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
  return timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Keeps only a sane key-binding object: short alphanumeric action names and key codes. */
export function cleanSettings(v: unknown): UserSettings {
  const o = (v ?? {}) as { keys?: unknown; muted?: unknown };
  let keys: Record<string, string> | null = null;
  if (o.keys && typeof o.keys === 'object' && !Array.isArray(o.keys)) {
    const entries = Object.entries(o.keys as Record<string, unknown>)
      .filter(([k, code]) => /^[a-zA-Z]{1,16}$/.test(k) && typeof code === 'string' && /^[A-Za-z0-9]{1,24}$/.test(code))
      .slice(0, 12);
    if (entries.length > 0) keys = Object.fromEntries(entries) as Record<string, string>;
  }
  return { keys, muted: o.muted === true };
}

export class Accounts {
  private failures = new Map<string, { count: number; since: number }>();

  constructor(private db: Db, private now: () => number = Date.now) {}

  /** Creates an account; the guest's current name, avatar and settings carry over. */
  async signUp(
    rawUsername: unknown, password: unknown, profile: { name: string; avatar: string }, settings: UserSettings,
  ): Promise<Session> {
    const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
    if (!USERNAME.test(username)) throw new AuthError('Usernames are 3–16 letters, numbers or _.');
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      throw new AuthError(`Passwords need at least ${MIN_PASSWORD} characters.`);
    }
    if (password.length > MAX_PASSWORD) throw new AuthError('That password is too long.');
    const taken = await this.db.select({ id: users.id }).from(users).where(eq(users.username, username)).get();
    if (taken) throw new AuthError('That username is taken.');

    const now = this.now();
    const passwordHash = await hashPassword(password);
    let row: { id: number } | undefined;
    try {
      row = await this.db.insert(users).values({
        username, displayName: profile.name, avatar: profile.avatar, passwordHash, createdAt: now, lastSeen: now,
      }).returning({ id: users.id }).get();
    } catch {
      throw new AuthError('That username is taken.'); // lost a race with another sign-up
    }
    await this.db.insert(userStats).values({ userId: row.id }).run();
    await this.saveSettings(row.id, settings);
    const user = { id: row.id, username, displayName: profile.name, avatar: profile.avatar };
    return { token: await this.issueToken(user.id), user };
  }

  async logIn(rawUsername: unknown, password: unknown): Promise<Session> {
    const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
    const fail = this.failures.get(username);
    const now = this.now();
    if (fail && now - fail.since < FAIL_WINDOW && fail.count >= MAX_FAILS) {
      throw new AuthError('Too many tries. Wait a few minutes and try again.');
    }
    const row = username
      ? await this.db.select().from(users).where(eq(users.username, username)).get()
      : undefined;
    const ok = !!row && typeof password === 'string' && password.length <= MAX_PASSWORD
      && await checkPassword(password, row.passwordHash);
    if (!row || !ok) {
      const f = fail && now - fail.since < FAIL_WINDOW ? fail : { count: 0, since: now };
      f.count++;
      this.failures.set(username, f);
      throw new AuthError('Wrong username or password.');
    }
    this.failures.delete(username);
    await this.db.update(users).set({ lastSeen: now }).where(eq(users.id, row.id)).run();
    return { token: await this.issueToken(row.id), user: toUser(row) };
  }

  /** The account a saved token belongs to, or null if it is unknown or expired. Extends its life. */
  async userForToken(token: unknown): Promise<User | null> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const now = this.now();
    const hash = sha256(token);
    const row = await this.db.select({ user: users }).from(authTokens)
      .innerJoin(users, eq(users.id, authTokens.userId))
      .where(and(eq(authTokens.tokenHash, hash), gt(authTokens.expiresAt, now))).get();
    if (!row) return null;
    await this.db.update(authTokens).set({ lastUsed: now, expiresAt: now + TOKEN_DAYS * DAY })
      .where(eq(authTokens.tokenHash, hash)).run();
    await this.db.update(users).set({ lastSeen: now }).where(eq(users.id, row.user.id)).run();
    return toUser(row.user);
  }

  async logOut(token: unknown): Promise<void> {
    if (typeof token === 'string') await this.db.delete(authTokens).where(eq(authTokens.tokenHash, sha256(token))).run();
  }

  async updateProfile(userId: number, name: string, avatar: string): Promise<void> {
    await this.db.update(users).set({ displayName: name, avatar }).where(eq(users.id, userId)).run();
  }

  async getSettings(userId: number): Promise<UserSettings> {
    const row = await this.db.select().from(userSettings).where(eq(userSettings.userId, userId)).get();
    if (!row) return { keys: null, muted: false };
    let keys: unknown = null;
    try {
      keys = row.keyBindings ? JSON.parse(row.keyBindings) : null;
    } catch { /* keep defaults */ }
    return cleanSettings({ keys, muted: row.muted });
  }

  async saveSettings(userId: number, settings: UserSettings): Promise<void> {
    const clean = cleanSettings(settings);
    const values = { keyBindings: clean.keys ? JSON.stringify(clean.keys) : null, muted: clean.muted };
    await this.db.insert(userSettings).values({ userId, ...values })
      .onConflictDoUpdate({ target: userSettings.userId, set: values }).run();
  }

  private async issueToken(userId: number): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    await this.db.delete(authTokens).where(lt(authTokens.expiresAt, now)).run(); // tidy up old ones
    await this.db.insert(authTokens).values({
      tokenHash: sha256(token), userId, createdAt: now, lastUsed: now, expiresAt: now + TOKEN_DAYS * DAY,
    }).run();
    return token;
  }
}

function toUser(row: typeof users.$inferSelect): User {
  return { id: row.id, username: row.username, displayName: row.displayName, avatar: row.avatar };
}
