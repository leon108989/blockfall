/**
 * Avatars: '' means the default (first character of the name on a coloured circle),
 * otherwise one of the emoji below or a small uploaded image as a data: URL.
 */
export const AVATAR_EMOJIS = [
  '😀', '😎', '🤠', '🥷', '👽', '👾', '🐱', '🐶', '🦊', '🐼', '🐸', '🐙', '🦄', '🐲', '🦁', '🐧',
  '🔥', '⚡', '⭐', '🍀', '🎮', '🚀', '💎', '👑',
];
export const BOT_AVATAR = '🤖';
/** Upper limit for an uploaded image avatar (the client sends ~96×96 JPEGs, a few KB). */
export const MAX_IMAGE_AVATAR = 40_000;

const IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

export function isImageAvatar(a: string): boolean {
  return a.startsWith('data:image/');
}

/** Server-side check: anything unexpected falls back to the default letter avatar. */
export function cleanAvatar(v: unknown): string {
  if (typeof v !== 'string' || v === '') return '';
  if (AVATAR_EMOJIS.includes(v)) return v;
  if (v.length <= MAX_IMAGE_AVATAR && IMAGE_RE.test(v)) return v;
  return '';
}

/** First character of the name (handles emoji and accented letters), upper-cased. */
export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0] ?? '?';
  return first.toUpperCase();
}

const COLORS = ['#e57373', '#f06292', '#ba68c8', '#7986cb', '#4fc3f7', '#4db6ac', '#81c784', '#ffb74d', '#a1887f', '#90a4ae'];

/** Stable background colour for a name's letter avatar. */
export function letterColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return COLORS[h % COLORS.length];
}
