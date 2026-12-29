import { io, type Socket } from "socket.io-client";
import { refresh } from "../api/auth";
import { Session } from "../auth/session";
import { ENV } from "../config/env";
import { useAppStore } from "../state/store";
import { watchPresence } from "./presence";
import { watchUnread } from "./unread";

let chatSocket: Socket | null = null;
let consumers = 0;
let socketAccountId: string | null = null;

const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;

/**
 * The access token lives in memory only, so after an ordinary app start there
 * is none until the first refresh. Asking for it at each handshake lets calls
 * and chat connect on every start, not just right after signing in.
 */
async function handshakeToken(): Promise<string> {
  if (!Session.isFresh()) await refresh().catch(() => false);
  return Session.getAccess() ?? "";
}

function createChatSocket(accountId: string): Socket {
  const socket = io(ENV.BASE_URL, {
    path: ENV.SOCKET_PATH,
    // Polling establishes a connection even on corporate/mobile networks that
    // block WebSocket upgrades. Socket.IO upgrades to WebSocket when possible.
    transports: ["polling", "websocket"],
    upgrade: true,
    rememberUpgrade: false,
    tryAllTransports: true,
    auth: (send: (data: object) => void) => {
      void handshakeToken().then((token) => send({ token, platform: "native" }));
    },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 700,
    reconnectionDelayMax: 5_000,
    randomizationFactor: 0.4,
    timeout: 20_000,
  });
  let refusals = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  // Socket.IO retries a broken network by itself, but never a refused sign-in
  // or a connection the server closed. Without this, one refresh that failed
  // on a weak signal left the phone unreachable until the app was reopened.
  const retryRefused = () => {
    if (socket.active || retry) return;
    const delay = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(refusals, 5));
    refusals += 1;
    retry = setTimeout(() => {
      retry = null;
      void (async () => {
        if (chatSocket !== socket || consumers === 0 || socket.connected) return;
        await refresh().catch(() => false);
        if (chatSocket !== socket || consumers === 0 || socket.connected) return;
        if (await Session.getRefresh()) socket.connect();
      })().catch(() => undefined);
    }, delay);
  };
  watchPresence(socket);
  watchUnread(socket, accountId);
  socket.on("connect", () => { refusals = 0; });
  socket.on("connect_error", retryRefused);
  socket.on("disconnect", (reason) => { if (reason === "io server disconnect") retryRefused(); });
  return socket;
}

/** The background call alert passes the stored account: no screen has loaded it there. */
export function acquireChatSocket(accountId = useAppStore.getState().account?.id ?? null): Socket {
  if (!accountId) throw new Error("A signed-in session is required for chat.");
  // Keep one object for every screen: replacing it would strand the others on
  // a disconnected socket. A connected socket also stays as it is when the
  // access token rotates, because dropping it would cut a call in progress.
  if (!chatSocket || socketAccountId !== accountId) {
    chatSocket?.disconnect();
    chatSocket = createChatSocket(accountId);
    socketAccountId = accountId;
  }
  consumers += 1;
  connectOnce(chatSocket);
  return chatSocket;
}

// `active` means Socket.IO is connected or already trying. Asking again while
// the sign-in is on its way would open a second session on the same connection
// and deliver every message and call twice.
function connectOnce(socket: Socket) {
  if (!socket.active) socket.connect();
}

export function waitForChatSocketConnection(socket: Socket, timeoutMs = 20_000): Promise<void> {
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("connect_error", onConnectError);
      if (error) reject(error);
      else resolve();
    };
    const onConnect = () => finish();
    let lastError = "";
    const onConnectError = (error: Error) => {
      lastError = String(error?.message || "");
      // Do not fail on the first transport error. Socket.IO can still fall back
      // to long polling or reconnect with a refreshed access token.
    };
    const timer = setTimeout(() => finish(new Error(
      /auth|session|token|expired/i.test(lastError)
        ? "Your live session expired. Please sign in again."
        : "Live calling could not connect on this network. Check data or Wi-Fi and try again.",
    )), timeoutMs);
    socket.once("connect", onConnect);
    socket.on("connect_error", onConnectError);
    connectOnce(socket);
  });
}

export function releaseChatSocket(): void {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0 && chatSocket) {
    chatSocket.disconnect();
    chatSocket = null;
    socketAccountId = null;
  }
}
