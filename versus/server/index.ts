import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { Server, type Socket } from 'socket.io';
import { VISIBLE_ROWS, COLS } from '../shared/board';
import { PIECES } from '../shared/pieces';
import { cleanAvatar } from '../shared/avatars';
import { MODES, RECONNECT_GRACE_MS, SERVER_PORT, isMode, type Mode } from '../shared/config';
import type { Account, BoardSnapshot, LiveMatch, LobbyInfo, RoomState, RoomSummary } from '../shared/protocol';
import { AuthError, Accounts, type Session, type User, cleanSettings } from './accounts';
import { Bot } from './bot';
import { openDatabase } from './db';
import { History } from './history';
import { Match, type Participant } from './match';
import { Matchmaker } from './matchmaker';
import { type Room, RoomManager } from './rooms';

const PORT = Number(process.env.PORT ?? SERVER_PORT);
const HOST = process.env.HOST ?? '127.0.0.1';
const DIST = resolve('dist');
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};

// In production (`npm start` after `npm run build`) the server also serves the client.
const http = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(DIST, 'index.html');
  }
  if (!existsSync(file)) {
    res.writeHead(404).end('Client not built. Use `npm run dev`, or `npm run build` then `npm start`.');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});

// Accounts, settings and match history live in SQLite (data/versus.db unless DB_FILE says otherwise).
const DB_FILE = process.env.DB_FILE ?? 'data/versus.db';
const database = await openDatabase(DB_FILE);
const accounts = new Accounts(database.db);
const history = new History(database.db);
console.log(`database: ${DB_FILE}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    database.close();
    process.exit(0);
  });
}

const io = new Server(http);
const matchmaker = new Matchmaker();
const rooms = new RoomManager();

interface Client {
  /** Player id: stays the same when the player reconnects (it is their first connection's id). */
  id: string;
  /** The current connection; replaced when the player reconnects. */
  socket: Socket;
  online: boolean;
  /** Secret the client sends back when reconnecting, to get this player (and seat) back. */
  resumeKey: string;
  /** Pending removal while a disconnected player may still come back. */
  leaveTimer: ReturnType<typeof setTimeout> | null;
  name: string;
  avatar: string;
  ready: boolean;
  match: Match | null;
  /** The match this client is spectating, if any. */
  watching: Match | null;
  participant: Participant;
  /** Signed-in account, or null for a guest. */
  user: User | null;
  /** The login token this connection uses (to log out with). */
  token: string | null;
}
const clients = new Map<string, Client>();
/** resume key -> player, for players who may reconnect. */
const resumable = new Map<string, Client>();
const GRACE_MS = Number(process.env.RECONNECT_GRACE_MS ?? RECONNECT_GRACE_MS);

function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16) : '';
  return s || 'Player';
}

function isBoard(b: unknown): b is BoardSnapshot {
  const o = b as BoardSnapshot;
  return !!o && typeof o.cells === 'string' && o.cells.length === VISIBLE_ROWS * COLS
    && /^[0-8a-g]+$/.test(o.cells) && Number.isFinite(o.pending) && Number.isFinite(o.lines)
    && Number.isFinite(o.sent) && Number.isFinite(o.score)
    && Array.isArray(o.next) && o.next.length <= 5
    && o.next.every((t) => Number.isInteger(t) && t >= 0 && t < PIECES.length);
}

function lobbyInfo(): LobbyInfo {
  let online = 0;
  for (const c of clients.values()) if (c.ready && c.online) online++;
  return { online, queues: matchmaker.sizes() };
}

function broadcastLobby(): void {
  io.emit('lobby', lobbyInfo());
}

function sendQueueStatus(mode: Mode): void {
  const waiting = matchmaker.waiting(mode);
  const players = waiting.map(tagOf);
  const status = { mode, waiting: waiting.length, needed: MODES[mode] * 2, players };
  for (const id of waiting) clients.get(id)?.socket.emit('queue:status', status);
}

function nameOf(id: string): string {
  return clients.get(id)?.name ?? 'Player';
}

function tagOf(id: string): { id: string; name: string; avatar: string; userId: number | null; offline: boolean } {
  const c = clients.get(id);
  return { id, name: c?.name ?? 'Player', avatar: c?.avatar ?? '', userId: c?.user?.id ?? null, offline: c ? !c.online : false };
}

function accountOf(c: Client): Account | null {
  return c.user ? { userId: c.user.id, username: c.user.username } : null;
}

/** After a name or avatar change: refresh the room, queue and lobby lists that show it. */
function refreshPresence(c: Client): void {
  const room = rooms.roomOf(c.id);
  if (room) sendRoomState(room);
  const queued = matchmaker.modeOf(c.id);
  if (queued) sendQueueStatus(queued);
}

function roomSummaries(): RoomSummary[] {
  return rooms.all().map((r) => ({
    id: r.id, name: r.name, mode: r.mode, host: nameOf(r.hostId), hostAvatar: clients.get(r.hostId)?.avatar ?? '',
    players: rooms.members(r).length, capacity: MODES[r.mode] * 2, status: r.status,
    members: rooms.members(r).map(tagOf), matchId: roomMatches.get(r)?.id,
  }));
}

function broadcastRooms(): void {
  const list = roomSummaries();
  for (const c of clients.values()) if (c.ready && c.online) c.socket.emit('rooms', list);
}

/** Sends the room's details to everyone inside it, and refreshes the lobby list. */
function sendRoomState(room: Room): void {
  if (rooms.exists(room)) {
    const state: RoomState = {
      id: room.id, name: room.name, mode: room.mode, hostId: room.hostId, status: room.status,
      teams: room.teams.map((t) => t.map(tagOf)),
    };
    for (const id of rooms.members(room)) clients.get(id)?.socket.emit('room:state', state);
  }
  broadcastRooms();
}

function leaveRoom(client: Client): void {
  const room = rooms.leave(client.id);
  if (!room) return;
  client.socket.emit('room:state', null);
  sendRoomState(room);
}

function leaveQueue(client: Client): void {
  const mode = matchmaker.modeOf(client.id);
  if (matchmaker.leave(client.id) && mode) sendQueueStatus(mode);
}

function cleanRoomName(v: unknown, host: string): string {
  const s = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.'!?-]/gu, '').trim().slice(0, 24) : '';
  return s || `${host}'s room`;
}

