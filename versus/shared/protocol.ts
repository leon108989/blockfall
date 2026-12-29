import type { Mode } from './config';

export interface PlayerInfo {
  id: string;
  name: string;
  /** '' = default letter avatar; otherwise an emoji or an image data: URL (see shared/avatars.ts). */
  avatar: string;
  bot: boolean;
  /** Account id for signed-in players (links to their stats page); null for guests and bots. */
  userId?: number | null;
}

export interface PlayerTag {
  id: string;
  name: string;
  avatar: string;
  userId?: number | null;
  /** Lost their connection and has a few seconds to come back (rooms only). */
  offline?: boolean;
}

/** A signed-in player's account. Guests have none. */
export interface Account {
  userId: number;
  username: string;
}

/** Settings that follow an account to every device. */
export interface UserSettings {
  /** action -> KeyboardEvent.code, or null for the default keys. */
  keys: Record<string, string> | null;
  muted: boolean;
}

export interface PlayerStats {
  games: number;
  wins: number;
  lines: number;
  sent: number;
  bestScore: number;
  rating: number;
}

/** One finished match in a player's history. */
export interface MatchListItem {
  id: string;
  mode: Mode;
  kind: 'room' | 'queue' | 'practice';
  title: string;
  endedAt: number;
  won: boolean;
  score: number;
  /** Rating gained or lost, or null when the match was not rated. */
  ratingChange: number | null;
}

export interface PlayerProfile {
  userId: number;
  username: string;
  name: string;
  avatar: string;
  joinedAt: number;
  stats: PlayerStats;
  recent: MatchListItem[];
}

export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  avatar: string;
  rating: number;
  games: number;
  wins: number;
}

export interface MatchRecordPlayer {
  userId: number | null;
  name: string;
  avatar: string;
  bot: boolean;
  score: number;
  lines: number;
  sent: number;
  ratingBefore: number | null;
  ratingAfter: number | null;
}

/** A finished match as stored in the database. */
export interface MatchRecord {
  id: string;
  mode: Mode;
  kind: 'room' | 'queue' | 'practice';
  title: string;
  startedAt: number;
  endedAt: number;
  winner: number;
  rated: boolean;
  teams: MatchRecordPlayer[][];
}

export interface BoardSnapshot {
  /**
   * VISIBLE_ROWS * COLS characters, row by row: '0' empty, '1'-'7' landed blocks, '8' garbage,
   * 'a'-'g' the falling piece (by piece type).
   */
  cells: string;
  pending: number;
  /** Upcoming pieces (piece indexes), shown above the board. */
  next: number[];
  lines: number;
  sent: number;
  score: number;
}

export interface LobbyInfo {
  online: number;
  queues: Record<Mode, number>;
}

export interface QueueStatus {
  mode: Mode;
  waiting: number;
  needed: number;
  /** Everyone waiting in this queue, in the order they joined. */
  players: PlayerTag[];
}

/** A room as shown in the lobby list. */
export interface RoomSummary {
  id: string;
  name: string;
  mode: Mode;
  host: string;
  hostAvatar: string;
  players: number;
  capacity: number;
  status: 'waiting' | 'playing';
  /** Everyone seated, in team order. */
  members: PlayerTag[];
  /** The match being played, while status is 'playing' (for Watch). */
  matchId?: string;
}

/** Full room details, sent to the players inside it. */
export interface RoomState {
  id: string;
  name: string;
  mode: Mode;
  hostId: string;
  teams: PlayerTag[][];
  status: 'waiting' | 'playing';
}

/** A match being played right now, as listed in the lobby. */
export interface LiveMatch {
  id: string;
  mode: Mode;
  kind: 'room' | 'queue' | 'practice';
  /** Room name, "Matchmaking" or "Practice vs bots". */
  title: string;
  teams: PlayerTag[][];
  /** ms since the match started, at the moment the list was sent. */
  elapsed: number;
}

export interface MatchStart {
  matchId: string;
  mode: Mode;
  /** Your own piece-order seed: every player gets a different random sequence. */
  seed: number;
  teams: PlayerInfo[][];
  yourTeam: number;
  countdown: number;
}

