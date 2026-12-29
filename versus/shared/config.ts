/** Players per team for each mode. */
export const MODES = { '1v1': 1, '2v2': 2, '3v3': 3 } as const;
export type Mode = keyof typeof MODES;

export function isMode(v: unknown): v is Mode {
  return typeof v === 'string' && v in MODES;
}

/**
 * Garbage rows sent for clearing N lines at once (index = lines cleared).
 * A single line sends nothing; 2, 3 or 4 lines send that many rows.
 */
export const ATTACK_TABLE = [0, 0, 2, 3, 4];

/** Flight time of sent rows. They can be cancelled until they land; on landing they rise and the falling piece is skipped. */
export const GARBAGE_DELAY = 750;
export const COUNTDOWN_MS = 3000;
/** Gravity level goes up every LEVEL_UP_MS of match time. */
export const LEVEL_UP_MS = 30000;
export const MAX_LEVEL = 15;
export const BOARD_SEND_INTERVAL = 100;
export const SERVER_PORT = 3001;
/** How long a player who lost their connection keeps their room seat while they reconnect. */
export const RECONNECT_GRACE_MS = 30_000;
