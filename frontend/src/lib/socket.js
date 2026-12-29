import { io } from 'socket.io-client';
import { isRealtimeWsEnabled, resolveApiOrigin } from './api';

let sharedSocket = null;
let socketUnavailable = false;
let consecutiveErrors = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('travex:server-recovered', () => {
    consecutiveErrors = 0;
    if (isRealtimeWsEnabled()) {
      socketUnavailable = false;
    }
  });
}

function resolveSocketBase() {
  const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  const explicit = String(env.VITE_REALTIME_URL || '').trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  const origin = resolveApiOrigin();
  return origin || undefined; // Same-origin connection in Vite dev proxy or monolithic Node/Render build
}

export function getRealtimeSocket() {
  if (typeof window === 'undefined' || socketUnavailable || !isRealtimeWsEnabled()) return null;
  if (sharedSocket) {
    if (!sharedSocket.connected) sharedSocket.connect();
    return sharedSocket;
  }
  const base = resolveSocketBase();
  sharedSocket = io(base || window.location.origin, {
    path: '/socket.io',
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 4,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    timeout: 12000,
  });
  sharedSocket.on('connect', () => {
    consecutiveErrors = 0;
  });
  sharedSocket.on('connect_error', () => {
    consecutiveErrors += 1;
    // On serverless hosts without persistent Socket.IO (e.g. Vercel), stop retrying cleanly and let HTTP polling/SSE handle updates.
    if ((!isRealtimeWsEnabled() || consecutiveErrors >= 3) && sharedSocket) {
      socketUnavailable = true;
      sharedSocket.io.opts.reconnection = false;
      sharedSocket.disconnect();
    }
  });
  return sharedSocket;
}

export function isRealtimeUnavailable() {
  return socketUnavailable || !isRealtimeWsEnabled();
}

export function disconnectRealtimeSocket() {
  consecutiveErrors = 0;
  socketUnavailable = false;
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}
