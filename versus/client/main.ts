import './style.css';
import { MODES, RECONNECT_GRACE_MS, isMode, type Mode } from '../shared/config';
import type {
  Account, LiveMatch, LobbyInfo, MatchEnd, MatchStart, PlayerTag, QueueStatus, RoomState, RoomSummary, UserSettings,
  WatchBegin,
} from '../shared/protocol';
import { AVATAR_EMOJIS } from '../shared/avatars';
import { Sfx } from './audio';
import { avatarHtml, shrinkImage } from './avatar';
import {
  ACTIONS, PRESETS, RESERVED, type Action, activePreset, actionFor, applyPreset, ctrlWarning, getBindings,
  importBindings, keyLabel, setBinding,
} from './keys';
import { MatchView } from './match';
import { RESUME_KEY, TOKEN_KEY, on, request, send, socket } from './net';
import { SpectatorView } from './spectate';
import { leaderboardHtml, loginHtml, matchRecordHtml, playerHtml, playerLink, signed } from './stats';
import {
  btn, emptyItem, esc, hostBadge, logo, playerItem, spinner, teamColumn, teamDots, teamsVs, tw, you,
} from './ui';

type Screen =
  | 'connecting' | 'name' | 'lobby' | 'queue' | 'create-room' | 'room' | 'match' | 'menu' | 'controls' | 'results'
  | 'watch' | 'watch-results' | 'login' | 'player' | 'leaderboard' | 'match-record';

const NAME_KEY = 'versus.name';
const AVATAR_KEY = 'versus.avatar';
const MODE_LIST: Mode[] = ['1v1', '2v2', '3v3'];
const ui = document.getElementById('ui') as HTMLDivElement;
const canvas = document.getElementById('game') as HTMLCanvasElement;
const sfx = new Sfx();

let screen: Screen = 'connecting';
let myId = '';
let myName = localStorage.getItem(NAME_KEY) ?? '';
let myAvatar = localStorage.getItem(AVATAR_KEY) ?? '';
let lobby: LobbyInfo = { online: 0, queues: { '1v1': 0, '2v2': 0, '3v3': 0 } };
let lastQueue: { mode: Mode; bots: boolean } | null = null;
let match: MatchView | null = null;
/** Action waiting for a key press on the Controls screen. */
let capturing: Action | null = null;
let controlsReturn: 'lobby' | 'menu' = 'lobby';
let roomList: RoomSummary[] = [];
let liveList: LiveMatch[] = [];
/** When the live list arrived, to keep its timers running. */
let liveReceivedAt = 0;
/** The room you are in, if any. */
let room: RoomState | null = null;
let roomError = '';
let createMode: Mode = '2v2';
/** The address the page was opened at (or was on when the connection dropped), applied after login. */
let pendingPath = location.pathname;
let routed = false;
let lastEnd: MatchEnd | null = null;
/** The match you are spectating (watchId is set as soon as you ask, watching once it arrives). */
let watching: SpectatorView | null = null;
let watchId: string | null = null;
/** Your account when signed in; guests have none. The login token is kept under TOKEN_KEY. */
let account: Account | null = null;
let authMode: 'login' | 'signup' = 'signup';
let authError = '';
let authBusy = false;
/** Rating change etc. for the last match, once the server has saved it. */
let lastSaved: { matchId: string; rating: { before: number; after: number } | null } | null = null;
/** Which stats page is open, for its address. */
let viewPlayer = 0;
let viewMatch = '';
/** Bumped on every page change, so a late reply for a page you already left is ignored. */
let pageSeq = 0;
/** Another tab took over this player (it reconnected with the same key). */
let replaced = false;

/** The address for each page, so pages can be bookmarked, shared and reached with Back/Forward. */
function pathFor(next: Screen): string | null {
  switch (next) {
    case 'lobby': return '/';
    case 'name': return routed ? '/profile' : null;
    case 'create-room': return '/rooms/new';
    case 'room': return room ? `/room/${room.id}` : null;
    case 'queue': return lastQueue ? `/queue/${lastQueue.mode}` : null;
    case 'controls': return match ? '/match' : '/controls';
    case 'match': case 'menu': case 'results': return '/match';
    case 'watch': case 'watch-results': return watchId ? `/watch/${watchId}` : null;
    case 'login': return '/login';
    case 'leaderboard': return '/leaderboard';
    case 'player': return viewPlayer ? `/player/${viewPlayer}` : null;
    case 'match-record': return viewMatch ? `/matches/${viewMatch}` : null;
    default: return null;
  }
}

let openingTimer = 0;