/** Matches in progress, for the lobby's "Live matches" list and for spectators. */
const live = new Map<string, { info: Omit<LiveMatch, 'elapsed'>; startedAt: number; match: Match }>();
/** The match each room is playing. */
const roomMatches = new Map<Room, Match>();

function stopWatching(client: Client): void {
  client.watching?.removeSpectator(client.id);
  client.watching = null;
}

function liveList(): LiveMatch[] {
  const now = Date.now();
  return [...live.values()].map(({ info, startedAt }) => ({ ...info, elapsed: now - startedAt }));
}

function broadcastLive(): void {
  const list = liveList();
  for (const c of clients.values()) if (c.ready && c.online) c.socket.emit('live', list);
}

/** Saves a finished match, then tells each signed-in player how their rating moved. */
function saveMatch(
  m: Match, meta: { kind: LiveMatch['kind']; title: string },
  roster: Array<Array<{ id: string; userId: number | null; name: string; avatar: string; bot: boolean }>>,
): void {
  const stats = m.results();
  history.record({
    id: m.id, mode: m.mode, kind: meta.kind, title: meta.title, startedAt: m.startedAt, endedAt: Date.now(),
    winner: m.winner,
    teams: roster.map((team) => team.map((p) => ({
      userId: p.userId, name: p.name, avatar: p.avatar, bot: p.bot,
      score: stats[p.id]?.score ?? 0, lines: stats[p.id]?.lines ?? 0, sent: stats[p.id]?.sent ?? 0,
    }))),
  }).then((changes) => {
    for (const p of roster.flat()) {
      if (p.bot) continue;
      clients.get(p.id)?.socket.emit('match:saved', {
        matchId: m.id, rating: p.userId === null ? null : changes.get(p.userId) ?? null,
      });
    }
  }).catch((err) => console.error(`could not save match ${m.id}:`, err));
}

