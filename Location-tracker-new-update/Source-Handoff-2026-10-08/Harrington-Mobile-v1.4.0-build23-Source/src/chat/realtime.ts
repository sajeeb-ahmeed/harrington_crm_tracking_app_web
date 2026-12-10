import { io, type Socket } from "socket.io-client";
import { refresh } from "../api/auth";
import { Session } from "../auth/session";
import { ENV } from "../config/env";
import { useAppStore } from "../state/store";

let chatSocket: Socket | null = null;
let accessToken: string | null = null;
let consumers = 0;
let socketAccountId: string | null = null;
let authenticationRecovery: Promise<boolean> | null = null;

async function recoverSocketAuthentication(socket: Socket): Promise<boolean> {
  if (!authenticationRecovery) {
    authenticationRecovery = refresh().finally(() => {
      authenticationRecovery = null;
    });
  }
  const recovered = await authenticationRecovery;
  if (chatSocket !== socket || consumers === 0) return false;
  const token = Session.getAccess();
  if (!recovered || !token) return false;
  accessToken = token;
  socket.auth = { token, platform: "native" };
  return true;
}

function createChatSocket(token: string): Socket {
  const socket = io(ENV.BASE_URL, {
    path: ENV.SOCKET_PATH,
    // Polling establishes a connection even on corporate/mobile networks that
    // block WebSocket upgrades. Socket.IO upgrades to WebSocket when possible.
    transports: ["polling", "websocket"],
    upgrade: true,
    rememberUpgrade: false,
    tryAllTransports: true,
    auth: { token, platform: "native" },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 700,
    reconnectionDelayMax: 5_000,
    randomizationFactor: 0.4,
    timeout: 20_000,
  });
  socket.on("connect_error", (error) => {
    if (!/auth|session|token|expired/i.test(String(error?.message || ""))) return;
    void recoverSocketAuthentication(socket).then((recovered) => {
      if (recovered && chatSocket === socket && consumers > 0 && !socket.connected) socket.connect();
    }).catch(() => undefined);
  });
  return socket;
}

export function acquireChatSocket(): Socket {
  const nextToken = Session.getAccess();
  if (!nextToken) throw new Error("A signed-in session is required for chat.");

  const accountId = useAppStore.getState().account?.id ?? null;
  if (!chatSocket || socketAccountId !== accountId) {
    chatSocket?.disconnect();
    accessToken = nextToken;
    chatSocket = createChatSocket(nextToken);
    socketAccountId = accountId;
  } else if (accessToken !== nextToken) {
    // Keep the object and its subscribers. Replacing it strands CallProvider
    // on a disconnected socket when another screen opens after token rotation.
    accessToken = nextToken;
    chatSocket.auth = { token: nextToken, platform: "native" };
    chatSocket.disconnect();
  }
  consumers += 1;
  if (!chatSocket.connected) chatSocket.connect();
  return chatSocket;
}

export function waitForChatSocketConnection(socket: Socket, timeoutMs = 20_000): Promise<void> {
  if (socket.connected) return Promise.resolve();
  const currentToken = Session.getAccess();
  if (currentToken) socket.auth = { token: currentToken, platform: "native" };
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
    socket.connect();
  });
}

export function releaseChatSocket(): void {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0 && chatSocket) {
    chatSocket.disconnect();
    chatSocket = null;
    accessToken = null;
    socketAccountId = null;
  }
}