function show(next: Screen, html: string, opts: { replace?: boolean } = {}): void {
  // A new page fades in; re-rendering the same page (live updates) does not.
  if (next !== screen) {
    pageSeq++;
    ui.classList.add('opening');
    clearTimeout(openingTimer);
    openingTimer = window.setTimeout(() => ui.classList.remove('opening'), 350);
  }
  screen = next;
  ui.innerHTML = html;
  ui.hidden = html === '';
  canvas.hidden = !(
    (match && ['match', 'menu', 'controls', 'results'].includes(next))
    || (watching && ['watch', 'watch-results'].includes(next)));
  const path = pathFor(next);
  if (path && path !== location.pathname) {
    if (opts.replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
  }
}

/**
 * Shows the page for an address: used on first load, after reconnecting, and for Back/Forward.
 * Leaving a room or queue page leaves that room or queue.
 */
function routeTo(path: string): void {
  const [, first = '', second = ''] = path.split('/');
  // Back/Forward must not quietly forfeit a running match: open the menu instead.
  if (match && !match.isOver && first !== 'match') {
    history.pushState(null, '', '/match');
    showMenu();
    return;
  }
  if (match && first !== 'match') leaveMatch();
  if (watchId && !(first === 'watch' && second === watchId)) stopWatching();
  if (room && !(first === 'room' && second === room.id)) {
    send('room:leave');
    room = null;
  }
  if (screen === 'queue' && !(first === 'queue' && lastQueue?.mode === second)) send('queue:leave');

  if (first === 'watch' && second) {
    if (watching && watchId === second) show(lastEnd && watching.isOver ? 'watch-results' : 'watch', '');
    else startWatching(second);
  } else if (first === 'room' && second) {
    if (room?.id === second) showRoom(room);
    else {
      show('connecting', `<h2 class="${tw.h2}">Joining room…</h2>${spinner}`);
      send('room:join', { roomId: second });
    }
  } else if (first === 'queue' && isMode(second)) {
    if (!(screen === 'queue' && lastQueue?.mode === second)) joinQueue(second, false);
  } else if (first === 'rooms' && second === 'new') showCreateRoom();
  else if (first === 'login') showLogin();
  else if (first === 'leaderboard') showLeaderboard();
  else if (first === 'player' && Number(second) > 0) showPlayer(Number(second));
  else if (first === 'matches' && second) showMatchRecord(second);
  else if (first === 'profile') showProfile();
  else if (first === 'controls') {
    controlsReturn = 'lobby';
    showControls();
  } else if (first === 'match' && match) {
    if (match.isOver && lastEnd) showResults(lastEnd, match.start);
    else show('match', '');
  }
  else showLobby({ replace: path !== '/' });
}

window.addEventListener('popstate', () => routeTo(location.pathname));

function leaveMatch(): void {
  if (!match) return;
  send('match:leave');
  match.dispose();
  match = null;
}

function startWatching(matchId: string): void {
  stopWatching();
  watchId = matchId;
  show('watch', `<h2 class="${tw.h2}">Opening match…</h2>${spinner}`);
  send('watch:start', { matchId });
}

function stopWatching(): void {
  if (!watchId) return;
  send('watch:stop');
  watching?.dispose();
  watching = null;
  watchId = null;
}

// ---- Accounts and stats ----

function showLogin(): void {
  show('login', loginHtml(authMode, authError, myName, authBusy));
  document.getElementById('auth-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const username = (document.getElementById('auth-user') as HTMLInputElement).value.trim();
    const password = (document.getElementById('auth-pass') as HTMLInputElement).value;
    if (!username || !password) return;
    authBusy = true;
    authError = '';
    if (authMode === 'signup') send('auth:signup', { username, password, settings: currentSettings() });
    else send('auth:login', { username, password });
    showLogin();
    (document.getElementById('auth-user') as HTMLInputElement).value = username;
  });
}

/** Opens a page whose content comes from the server: spinner first, then the reply. */
async function showLoaded<T>(
  next: Screen, load: () => Promise<T | null>, render: (data: T) => string, missing: string,
): Promise<void> {
  show(next, `${spinner}<p class="${tw.p}">Loading…</p>`);
  const seq = pageSeq;
  const data = await load();
  if (seq !== pageSeq || screen !== next) return; // you moved on meanwhile
  ui.innerHTML = data
    ? render(data)
    : `<h2 class="${tw.h2}">Not found</h2><p class="${tw.p}">${missing}</p>
       <div class="${tw.row}"><button class="${btn(true)}" data-action="lobby">Lobby</button></div>`;
}

function showPlayer(userId: number): void {
  viewPlayer = userId;
  void showLoaded('player', () => request('stats:player', { userId }),
    (p) => playerHtml(p, p.userId === account?.userId), 'That player does not exist.');
}

function showLeaderboard(): void {
  void showLoaded('leaderboard', () => request('stats:leaderboard'),
    (rows) => leaderboardHtml(rows, account?.userId ?? null), 'The leaderboard could not be loaded.');
}

function showMatchRecord(matchId: string): void {
  viewMatch = matchId;
  void showLoaded('match-record', () => request('stats:match', { matchId }), matchRecordHtml,
    'That match was not found. It may still be running, or it was never saved.');
}

function currentSettings(): UserSettings {
  return { keys: { ...getBindings() }, muted: sfx.muted };
}

/** Signed-in players keep their controls and sound setting in their account. */
function syncSettings(): void {
  if (account) send('settings:save', currentSettings());
}

function applySettings(s: UserSettings): void {
  importBindings(s.keys);
  sfx.setMuted(s.muted);
}

/** The rating line under a finished match, once it has been saved. */
function savedLine(matchId: string): string {
  if (lastSaved?.matchId !== matchId) return '';
  const r = lastSaved.rating;
  const rating = r
    ? `<span class="rounded-full border border-white/8 bg-card/70 px-3 py-1 text-sm">Rating ${r.before} → <b>${r.after}</b> <span class="${
      r.after >= r.before ? 'text-win' : 'text-lose'}">(${signed(r.after - r.before)})</span></span>`
    : '';
  const hint = account ? '' : `<a href="/login" class="text-sm text-mine underline" data-action="login">Sign up to keep your stats and rating</a>`;
  return `<div class="my-2 flex flex-wrap items-center justify-center gap-3">${rating}
    <button class="${btn(false, 'btn-sm')}" data-action="match-record" data-match="${esc(matchId)}">Match details</button>${hint}</div>`;
}

function showConnecting(text = 'Connecting to server…'): void {
  show('connecting', `${logo}${spinner}<p class="${tw.p}">${text}</p>`);
}