function startMatch(
  mode: Mode, teams: Participant[][], meta: { kind: LiveMatch['kind']; title: string }, onEnd?: () => void,
): Match {
  // Who played, fixed at the start (a player may sign out or disconnect before the end).
  const roster = teams.map((t) => t.map((p) => ({
    id: p.id, userId: p.userId ?? null, name: p.name, avatar: p.avatar, bot: p.bot,
  })));
  const match = new Match(mode, teams, (m) => {
    saveMatch(m, meta, roster);
    for (const c of clients.values()) {
      if (c.match === m) c.match = null;
      if (c.watching === m) c.watching = null;
    }
    console.log(`match ${m.id.slice(0, 8)} ended`);
    live.delete(m.id);
    broadcastLive();
    onEnd?.();
  });
  live.set(match.id, {
    startedAt: Date.now(),
    match,
    info: {
      id: match.id, mode, kind: meta.kind, title: meta.title,
      teams: teams.map((t) => t.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, userId: p.userId ?? null }))),
    },
  });
  broadcastLive();
  for (const p of teams.flat()) {
    const c = clients.get(p.id);
    if (!c) continue;
    stopWatching(c);
    c.match = match;
  }
  console.log(`match ${match.id.slice(0, 8)} started: ${mode}, ${teams.map((t) => t.map((p) => p.name).join(' + ')).join(' vs ')}`);
  match.start();
  return match;
}

function runMatchmaker(): void {
  for (const formed of matchmaker.takeMatches()) {
    const teams = formed.teams.map((ids) => ids.map((id) => clients.get(id)!.participant));
    startMatch(formed.mode, teams, { kind: 'queue', title: 'Matchmaking' });
  }
}

// A saved login token comes with the connection (Socket.IO handshake auth), not in a cookie.
io.use(async (socket, next) => {
  const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  try {
    const user = token ? await accounts.userForToken(token) : null;
    socket.data.user = user;
    socket.data.token = user ? token : null;
    socket.data.badToken = !!token && !user;
  } catch (err) {
    console.error('token check failed:', err);
    socket.data.user = null;
  }
  next();
});

function newClient(socket: Socket, user: User | null): Client {
  const client: Client = {
    id: socket.id,
    socket,
    online: true,
    resumeKey: randomBytes(24).toString('base64url'),
    leaveTimer: null,
    name: user?.displayName ?? 'Player',
    avatar: user?.avatar ?? '',
    user,
    token: user ? (socket.data.token as string) : null,
    ready: false,
    match: null,
    watching: null,
    participant: {
      id: socket.id,
      bot: false,
      get name() {
        return client.name;
      },
      get avatar() {
        return client.avatar;
      },
      get userId() {
        return client.user?.id ?? null;
      },
      deliver: (event, data) => {
        client.socket.emit(event as string, data); // whichever connection the player has now
      },
    },
  };
  clients.set(client.id, client);
  resumable.set(client.resumeKey, client);
  return client;
}

/** Removes a player for good: frees their room seat (passing on host) and forgets their resume key. */
function forget(client: Client): void {
  if (client.leaveTimer) clearTimeout(client.leaveTimer);
  client.leaveTimer = null;
  resumable.delete(client.resumeKey);
  clients.delete(client.id);
  const room = rooms.leave(client.id);
  if (room) sendRoomState(room);
  broadcastLobby();
}

