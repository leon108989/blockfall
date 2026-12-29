import type { LeaderboardRow, MatchRecord, MatchRecordPlayer, PlayerProfile } from '../shared/protocol';
import { avatarHtml } from './avatar';
import { btn, esc, logo, tw } from './ui';

const KIND = { room: 'Room', queue: 'Matchmaking', practice: 'Practice vs bots' } as const;

/** "just now", "5 min ago", "3 h ago", or a date. */
export function ago(time: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - time) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

function ratingChange(n: number | null): string {
  if (n === null) return '<span class="text-faint">—</span>';
  const color = n > 0 ? 'text-win' : n < 0 ? 'text-lose' : 'text-muted';
  return `<span class="font-semibold tabular-nums ${color}">${signed(n)}</span>`;
}

/** A player's name, linked to their stats page when they have an account. */
export function playerLink(p: { name: string; avatar: string; userId?: number | null }, size = 22, suffix = ''): string {
  const inner = `${avatarHtml(p.name, p.avatar, size)}<span>${esc(p.name)}${suffix}</span>`;
  return p.userId
    ? `<a href="/player/${p.userId}" class="${tw.who} rounded-md hover:text-mine hover:underline" data-action="player" data-user="${p.userId}">${inner}</a>`
    : `<span class="${tw.who}">${inner}</span>`;
}

export function loginHtml(mode: 'login' | 'signup', error: string, guestName: string, busy: boolean): string {
  const signup = mode === 'signup';
  const tab = (m: 'login' | 'signup', label: string) =>
    `<button type="button" class="flex-1 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition ${
      m === mode ? 'bg-card text-text shadow' : 'text-muted hover:text-text'}" data-action="auth-mode" data-mode="${m}">${label}</button>`;
  return `
    ${logo}
    <p class="${tw.p}">${signup
      ? `Keep your stats, rating and controls on every device. Your profile <b class="text-text">${esc(guestName)}</b> carries over.`
      : 'Welcome back! Log in to pick up your stats and settings.'}</p>
    <div class="mx-auto my-4 flex w-[300px] gap-1 rounded-xl border border-white/8 bg-ink/60 p-1">${tab('login', 'Log in')}${tab('signup', 'Sign up')}</div>
    <form id="auth-form" class="mx-auto flex w-[300px] flex-col gap-2.5 text-left">
      <label class="text-xs font-semibold text-muted">Username
        <input id="auth-user" class="field mt-1 w-full" maxlength="16" autocomplete="username" ${signup ? 'placeholder="3–16 letters, numbers or _"' : ''} autofocus />
      </label>
      <label class="text-xs font-semibold text-muted">Password
        <input id="auth-pass" class="field mt-1 w-full" type="password" maxlength="128" autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'placeholder="At least 6 characters"' : ''} />
      </label>
      ${error ? `<p class="${tw.error} text-center text-sm">${esc(error)}</p>` : ''}
      <button class="${btn(true, 'mt-1 w-full')}" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
    </form>
    <div class="${tw.row} mt-4"><button class="${btn(false, 'btn-sm')}" data-action="lobby">Keep playing as a guest</button></div>`;
}

function statTile(label: string, value: string, accent = 'text-text'): string {
  return `<div class="rounded-2xl border border-white/7 bg-card/70 px-3 py-3">
    <div class="text-2xl leading-tight font-bold tabular-nums ${accent}">${value}</div>
    <div class="mt-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">${label}</div>
  </div>`;
}

export function playerHtml(p: PlayerProfile, mine: boolean): string {
  const s = p.stats;
  const winRate = s.games ? `${Math.round((s.wins / s.games) * 100)}%` : '—';
  const recent = p.recent.length === 0
    ? `<p class="${tw.empty}">No finished matches yet.</p>`
    : `<div class="flex flex-col gap-1.5">${p.recent.map((m) => `
        <a href="/matches/${esc(m.id)}" data-action="match-record" data-match="${esc(m.id)}"
          class="flex items-center gap-3 rounded-xl border border-white/6 bg-card/60 px-3 py-2 text-left text-sm transition hover:border-white/15 hover:bg-card">
          <span class="w-11 rounded-md px-1.5 py-0.5 text-center text-[11px] font-bold ${m.won ? 'bg-win/15 text-win' : 'bg-lose/12 text-lose'}">${m.won ? 'WIN' : 'LOSS'}</span>
          <span class="chip">${m.mode}</span>
          <span class="min-w-0 flex-1 truncate">${esc(m.kind === 'room' ? m.title : KIND[m.kind])}</span>
          <span class="text-xs text-muted tabular-nums">${m.score.toLocaleString()} pts</span>
          <span class="w-9 text-right text-xs">${ratingChange(m.ratingChange)}</span>
          <span class="w-20 text-right text-xs text-faint">${ago(m.endedAt)}</span>
        </a>`).join('')}</div>`;
  return `
    <div class="flex items-center justify-center gap-4">
      ${avatarHtml(p.name, p.avatar, 72)}
      <div class="text-left">
        <h2 class="text-[28px] leading-tight font-bold tracking-tight">${esc(p.name)}${mine ? ' <span class="align-middle text-sm font-semibold text-mine">(you)</span>' : ''}</h2>
        <div class="text-sm text-muted">@${esc(p.username)} · joined ${ago(p.joinedAt)}</div>
      </div>
    </div>
    <div class="mx-auto mt-5 grid w-[min(560px,80vw)] grid-cols-3 gap-2.5">
      ${statTile('Rating', String(s.rating), 'bg-linear-to-r from-mine to-other bg-clip-text text-transparent')}
      ${statTile('Games', String(s.games))}
      ${statTile('Win rate', winRate, s.games ? 'text-win' : 'text-text')}
      ${statTile('Best score', s.bestScore.toLocaleString())}
      ${statTile('Lines', s.lines.toLocaleString())}
      ${statTile('Rows sent', s.sent.toLocaleString())}
    </div>
    <div class="mt-5 mb-2 ${tw.wide} w-[min(560px,80vw)] text-left"><span class="section-label">Recent matches</span></div>
    <div class="mx-auto w-[min(560px,80vw)]">${recent}</div>
    <div class="${tw.row} mt-4">
      <button class="${btn()}" data-action="leaderboard">Leaderboard</button>
      <button class="${btn(true)}" data-action="lobby">Lobby</button>
    </div>`;
}