/** Name + avatar. The avatar defaults to the name's first character. */
function showProfile(first = false): void {
  let picked = myAvatar;
  let error = '';
  const pick = (selected: boolean) =>
    `btn flex size-[38px] items-center justify-center p-0 font-emoji text-xl${selected ? ' border-2 border-mine bg-mine-dark' : ''}`;
  const render = (name: string) => {
    const emoji = AVATAR_EMOJIS.map((e) =>
      `<button type="button" class="${pick(picked === e)}" data-avatar="${e}">${e}</button>`).join('');
    show('name', `
      ${logo}
      <p class="${tw.p}">${first ? 'Team battles: clear 2+ lines at once to send rows to the other team.' : 'Your profile'}</p>
      <form id="name-form">
        <div class="mt-3.5 mb-1 flex items-center justify-center gap-3.5">
          <span id="avatar-preview">${avatarHtml(name || '?', picked, 64)}</span>
          <input id="name" class="field" maxlength="16" placeholder="Your name" value="${esc(name)}" autofocus />
        </div>
        <div class="${tw.label}">Avatar</div>
        <div class="my-2 grid grid-cols-[repeat(9,38px)] justify-center gap-1.5">
          <button type="button" class="${pick(picked === '')}" data-avatar="">${avatarHtml(name || '?', '', 30)}</button>
          ${emoji}
        </div>
        <div class="${tw.row}">
          <label class="cursor-pointer rounded-lg border border-dashed border-mine px-4 py-[9px] font-semibold text-mine hover:bg-mine-dark">Upload photo<input id="avatar-file" type="file" accept="image/*" hidden /></label>
        </div>
        ${error ? `<p class="${tw.error}">${esc(error)}</p>` : ''}
        ${first ? '' : accountBox()}
        <div class="${tw.row}">
          <button class="${btn(true)}" type="submit">${first ? 'Continue' : 'Save'}</button>
          ${first ? '' : `<button type="button" class="${btn()}" data-action="lobby">Cancel</button>`}
        </div>
        ${first ? `<p class="${tw.hint}">Already have an account? <a href="/login" class="text-mine underline" data-action="login" data-mode="login">Log in</a></p>` : ''}
      </form>`);
    const input = document.getElementById('name') as HTMLInputElement;
    const preview = document.getElementById('avatar-preview')!;
    input.addEventListener('input', () => {
      preview.innerHTML = avatarHtml(input.value || '?', picked, 64);
      const letterBtn = ui.querySelector('[data-avatar=""]');
      if (letterBtn) letterBtn.innerHTML = avatarHtml(input.value || '?', '', 30);
    });
    ui.querySelectorAll<HTMLButtonElement>('[data-avatar]').forEach((b) =>
      b.addEventListener('click', () => {
        picked = b.dataset.avatar ?? '';
        render(input.value);
      }));
    (document.getElementById('avatar-file') as HTMLInputElement).addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        picked = await shrinkImage(file);
        error = '';
      } catch (err) {
        error = (err as Error).message;
      }
      render(input.value);
    });
    document.getElementById('name-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      myName = value;
      myAvatar = picked;
      localStorage.setItem(NAME_KEY, myName);
      localStorage.setItem(AVATAR_KEY, myAvatar);
      send('hello', { name: myName, avatar: myAvatar });
    });
  };
  render(myName);
}

function accountBox(): string {
  return account
    ? `<div class="mx-auto my-3 flex w-fit items-center gap-3 rounded-xl border border-white/8 bg-card/60 px-3 py-2 text-sm text-muted">
        Signed in as <b class="text-text">@${esc(account.username)}</b>
        <button type="button" class="${btn(false, 'btn-sm')}" data-action="player" data-user="${account.userId}">My stats</button>
        <button type="button" class="${btn(false, 'btn-sm')}" data-action="logout">Log out</button></div>`
    : `<div class="mx-auto my-3 flex w-fit items-center gap-3 rounded-xl border border-dashed border-mine/40 px-3 py-2 text-sm text-muted">
        Playing as a guest
        <button type="button" class="${btn(true, 'btn-sm')}" data-action="login">Sign up / Log in</button></div>`;
}

function modeButtons(bots: boolean): string {
  return MODE_LIST.map((m) => {
    const extra = bots ? '🤖 vs bots' : `${lobby.queues[m]} waiting`;
    const tile = bots
      ? 'w-[118px] py-2'
      : 'w-[118px] border-mine/30 bg-linear-to-b from-mine/12 to-card py-2 hover:border-mine/60';
    return `<button class="${btn(false, tile)}" data-action="queue" data-mode="${m}" data-bots="${bots}">
      <span class="text-xl leading-tight font-bold">${m}</span>${teamDots(MODES[m])}
      <small class="mt-1.5 text-[11px] font-normal text-muted">${extra}</small></button>`;
  }).join('');
}

/** Small overlapping avatars of a room's or team's players. */
function faces(players: PlayerTag[], size = 24): string {
  return `<span class="inline-flex">${players.map((p) =>
    `<span class="face inline-flex rounded-full ring-2 ring-panel not-first:-ml-1.5" title="${esc(p.name)}">${avatarHtml(p.name, p.avatar, size)}</span>`).join('')}</span>`;
}

