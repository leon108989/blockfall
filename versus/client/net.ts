import { io } from 'socket.io-client';
import type { ClientRequests, ClientToServer, ServerToClient } from '../shared/protocol';

export const TOKEN_KEY = 'versus.token';
/**
 * Per-tab reconnect key (sessionStorage): survives a reload of this tab, so you keep your room seat,
 * but each tab is still its own player. It holds no profile data, only the server's random key.
 */
export const RESUME_KEY = 'versus.resume';

/**
 * Same origin: in development Vite proxies /socket.io to the game server.
 * A saved login token goes with every (re)connection in the handshake: no cookies are used.
 */
export const socket = io({
  auth: (cb) => cb({ token: localStorage.getItem(TOKEN_KEY) ?? '', resume: sessionStorage.getItem(RESUME_KEY) ?? '' }),
});

export function send<E extends keyof ClientToServer>(event: E, ...args: Parameters<ClientToServer[E]>): void {
  socket.emit(event, ...args);
}

/** Asks the server a question and waits for its reply (null after 8 s without one). */
export async function request<E extends keyof ClientRequests>(
  event: E, ...args: Parameters<ClientRequests[E]>
): Promise<ReturnType<ClientRequests[E]> | null> {
  try {
    return await socket.timeout(8000).emitWithAck(event as string, ...args);
  } catch {
    return null;
  }
}

/** Subscribes to a server event; returns a function that unsubscribes. */
export function on<E extends keyof ServerToClient>(event: E, fn: ServerToClient[E]): () => void {
  const handler = fn as (...args: unknown[]) => void;
  socket.on(event as string, handler);
  return () => {
    socket.off(event as string, handler);
  };
}