/** Sent to a spectator when they start watching a match. */
export interface WatchBegin {
  matchId: string;
  mode: Mode;
  title: string;
  teams: PlayerInfo[][];
  /** Latest board of every player that has sent one. */
  boards: Record<string, BoardSnapshot>;
  eliminated: string[];
  /** ms since the match started (includes the countdown). */
  elapsed: number;
}

export interface MatchEnd {
  /** Index of the winning team, or -1 for no winner. */
  winner: number;
  stats: Record<string, { lines: number; sent: number; score: number }>;
}

export interface ServerToClient {
  welcome: (d: {
    id: string; name: string; avatar: string; account: Account | null; settings: UserSettings | null;
    /** Secret for this tab: sent when reconnecting, it gives back the same player and room seat. */
    resumeKey: string;
  }) => void;
  /** Signed up or logged in: keep the token and send it when connecting next time. */
  'auth:ok': (d: { token: string; account: Account; name: string; avatar: string; settings: UserSettings }) => void;
  'auth:error': (d: { message: string }) => void;
  /** This player was opened in another tab (or window); this connection is closed. */
  'session:replaced': () => void;
  /** Logged out (or the saved token was no longer valid): you are a guest now. */
  'auth:out': () => void;
  /** A finished match was saved; rating is set when it changed your rating. */
  'match:saved': (d: { matchId: string; rating: { before: number; after: number } | null }) => void;
  lobby: (d: LobbyInfo) => void;
  'queue:status': (d: QueueStatus | null) => void;
  'match:start': (d: MatchStart) => void;
  'game:board': (d: { id: string; board: BoardSnapshot }) => void;
  'game:garbage': (d: { from: string; lines: number; hole: number }) => void;
  /** Sent to everyone in the match so all clients can animate the rows flying across. */
  'game:attack': (d: { from: string; to: string; lines: number; hole: number }) => void;
  'game:eliminated': (d: { id: string }) => void;
  'match:end': (d: MatchEnd) => void;
  rooms: (d: RoomSummary[]) => void;
  live: (d: LiveMatch[]) => void;
  /** Your current room, or null once you have left it. */
  'room:state': (d: RoomState | null) => void;
  'room:error': (d: { message: string }) => void;
  /** You are now spectating; game:board, game:attack, game:eliminated and match:end follow. */
  'watch:begin': (d: WatchBegin) => void;
  /** The match you tried to watch is not running any more. */
  'watch:error': (d: { message: string }) => void;
}

export interface ClientToServer {
  /** Also sent again to change your name or avatar. */
  hello: (d: { name: string; avatar: string }) => void;
  'queue:join': (d: { mode: Mode; bots: boolean }) => void;
  'queue:leave': () => void;
  'game:board': (b: BoardSnapshot) => void;
  'game:attack': (d: { lines: number }) => void;
  'game:topout': () => void;
  'match:leave': () => void;
  'room:create': (d: { mode: Mode; name: string }) => void;
  'room:join': (d: { roomId: string }) => void;
  'room:leave': () => void;
  'room:switch': () => void;
  /** Host only. fillBots: put bots in empty seats instead of waiting for a full room. */
  'room:start': (d: { fillBots: boolean }) => void;
  'watch:start': (d: { matchId: string }) => void;
  'watch:stop': () => void;
  /** Creates an account from the current guest profile and settings. */
  'auth:signup': (d: { username: string; password: string; settings: UserSettings }) => void;
  'auth:login': (d: { username: string; password: string }) => void;
  'auth:logout': () => void;
  'settings:save': (d: UserSettings) => void;
}

/** Questions the client asks with a reply (Socket.IO acknowledgements). */
export interface ClientRequests {
  'stats:player': (d: { userId: number }) => PlayerProfile | null;
  'stats:leaderboard': () => LeaderboardRow[];
  'stats:match': (d: { matchId: string }) => MatchRecord | null;
}

export type ServerEvent = keyof ServerToClient;
export type ServerPayload<E extends ServerEvent> = Parameters<ServerToClient[E]>[0];