function roomCards(): string {
  if (roomList.length === 0) return `<p class="${tw.empty}">No rooms yet. Create one and invite friends!</p>`;
  // Open rooms first, rooms in a match after them.
  const sorted = [...roomList].sort((a, b) => Number(a.status === 'playing') - Number(b.status === 'playing'));
  const cards = sorted.map((r) => {
    const playing = r.status === 'playing';
    const full = r.players >= r.capacity;
    const canJoin = !playing && !full;
    const canWatch = playing && !!r.matchId;
    const accent = playing ? 'from-live/70' : full ? 'from-faint/70' : 'from-mine/80';
    const pill = playing
      ? '<span class="inline-flex items-center gap-1.5 rounded-full bg-live/12 px-2 py-0.5 text-[11px] font-bold text-live"><span class="live-dot"></span>Playing</span>'
      : full
        ? '<span class="rounded-full bg-white/6 px-2 py-0.5 text-[11px] font-bold text-muted">Full</span>'
        : '<span class="inline-flex items-center gap-1.5 rounded-full bg-mine/12 px-2 py-0.5 text-[11px] font-bold text-mine"><i class="size-1.5 rounded-full bg-mine"></i>Open</span>';
    // Open seats only matter while the room is waiting (bots fill them during a match).
    const seats = playing ? '' : Array.from({ length: r.capacity - r.players },
      () => '<span class="seat ml-[3px] size-5 rounded-full border border-dashed border-faint"></span>').join('');
    return `<div class="room-card relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-2xl border border-white/7 bg-linear-to-b from-card to-card/50 px-3.5 pt-4 pb-3.5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-white/15 hover:shadow-[0_14px_30px_-14px_rgb(0_0_0/0.8)]">
      <span class="absolute inset-x-0 top-0 h-[3px] bg-linear-to-r ${accent} to-transparent"></span>
      <div class="flex items-center justify-between"><span class="chip">${r.mode}</span>${pill}</div>
      <b class="room-name truncate text-base font-semibold" title="${esc(r.name)}">${esc(r.name)}</b>
      <div class="flex min-w-0 items-center gap-1.5 text-xs text-muted">${avatarHtml(r.host, r.hostAvatar, 20)}<span class="truncate">host ${esc(r.host)}</span></div>
      <div class="flex min-h-[26px] items-center">${faces(r.members)}${seats}<span class="ml-auto text-xs text-muted tabular-nums">${r.players}/${r.capacity}</span></div>
      <div class="mt-0.5 grid grid-cols-2 gap-1.5">
        <button class="${btn(canJoin, 'px-0 py-[7px] text-[13px]')}" data-action="join-room" data-room="${esc(r.id)}"${canJoin ? '' : ' disabled'}>Join</button>
        <button class="${btn(false, 'px-0 py-[7px] text-[13px]')}" data-action="watch" data-match="${esc(r.matchId ?? '')}"${canWatch ? '' : ' disabled'}>Watch</button>
      </div>
    </div>`;
  }).join('');
  return `<div class="room-grid my-2 grid max-h-[330px] grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2.5 overflow-y-auto p-0.5 ${tw.wide}">${cards}</div>`;
}