export function leaderboardHtml(rows: LeaderboardRow[], myUserId: number | null): string {
  const medal = (rank: number) => ['🥇', '🥈', '🥉'][rank - 1] ?? `<span class="text-muted tabular-nums">${rank}</span>`;
  const body = rows.length === 0
    ? `<p class="${tw.empty}">No ranked players yet. Sign up and finish a match to appear here.</p>`
    : `<div class="flex flex-col gap-1.5">${rows.map((r) => `
        <a href="/player/${r.userId}" data-action="player" data-user="${r.userId}"
          class="flex items-center gap-3 rounded-xl border px-3 py-2 text-left transition hover:border-white/15 hover:bg-card ${
            r.userId === myUserId ? 'border-mine/40 bg-mine/10' : 'border-white/6 bg-card/60'}">
          <span class="w-7 text-center text-lg">${medal(r.rank)}</span>
          ${avatarHtml(r.name, r.avatar, 28)}
          <span class="min-w-0 flex-1 truncate font-semibold">${esc(r.name)}${r.userId === myUserId ? ' <span class="text-xs text-mine">(you)</span>' : ''}</span>
          <span class="w-24 text-right text-xs text-muted tabular-nums">${r.wins}W · ${r.games - r.wins}L</span>
          <span class="w-14 text-right font-bold tabular-nums">${r.rating}</span>
        </a>`).join('')}</div>`;
  return `
    <h2 class="${tw.h2}">🏆 Leaderboard</h2>
    <p class="${tw.p}">Ranked by rating. Only matchmaking and rooms without bots change it; wins and losses count every game.</p>
    <div class="mx-auto mt-4 w-[min(520px,80vw)]">${body}</div>
    <div class="${tw.row} mt-4"><button class="${btn(true)}" data-action="lobby">Lobby</button></div>`;
}

export function matchRecordHtml(m: MatchRecord): string {
  const teamName = (i: number) => m.teams[i]?.map((p) => p.name).join(' + ') ?? '';
  const title = m.winner === -1 ? 'No winner' : `${esc(teamName(m.winner))} won`;
  const head = ['Team', 'Player', 'Score', 'Lines', 'Sent', ...(m.rated ? ['Rating'] : [])]
    .map((h) => `<th class="${tw.th}">${h}</th>`).join('');
  const row = (p: MatchRecordPlayer, team: number) => {
    const cells = [
      team === 0 ? '<span class="text-mine">Green</span>' : '<span class="text-other">Purple</span>',
      playerLink(p), p.score.toLocaleString(), p.lines, p.sent,
      ...(m.rated ? [p.ratingAfter === null ? '<span class="text-faint">—</span>'
        : `${p.ratingAfter} ${ratingChange(p.ratingAfter - (p.ratingBefore ?? p.ratingAfter))}`] : []),
    ];
    return `<tr class="${team === m.winner ? 'text-win' : ''}">${cells.map((c) => `<td class="${tw.td}">${c}</td>`).join('')}</tr>`;
  };
  return `
    <h2 class="${tw.h2}">${title}</h2>
    <p class="${tw.p}"><span class="chip">${m.mode}</span> ${esc(m.kind === 'room' ? m.title : KIND[m.kind])} · ${
      new Date(m.endedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${duration(m.endedAt - m.startedAt)}${
      m.rated ? ' · <span class="text-mine">rated</span>' : ''}</p>
    <table class="${tw.table}"><tr>${head}</tr>${m.teams.map((t, i) => t.map((p) => row(p, i)).join('')).join('')}</table>
    <div class="${tw.row}"><button class="${btn()}" data-action="back">Back</button><button class="${btn(true)}" data-action="lobby">Lobby</button></div>`;
}