io.on('connection', (socket) => {
  const startUser = (socket.data.user as User | null) ?? null;
  const key = (socket.handshake.auth as { resume?: unknown } | undefined)?.resume;
  const previous = typeof key === 'string' ? resumable.get(key) : undefined;
  let client: Client;
  if (previous) {
    // Same player coming back (reload or dropped connection): keep their id and room seat.
    // The newest connection wins: after a reload the old one may not have closed yet, and a
    // duplicated tab that copied the key is told to carry on as a new player.
    client = previous;
    const old = client.socket;
    if (client.leaveTimer) clearTimeout(client.leaveTimer);
    client.leaveTimer = null;
    client.socket = socket;
    if (client.online && old.connected) {
      old.emit('session:replaced');
      old.disconnect(true);
      // The old page's game is gone: same as losing the connection.
      leaveQueue(client);
      client.match?.onLeave(client.id);
      client.match = null;
      stopWatching(client);
    }
    client.online = true;
    client.user = startUser;
    client.token = startUser ? (socket.data.token as string) : null;
    if (startUser) {
      client.name = startUser.displayName;
      client.avatar = startUser.avatar;
    }
    console.log(`${client.name} reconnected`);
  } else {
    client = newClient(socket, startUser);
  }

  if (socket.data.badToken) socket.emit('auth:out'); // expired or revoked: the client forgets it

  socket.on('hello', async (d: { name?: unknown; avatar?: unknown }) => {
    // A signed-in player's first hello keeps the profile saved in the database; later ones are edits.
    if (!client.user || client.ready) {
      client.name = cleanName(d?.name);
      client.avatar = cleanAvatar(d?.avatar);
      if (client.user && (client.name !== client.user.displayName || client.avatar !== client.user.avatar)) {
        client.user = { ...client.user, displayName: client.name, avatar: client.avatar };
        accounts.updateProfile(client.user.id, client.name, client.avatar)
          .catch((err) => console.error('could not save profile:', err));
      }
    }
    const settings = client.user ? await accounts.getSettings(client.user.id).catch(() => null) : null;
    client.ready = true;
    socket.emit('welcome', {
      id: client.id, name: client.name, avatar: client.avatar, account: accountOf(client), settings,
      resumeKey: client.resumeKey,
    });
    refreshPresence(client);
    socket.emit('rooms', roomSummaries());
    socket.emit('live', liveList());
    broadcastLobby();
  });

  socket.on('queue:join', (d: { mode?: unknown; bots?: unknown }) => {
    if (!client.ready || client.match || !isMode(d?.mode)) return;
    const mode = d.mode;
    stopWatching(client);
    leaveRoom(client);
    if (d.bots === true) {
      matchmaker.leave(client.id);
      const size = MODES[mode];
      const mates: Participant[] = [client.participant];
      for (let i = 1; i < size; i++) mates.push(new Bot());
      const opponents = Array.from({ length: size }, () => new Bot());
      startMatch(mode, [mates, opponents], { kind: 'practice', title: 'Practice vs bots' });
    } else {
      const previous = matchmaker.modeOf(client.id);
      matchmaker.join(client.id, mode);
      if (previous && previous !== mode) sendQueueStatus(previous);
      sendQueueStatus(mode);
      runMatchmaker();
    }
    broadcastLobby();
  });

  socket.on('queue:leave', () => {
    const mode = matchmaker.modeOf(client.id);
    if (matchmaker.leave(client.id) && mode) sendQueueStatus(mode);
    socket.emit('queue:status', null);
    broadcastLobby();
  });

  socket.on('room:create', (d: { mode?: unknown; name?: unknown }) => {
    if (!client.ready || client.match || !isMode(d?.mode)) return;
    leaveQueue(client);
    leaveRoom(client);
    stopWatching(client);
    const room = rooms.create(client.id, d.mode, cleanRoomName(d.name, client.name));
    console.log(`room ${room.id} created by ${client.name}: ${room.name} (${room.mode})`);
    sendRoomState(room);
    broadcastLobby();
  });

  socket.on('room:join', (d: { roomId?: unknown }) => {
    if (!client.ready || client.match || typeof d?.roomId !== 'string') return;
    const before = rooms.roomOf(client.id);
    const result = rooms.join(d.roomId, client.id);
    if (typeof result === 'string') {
      socket.emit('room:error', { message: result });
      return;
    }
    leaveQueue(client);
    stopWatching(client);
    if (before && before !== result) sendRoomState(before);
    sendRoomState(result);
    broadcastLobby();
  });

  socket.on('room:leave', () => leaveRoom(client));

  socket.on('room:switch', () => {
    const room = rooms.switchTeam(client.id);
    if (room) sendRoomState(room);
  });

  socket.on('room:start', (d: { fillBots?: unknown }) => {
    const room = rooms.roomOf(client.id);
    if (!room || room.hostId !== client.id || room.status !== 'waiting') return;
    const away = rooms.members(room).map((id) => clients.get(id)).find((c) => !c?.online);
    if (away) {
      socket.emit('room:error', { message: `${away.name} is reconnecting. Wait a moment, or start once they have left.` });
      return;
    }
    const fillBots = d?.fillBots === true;
    if (!fillBots && !rooms.isFull(room)) {
      socket.emit('room:error', { message: 'Wait until every seat is taken, or start with bots.' });
      return;
    }
    const size = MODES[room.mode];
    const teams = room.teams.map((ids) => {
      const team: Participant[] = ids.map((id) => clients.get(id)!.participant);
      while (team.length < size) team.push(new Bot());
      return team;
    });
    room.status = 'playing';
    const match = startMatch(room.mode, teams, { kind: 'room', title: room.name }, () => {
      // Back to the same room for a rematch.
      roomMatches.delete(room);
      if (!rooms.exists(room)) return;
      room.status = 'waiting';
      sendRoomState(room);
    });
    roomMatches.set(room, match);
    sendRoomState(room);
  });

  socket.on('watch:start', (d: { matchId?: unknown }) => {
    if (!client.ready || client.match) return;
    const entry = typeof d?.matchId === 'string' ? live.get(d.matchId) : undefined;
    if (!entry || entry.match.ended) {
      socket.emit('watch:error', { message: 'That match has already finished.' });
      return;
    }
    stopWatching(client);
    leaveQueue(client);
    const begin = entry.match.addSpectator(client.id, client.participant.deliver, entry.info.title);
    if (!begin) return;
    client.watching = entry.match;
    socket.emit('watch:begin', begin);
    broadcastLobby();
  });

  socket.on('watch:stop', () => stopWatching(client));

  const signedIn = async (session: Session) => {
    client.user = session.user;
    client.token = session.token;
    client.name = session.user.displayName;
    client.avatar = session.user.avatar;
    const settings = await accounts.getSettings(session.user.id);
    socket.emit('auth:ok', {
      token: session.token, account: accountOf(client)!, name: client.name, avatar: client.avatar, settings,
    });
    refreshPresence(client);
    broadcastRooms();
  };
  const authFailed = (err: unknown) => {
    if (!(err instanceof AuthError)) console.error('auth failed:', err);
    socket.emit('auth:error', { message: err instanceof AuthError ? err.message : 'Something went wrong. Try again.' });
  };

  socket.on('auth:signup', async (d: { username?: unknown; password?: unknown; settings?: unknown }) => {
    if (client.user) return authFailed(new AuthError('You are already signed in.'));
    // Before the first hello there is no profile yet: the username becomes the display name.
    const name = client.ready ? client.name : cleanName(d?.username);
    try {
      await signedIn(await accounts.signUp(d?.username, d?.password,
        { name, avatar: client.avatar }, cleanSettings(d?.settings)));
    } catch (err) {
      authFailed(err);
    }
  });

  socket.on('auth:login', async (d: { username?: unknown; password?: unknown }) => {
    try {
      const session = await accounts.logIn(d?.username, d?.password);
      if (client.token) await accounts.logOut(client.token); // switching accounts on this device
      await signedIn(session);
    } catch (err) {
      authFailed(err);
    }
  });

  socket.on('auth:logout', async () => {
    const token = client.token;
    client.user = null;
    client.token = null;
    socket.emit('auth:out');
    refreshPresence(client);
    await accounts.logOut(token).catch((err) => console.error('logout failed:', err));
  });

  socket.on('settings:save', (d: unknown) => {
    if (client.user) accounts.saveSettings(client.user.id, cleanSettings(d)).catch((err) => console.error(err));
  });

  // Stats pages: the client asks, the reply comes back through the acknowledgement callback.
  const answer = <T>(ack: unknown, work: () => Promise<T>, fallback: T) => {
    if (typeof ack !== 'function') return;
    work().then((v) => ack(v), (err) => {
      console.error('stats request failed:', err);
      ack(fallback);
    });
  };
  socket.on('stats:player', (d: { userId?: unknown }, ack: unknown) => {
    const id = Number(d?.userId);
    answer(ack, async () => (Number.isInteger(id) && id > 0 ? history.profile(id) : null), null);
  });
  socket.on('stats:leaderboard', (ack: unknown) => answer(ack, () => history.leaderboard(), []));
  socket.on('stats:match', (d: { matchId?: unknown }, ack: unknown) => {
    const id = d?.matchId;
    answer(ack, async () => (typeof id === 'string' && id.length <= 64 ? history.match(id) : null), null);
  });

  socket.on('game:board', (b: unknown) => {
    if (isBoard(b)) client.match?.onBoard(client.id, b);
  });
  socket.on('game:attack', (d: { lines?: unknown }) => {
    client.match?.onAttack(client.id, Number(d?.lines));
  });
  socket.on('game:topout', () => client.match?.onTopout(client.id));
  socket.on('match:leave', () => {
    client.match?.onLeave(client.id);
    client.match = null;
  });

  socket.on('disconnect', () => {
    if (client.socket !== socket) return; // an old connection closing after the player came back
    client.online = false;
    leaveQueue(client);
    // A running match can't wait: a lost connection still counts as being knocked out.
    client.match?.onLeave(client.id);
    client.match = null;
    stopWatching(client);
    const room = rooms.roomOf(client.id);
    if (room) {
      // Keep the seat for a while so a reload or a dropped connection doesn't lose it.
      sendRoomState(room);
      client.leaveTimer = setTimeout(() => forget(client), GRACE_MS);
    } else {
      forget(client);
    }
    broadcastLobby();
  });
});

http.listen(PORT, HOST, () => {
  console.log(`Versus server listening on http://${HOST}:${PORT}`);
});