function clock(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function liveRows(): string {
  if (liveList.length === 0) return `<p class="${tw.empty}">No matches being played right now.</p>`;
  const team = (t: LiveMatch['teams'][number], color: string) =>
    t.map((p) => `<span class="${tw.who} ${color}">${avatarHtml(p.name, p.avatar, 22)}${esc(p.name)}</span>`).join('');
  const kind = { room: 'Room', queue: 'Matchmaking', practice: 'Practice' };
  return liveList.map((m) => `<div class="live-row my-2 rounded-2xl border border-white/7 bg-linear-to-r from-mine/8 via-card/70 to-other/8 px-3.5 py-2.5 text-left transition hover:border-white/14">
      <div class="flex items-center gap-2">
        <span class="chip">${m.mode}</span>
        <b class="truncate">${esc(m.kind === 'room' ? m.title : kind[m.kind])}</b>
        <span class="text-xs text-muted">${m.kind === 'room' ? 'Room' : m.kind === 'practice' ? 'vs bots' : ''}</span>
        <span class="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-live"><span class="live-dot"></span><span class="live-time tabular-nums" data-elapsed="${m.elapsed}">${clock(m.elapsed + performance.now() - liveReceivedAt)}</span></span>
        <button class="${btn(false, 'btn-sm py-1 text-xs')}" data-action="watch" data-match="${esc(m.id)}">Watch</button>
      </div>
      <div class="mt-1.5 flex items-center gap-2 text-[13px]">
        <div class="flex flex-1 flex-wrap gap-x-2.5 gap-y-1">${team(m.teams[0], 'text-mine')}</div>
        <span class="text-[11px] font-black text-faint italic">VS</span>
        <div class="flex flex-1 flex-wrap justify-end gap-x-2.5 gap-y-1">${team(m.teams[1], 'text-other')}</div>
      </div>
    </div>`).join('');
}

function sectionHead(title: string, right: string): string {
  return `<div class="mt-4 mb-1 flex items-center justify-between ${tw.wide}"><span class="section-label">${title}</span>${right}</div>`;
}

function showLobby(opts: { replace?: boolean } = {}): void {
  show('lobby', `
    ${logo}
    <div class="mt-1 inline-flex items-center gap-2.5 rounded-full border border-white/8 bg-card/60 py-1 pr-1.5 pl-1 text-sm text-muted">
      ${avatarHtml(myName, myAvatar, 30)}<span>Hi <b class="font-semibold text-text">${esc(myName)}</b></span>
      <span class="inline-flex items-center gap-1.5"><i class="size-1.5 rounded-full bg-mine shadow-[0_0_8px_var(--color-mine)]"></i>${lobby.online} online</span>
      <a href="#" class="rounded-full bg-white/6 px-3 py-1 text-xs font-semibold text-text transition hover:bg-white/12" data-action="rename">Edit profile</a>
      ${account
        ? `<a href="/player/${account.userId}" class="rounded-full bg-white/6 px-3 py-1 text-xs font-semibold text-text transition hover:bg-white/12" data-action="player" data-user="${account.userId}">My stats</a>`
        : '<a href="/login" class="rounded-full bg-mine/90 px-3 py-1 text-xs font-semibold text-ink transition hover:bg-mine" data-action="login">Sign up</a>'}
    </div>
    ${sectionHead('Rooms', `<button class="${btn(true, 'btn-sm')}" data-action="create-room">+ Create room</button>`)}
    ${roomError ? `<p class="${tw.error}">${esc(roomError)}</p>` : ''}
    ${roomCards()}
    ${sectionHead('Live matches', `<span class="rounded-full bg-card px-2 py-px text-xs text-muted">${liveList.length}</span>`)}
    <div class="my-2 max-h-[230px] overflow-y-auto ${tw.wide}">${liveRows()}</div>
    <div class="${tw.label}">Quick match</div>
    <div class="${tw.row}">${modeButtons(false)}</div>
    <div class="${tw.label}">Practice with bots</div>
    <div class="${tw.row}">${modeButtons(true)}</div>
    <p class="${tw.hint}">${controlsSummary()}</p>
    <div class="${tw.row}"><button class="${btn()}" data-action="leaderboard">🏆 Leaderboard</button><button class="${btn()}" data-action="controls">Controls</button></div>`, opts);
  roomError = '';
}

/**
 * Two team columns. The matchmaker fills teams alternately by joining order
 * (1st, 3rd, 5th vs 2nd, 4th, 6th), so slot i belongs to team i % 2.
 */
function queueTeams(s: QueueStatus): string {
  const mine = Math.max(0, s.players.findIndex((p) => p.id === myId)) % 2;
  const column = (team: number) => {
    const items: string[] = [];
    for (let i = team; i < s.needed; i += 2) {
      const p = s.players[i];
      items.push(p
        ? playerItem(team === mine, `${avatarHtml(p.name, p.avatar, 24)}${esc(p.name)}${p.id === myId ? you : ''}`)
        : emptyItem('Waiting…'));
    }
    return teamColumn(team === mine ? 'Your team' : 'Opponents', team === mine, items);
  };
  return teamsVs(column(mine), column(1 - mine));
}

function showCreateRoom(name = ''): void {
  const modes = MODE_LIST.map((m) =>
    `<button type="button" class="${btn(m === createMode)}" data-action="pick-mode" data-mode="${m}">${m}</button>`).join('');
  show('create-room', `
    <h2 class="${tw.h2}">Create a room</h2>
    <form id="room-form">
      <div class="${tw.row}"><input id="room-name" class="field" maxlength="24" placeholder="${esc(`${myName}'s room`)}" value="${esc(name)}" autofocus /></div>
      <div class="${tw.label}">Mode</div>
      <div class="${tw.row}">${modes}</div>
      <div class="${tw.row}"><button class="${btn(true)}" type="submit">Create</button><button type="button" class="${btn()}" data-action="lobby">Back</button></div>
    </form>`);
  document.getElementById('room-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = (document.getElementById('room-name') as HTMLInputElement).value.trim();
    send('room:create', { mode: createMode, name: value });
  });
}

const reconnecting = ' <span class="inline-flex items-center gap-1 text-[11px] font-semibold text-gold"><span class="size-1.5 animate-pulse rounded-full bg-gold"></span>reconnecting…</span>';

function showRoom(r: RoomState, replace = false): void {
  const size = MODES[r.mode];
  const mine = r.teams[1].some((p) => p.id === myId) ? 1 : 0;
  const column = (team: number) => {
    const items = r.teams[team].map((p) => playerItem(team === mine,
      `<span class="${p.offline ? 'opacity-40 grayscale' : ''}">${avatarHtml(p.name, p.avatar, 24)}</span><span class="${p.offline ? 'text-muted' : ''}">${esc(p.name)}</span>${
        p.id === myId ? you : ''}${p.offline ? reconnecting : ''}${p.id === r.hostId ? hostBadge : ''}`));
    for (let i = r.teams[team].length; i < size; i++) items.push(emptyItem('Open seat'));
    return teamColumn(team === mine ? 'Your team' : 'Opponents', team === mine, items);
  };
  const isHost = r.hostId === myId;
  const away = r.teams.flat().find((p) => p.offline);
  const full = r.teams.every((t) => t.length === size);
  const canSwitch = r.teams[1 - mine].length < size;
  const hostName = r.teams.flat().find((p) => p.id === r.hostId)?.name ?? '';
  const controls = r.status === 'playing'
    ? `<p class="${tw.p}">Match in progress…</p>`
    : isHost
      ? `<div class="${tw.row}">
           <button class="${btn(true)}" data-action="start-room"${full && !away ? '' : ' disabled'}>Start</button>
           ${full ? '' : `<button class="${btn()}" data-action="start-bots"${away ? ' disabled' : ''}>Start with bots</button>`}
         </div>
         <p class="${tw.hint}">${away
           ? `Waiting for ${esc(away.name)} to reconnect (their seat is kept for ${RECONNECT_GRACE_MS / 1000} seconds).`
           : full ? 'Everyone is here.' : 'Start unlocks when every seat is taken, or fill empty seats with bots.'}</p>`
      : `<p class="${tw.p}">Waiting for the host to start…</p>`;
  show('room', `
    <h2 class="${tw.h2}">${esc(r.name)}</h2>
    <p class="${tw.p}">${r.mode} room · host ${esc(hostName)}</p>
    ${roomError ? `<p class="${tw.error}">${esc(roomError)}</p>` : ''}
    ${teamsVs(column(mine), column(1 - mine))}
    ${controls}
    <div class="${tw.row}">
      ${r.status === 'waiting' && canSwitch ? `<button class="${btn()}" data-action="switch-team">Switch team</button>` : ''}
      <button class="${btn()}" data-action="leave-room">Leave room</button>
    </div>
    <div class="mt-3.5 flex items-center justify-center gap-2 text-xs text-muted">
      <span>Invite link</span>
      <input id="invite-link" class="field w-[230px] px-2.5 py-1.5 text-xs" readonly value="${esc(`${location.origin}/room/${r.id}`)}" />
      <button class="${btn(false, 'btn-sm')}" data-action="copy-invite">Copy</button>
    </div>`, { replace });
  roomError = '';
}

function showQueue(s: QueueStatus): void {
  show('queue', `
    <h2 class="${tw.h2}">Finding a ${s.mode} match</h2>
    ${spinner}
    <p class="${tw.p}">${s.waiting} / ${s.needed} players</p>
    ${queueTeams(s)}
    <p class="${tw.hint}">Teams can still change if someone leaves before the match starts.<br />Testing alone? Open more browser tabs and join the same mode.</p>
    <div class="${tw.row}"><button class="${btn()}" data-action="cancel">Cancel</button></div>`);
}

/** Score table for the end of a match; the winning team's rows are highlighted. */
function statsTable(
  teams: PlayerTag[][], end: MatchEnd, side: (team: number) => string, me = '',
): string {
  const head = ['Team', 'Player', 'Score', 'Lines', 'Sent'].map((h) => `<th class="${tw.th}">${h}</th>`).join('');
  const rows = teams.map((team, i) => team.map((p) => {
    const s = end.stats[p.id] ?? { lines: 0, sent: 0, score: 0 };
    const who = playerLink(p, 22, p.id === me ? ' (you)' : '');
    const cells = [side(i), who, s.score.toLocaleString(), s.lines, s.sent].map((c) => `<td class="${tw.td}">${c}</td>`).join('');
    return `<tr class="${i === end.winner ? 'text-win' : ''}">${cells}</tr>`;
  }).join('')).join('');
  return `<table class="${tw.table}"><tr>${head}</tr>${rows}</table>`;
}

function showResults(end: MatchEnd, start: MatchStart): void {
  const won = end.winner === start.yourTeam;
  const title = end.winner === -1 ? 'No winner' : won ? 'Victory!' : 'Defeat';
  const color = end.winner === -1 ? '' : won ? 'text-win' : 'text-lose';
  show('results', `
    <h2 class="${tw.h2} ${color}">${title}</h2>
    ${statsTable(start.teams, end, (i) => (i === start.yourTeam ? 'Your team' : 'Opponents'), myId)}
    ${savedLine(start.matchId)}
    <div class="${tw.row}">${room
      ? `<button class="${btn(true)}" data-action="back-room">Back to room</button><button class="${btn()}" data-action="leave-room">Leave room</button>`
      : `<button class="${btn(true)}" data-action="again">Play again</button><button class="${btn()}" data-action="lobby">Lobby</button>`}
    </div>`);
}

function showWatchResults(end: MatchEnd, begin: WatchBegin): void {
  const teamName = (i: number) => begin.teams[i].map((p) => p.name).join(' + ');
  const title = end.winner === -1 ? 'No winner' : `${esc(teamName(end.winner))} win${begin.teams[end.winner].length === 1 ? 's' : ''}!`;
  show('watch-results', `
    <h2 class="${tw.h2}">${title}</h2>
    <p class="${tw.p}">${esc(begin.title)} · ${begin.mode}</p>
    ${statsTable(begin.teams, end, (i) => (i === 0 ? 'Green' : 'Purple'))}
    <div class="${tw.row}"><button class="${btn(false, 'btn-sm')}" data-action="match-record" data-match="${esc(begin.matchId)}">Match details</button></div>
    <div class="${tw.row}"><button class="${btn(true)}" data-action="stop-watch">Lobby</button></div>`);
}

/** Online matches can't be paused: the menu sits on top while the game keeps running. */
function showMenu(): void {
  show('menu', `
    <h2 class="${tw.h2}">Menu</h2>
    <p class="${tw.p}">The match keeps running: online games can't be paused.</p>
    <div class="${tw.row}"><button class="${btn(true)}" data-action="resume">Resume</button></div>
    <div class="${tw.row}"><button class="${btn()}" data-action="sound">Sound: ${sfx.muted ? 'off' : 'on'}</button></div>
    <div class="${tw.row}"><button class="${btn()}" data-action="controls">Controls</button></div>
    <div class="${tw.row}"><button class="${btn()}" data-action="forfeit">Leave match</button></div>
    <p class="${tw.hint}">Leaving counts as being knocked out. Esc closes this menu.</p>`);
}

function controlsSummary(): string {
  const b = getBindings();
  return `${keyLabel(b.left)} / ${keyLabel(b.right)} move · ${keyLabel(b.rotate)} rotate · ${keyLabel(b.hardDrop)} drop · `
    + `${keyLabel(b.softDrop)} soft drop · ${keyLabel(b.rotateBack)} rotate back · ${keyLabel(b.hold)} hold`;
}

function showControls(): void {
  const b = getBindings();
  const rows = ACTIONS.map(({ action, label }) => {
    const waiting = capturing === action;
    return `<tr><td class="px-3 py-[5px] text-left text-muted">${label}</td><td class="px-3 py-[5px]"><button class="${
      btn(false, `min-w-[130px] px-3.5 py-[7px]${waiting ? ' border-mine text-mine' : ''}`)}" data-action="bind" data-bind="${action}">${
      waiting ? 'Press a key…' : esc(keyLabel(b[action]))}</button></td></tr>`;
  }).join('');
  const active = activePreset();
  const presets = PRESETS.map((p, i) =>
    `<button class="${btn(i === active)}" data-action="preset" data-index="${i}">${esc(p.name)}</button>`).join('');
  const warning = ctrlWarning();
  show('controls', `
    <h2 class="${tw.h2}">Controls</h2>
    <div class="${tw.row}">${presets}</div>
    <p class="${tw.p}">${active === -1 ? 'Custom layout' : 'Click a key to change it.'}</p>
    <table class="${tw.table}">${rows}</table>
    ${warning ? `<p class="${tw.error}">${esc(warning)}</p>` : ''}
    <p class="${tw.hint}">${capturing ? 'Press the new key, or Esc to cancel.' : 'Picking a key that is already used swaps the two.'}</p>
    <div class="${tw.row}"><button class="${btn(true)}" data-action="controls-done">Done</button></div>`);
}

function closeControls(): void {
  capturing = null;
  if (controlsReturn === 'menu' && match) showMenu();
  else showLobby();
}

function joinQueue(mode: Mode, bots: boolean): void {
  lastQueue = { mode, bots };
  send('queue:join', { mode, bots });
  if (!bots) showQueue({ mode, waiting: 1, needed: MODES[mode] * 2, players: [{ id: myId, name: myName, avatar: myAvatar }] });
}

ui.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!el) return;
  e.preventDefault();
  switch (el.dataset.action) {
    case 'queue':
      joinQueue(el.dataset.mode as Mode, el.dataset.bots === 'true');
      break;
    case 'cancel':
      send('queue:leave');
      showLobby();
      break;
    case 'again':
      leaveMatch();
      if (lastQueue) joinQueue(lastQueue.mode, lastQueue.bots);
      else showLobby();
      break;
    case 'lobby':
      leaveMatch();
      if (!myId) showProfile(true); // not introduced yet (left the login page on the first visit)
      else showLobby();
      break;
    case 'rename':
      showProfile();
      break;
    case 'resume':
      show('match', '');
      break;
    case 'sound':
      sfx.toggle();
      syncSettings();
      showMenu();
      break;
    case 'forfeit':
      leaveMatch();
      if (room) send('room:leave');
      room = null;
      showLobby();
      break;
    case 'create-room':
      showCreateRoom();
      break;
    case 'pick-mode': {
      const typed = (document.getElementById('room-name') as HTMLInputElement | null)?.value ?? '';
      createMode = el.dataset.mode as Mode;
      showCreateRoom(typed);
      break;
    }
    case 'join-room':
      send('room:join', { roomId: el.dataset.room! });
      break;
    case 'watch':
      if (el.dataset.match) startWatching(el.dataset.match);
      break;
    case 'login':
      if (el.dataset.mode === 'login' || el.dataset.mode === 'signup') authMode = el.dataset.mode;
      authError = '';
      authBusy = false;
      showLogin();
      break;
    case 'auth-mode':
      authMode = el.dataset.mode === 'login' ? 'login' : 'signup';
      authError = '';
      showLogin();
      break;
    case 'logout':
      send('auth:logout');
      break;
    case 'player':
      showPlayer(Number(el.dataset.user));
      break;
    case 'leaderboard':
      showLeaderboard();
      break;
    case 'match-record':
      showMatchRecord(el.dataset.match!);
      break;
    case 'back':
      history.back();
      break;
    case 'play-here':
      replaced = false;
      sessionStorage.removeItem(RESUME_KEY); // the other tab keeps that player
      showConnecting();
      socket.connect();
      break;
    case 'stop-watch':
      stopWatching();
      showLobby();
      break;
    case 'switch-team':
      send('room:switch');
      break;
    case 'start-room':
      send('room:start', { fillBots: false });
      break;
    case 'start-bots':
      send('room:start', { fillBots: true });
      break;
    case 'leave-room':
      leaveMatch();
      send('room:leave');
      room = null;
      showLobby();
      break;
    case 'copy-invite': {
      const input = document.getElementById('invite-link') as HTMLInputElement;
      input.select();
      void navigator.clipboard?.writeText(input.value).catch(() => document.execCommand('copy'));
      el.textContent = 'Copied!';
      break;
    }
    case 'back-room':
      leaveMatch();
      if (room) showRoom(room);
      else showLobby();
      break;
    case 'controls':
      controlsReturn = screen === 'menu' ? 'menu' : 'lobby';
      capturing = null;
      showControls();
      break;
    case 'bind':
      capturing = el.dataset.bind as Action;
      showControls();
      break;
    case 'preset':
      capturing = null;
      applyPreset(Number(el.dataset.index));
      syncSettings();
      showControls();
      break;
    case 'controls-done':
      closeControls();
      break;
  }
});

// Key capture for the Controls screen runs first and swallows the key,
// so it never reaches the game or the shortcuts below.
window.addEventListener('keydown', (e) => {
  if (screen !== 'controls' || !capturing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!RESERVED.has(e.code)) {
    setBinding(capturing, e.code);
    syncSettings();
  }
  capturing = null;
  showControls();
}, { capture: true });

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.target instanceof HTMLInputElement) return;
  if (screen === 'controls') {
    if (e.code === 'Escape') closeControls();
    return;
  }
  if (e.code === 'KeyM' && !actionFor('KeyM')) {
    sfx.toggle();
    syncSettings();
    if (screen === 'menu') showMenu();
  } else if (e.code === 'Escape') {
    if (screen === 'watch' && watching) {
      stopWatching();
      showLobby();
    } else if (screen === 'match') showMenu();
    else if (screen === 'menu') show('match', '');
  }
});

socket.on('connect', () => {
  if (myName) send('hello', { name: myName, avatar: myAvatar });
  else showProfile(true);
});
socket.on('disconnect', () => {
  pendingPath = location.pathname;
  routed = false;
  room = null;
  if (match) {
    match.dispose();
    match = null;
  }
  watching?.dispose();
  watching = null;
  watchId = null;
  if (replaced) {
    show('connecting', `${logo}<p class="${tw.p}">You opened the game in another tab, so it continues there.</p>
      <div class="${tw.row}"><button class="${btn(true)}" data-action="play-here">Play here as a new player</button></div>`);
  } else showConnecting('Connection lost. Reconnecting…');
});

on('welcome', ({ id, name, avatar, account: acc, settings, resumeKey }) => {
  sessionStorage.setItem(RESUME_KEY, resumeKey);
  myId = id;
  myName = name;
  myAvatar = avatar;
  account = acc;
  if (settings) applySettings(settings);
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(AVATAR_KEY, avatar);
  if (!routed) {
    // First login (or reconnect): open the page the address points at.
    routed = true;
    routeTo(pendingPath);
  } else {
    showLobby();
  }
});
on('auth:ok', ({ token, account: acc, name, avatar, settings }) => {
  localStorage.setItem(TOKEN_KEY, token);
  account = acc;
  myName = name;
  myAvatar = avatar;
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(AVATAR_KEY, avatar);
  applySettings(settings);
  authBusy = false;
  authError = '';
  if (!myId) {
    // Logged in from the very first screen: introduce ourselves now, then open the lobby.
    pendingPath = '/';
    send('hello', { name, avatar });
  } else if (screen === 'login') showLobby({ replace: true });
});
on('auth:error', ({ message }) => {
  authBusy = false;
  authError = message;
  if (screen === 'login') {
    const typed = (document.getElementById('auth-user') as HTMLInputElement | null)?.value ?? '';
    showLogin();
    (document.getElementById('auth-user') as HTMLInputElement).value = typed;
  }
});
on('session:replaced', () => {
  replaced = true;
});
on('auth:out', () => {
  localStorage.removeItem(TOKEN_KEY);
  account = null;
  if (screen === 'name') showProfile();
  else if (screen === 'lobby') showLobby();
});
on('match:saved', (saved) => {
  lastSaved = saved;
  if (screen === 'results' && match && lastEnd) showResults(lastEnd, match.start);
});
on('lobby', (info) => {
  lobby = info;
  if (screen === 'lobby') showLobby();
});
on('rooms', (list) => {
  roomList = list;
  if (screen === 'lobby') showLobby();
});
on('live', (list) => {
  liveList = list;
  liveReceivedAt = performance.now();
  if (screen === 'lobby') showLobby();
});
// Keep the live-match timers ticking without re-rendering the lobby.
setInterval(() => {
  if (screen !== 'lobby') return;
  ui.querySelectorAll<HTMLElement>('.live-time').forEach((el) => {
    el.textContent = `${clock(Number(el.dataset.elapsed) + performance.now() - liveReceivedAt)}`;
  });
}, 1000);
on('room:state', (state) => {
  room = state;
  if (!state) {
    if (screen === 'room' || screen === 'create-room') showLobby();
    return;
  }
  // During a match or on the results screen, just remember it for "Back to room".
  if (screen === 'lobby' || screen === 'create-room' || screen === 'room' || screen === 'connecting') {
    // Arriving from /rooms/new or "Joining room…" replaces that address with the room's own.
    showRoom(state, screen === 'create-room' || screen === 'connecting');
  }
});
on('room:error', ({ message }) => {
  roomError = message;
  if (screen === 'room' && room) showRoom(room);
  else if (screen === 'lobby' || screen === 'connecting') showLobby({ replace: true });
});
on('queue:status', (s) => {
  if (s && screen === 'queue') showQueue(s);
});
on('match:start', (start) => {
  // Only clean up locally: the server has already moved us into the new match,
  // so sending match:leave here would forfeit it.
  match?.dispose();
  // The server stops spectating when you become a player.
  watching?.dispose();
  watching = null;
  watchId = null;
  const fromQueue = screen === 'queue';
  match = new MatchView(canvas, start, myId, sfx, () => {
    if (screen === 'match') showMenu();
  });
  // From matchmaking, Back should not return to the finished queue page.
  show('match', '', { replace: fromQueue });
});
on('watch:begin', (begin) => {
  if (watchId !== begin.matchId) return;
  watching?.dispose();
  lastEnd = null;
  watching = new SpectatorView(canvas, begin, () => {
    stopWatching();
    showLobby();
  });
  show('watch', '', { replace: true });
});
on('watch:error', ({ message }) => {
  watchId = null;
  roomError = message;
  showLobby({ replace: true });
});
on('match:end', (end) => {
  if (watching && !match) {
    watching.finish();
    lastEnd = end;
    showWatchResults(end, watching.begin);
    return;
  }
  if (!match) return;
  match.finish();
  lastEnd = end;
  sfx.play(end.winner === match.start.yourTeam ? 'win' : 'lose');
  showResults(end, match.start);
});

let last = performance.now();
function frame(now: number): void {
  const dt = now - last;
  last = now;
  match?.frame(dt);
  watching?.frame(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
showConnecting();
