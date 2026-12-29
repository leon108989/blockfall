/**
 * Tailwind class lists shared by the HTML pages. The theme colours (mine, other, live, card, …)
 * and the .btn / .field / .chip / .section-label / .avatar components live in style.css.
 * Keep every class name written out in full: Tailwind finds classes by scanning the source.
 */
/** Escapes text for use inside HTML. */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export const tw = {
  h2: 'mb-3 text-[28px] font-bold tracking-tight',
  p: 'my-2 text-muted',
  row: 'my-2.5 flex flex-wrap justify-center gap-2.5',
  label: 'section-label mt-4',
  hint: 'mt-3.5 text-xs text-muted',
  error: 'my-2 text-lose',
  /** Placeholder box for an empty list. */
  empty: 'my-2 rounded-2xl border border-dashed border-edge px-4 py-4 text-sm text-muted',
  /** Width of the lobby's room and live-match sections. */
  wide: 'mx-auto w-[min(640px,80vw)] max-w-full',
  table: 'mx-auto my-3 border-collapse',
  th: 'px-3 py-1 text-left text-[13px] font-semibold text-muted',
  td: 'px-3 py-1 text-left',
  who: 'inline-flex items-center gap-[7px]',
};

/** The game's wordmark: a small two-team block icon, then BLOCKFALL VERSUS. */
export const logo = `<div class="mb-2 flex items-center justify-center gap-3">
  <span class="grid grid-cols-2 gap-[3px] rotate-12" aria-hidden="true">
    <i class="size-3.5 rounded-[4px] bg-mine shadow-[0_0_12px_rgb(95_208_160/0.6)]"></i><i class="size-3.5 rounded-[4px] bg-mine/35"></i>
    <i class="size-3.5 rounded-[4px] bg-other/35"></i><i class="size-3.5 rounded-[4px] bg-other shadow-[0_0_12px_rgb(177_140_242/0.6)]"></i>
  </span>
  <h1 class="text-[32px] leading-none font-extrabold tracking-tight">BLOCKFALL <span class="bg-linear-to-r from-mine to-other bg-clip-text text-transparent">VERSUS</span></h1>
</div>`;

export const spinner =
  '<div class="mx-auto my-3.5 size-7 animate-spin-slow rounded-full border-3 border-line border-t-mine"></div>';

/** Class list for a button; primary = the green call-to-action style. */
export function btn(primary = false, extra = ''): string {
  return `btn${primary ? ' btn-primary' : ''}${extra ? ` ${extra}` : ''}`;
}

/** One team's column on the queue and room pages: green for your team, purple for the other. */
export function teamColumn(title: string, mine: boolean, items: string[]): string {
  return `<div class="w-[190px]">
    <div class="mb-2 text-xs font-bold tracking-[0.18em] uppercase ${mine ? 'text-mine' : 'text-other'}">${title}</div>
    <ul class="m-0 list-none p-0 text-left">${items.join('')}</ul>
  </div>`;
}

export function playerItem(mine: boolean, inner: string): string {
  return `<li class="my-1.5 flex items-center gap-2 rounded-xl border border-l-3 border-y-white/6 border-r-white/6 px-3 py-2 font-semibold text-text ${
    mine ? 'border-l-mine bg-linear-to-r from-mine/14 to-card' : 'border-l-other bg-linear-to-r from-other/14 to-card'}">${inner}</li>`;
}

export function emptyItem(text: string): string {
  return `<li class="my-1.5 rounded-xl border border-dashed border-edge px-3 py-2 text-faint">${text}</li>`;
}

export function teamsVs(left: string, right: string): string {
  return `<div class="mt-4 mb-2 flex items-start justify-center gap-3.5">${left}<div class="self-center pt-6 text-xl font-black text-faint italic">VS</div>${right}</div>`;
}

export const you = ' <em class="font-normal text-muted not-italic">(you)</em>';
export const hostBadge = ' <span class="ml-auto rounded-md bg-gold px-1.5 py-px text-[10px] font-bold tracking-wide text-ink">HOST</span>';

/** Dots showing the team sizes of a mode, e.g. ●● vs ●● for 2v2. */
export function teamDots(size: number): string {
  const dots = (color: string) => Array.from({ length: size }, () => `<i class="size-1.5 rounded-full ${color}"></i>`).join('');
  return `<span class="mt-1 flex items-center gap-1">${dots('bg-mine')}<span class="mx-0.5 text-[9px] font-bold text-faint">VS</span>${dots('bg-other')}</span>`;
}
