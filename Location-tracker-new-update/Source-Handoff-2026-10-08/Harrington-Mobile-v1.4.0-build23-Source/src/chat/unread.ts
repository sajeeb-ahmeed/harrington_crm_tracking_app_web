import { AppState } from "react-native";
import type { Socket } from "socket.io-client";
import { create } from "zustand";
import { apiJson } from "../api/client";
import type { ChatConversation, ChatMessage } from "./types";

const ASK_AGAIN_MS = 2 * 60_000;

/** Unread messages per chat, for the number on the Chat tab. */
const useCounts = create<{ counts: Record<string, number> }>(() => ({ counts: {} }));
let openChat: string | null = null;
let askedAt = 0;

export const useUnreadTotal = () => useCounts((state) => Object.values(state.counts).reduce((sum, count) => sum + count, 0));

export function setUnread(conversations: Pick<ChatConversation, "id" | "unread">[]) {
  useCounts.setState({ counts: Object.fromEntries(conversations.filter((item) => item.unread > 0 && item.id !== openChat).map((item) => [item.id, item.unread])) });
}

/** The chat on screen has nothing unread; null when it closes. */
export function setOpenChat(id: string | null) {
  openChat = id;
  if (id) useCounts.setState(({ counts: { [id]: _read, ...counts } }) => ({ counts }));
}

/** Follows the app's one connection, so the number is right on every page. */
export function watchUnread(socket: Socket, accountId: string | null) {
  useCounts.setState({ counts: {} });
  askedAt = 0;
  socket.on("connect", () => {
    if (AppState.currentState !== "active" || Date.now() - askedAt < ASK_AGAIN_MS) return;
    askedAt = Date.now();
    void apiJson<{ conversations: ChatConversation[] }>("/api/chat?page=1&limit=100").then((result) => setUnread(result.conversations || [])).catch(() => { askedAt = 0; });
  });
  socket.on("message:new", (message: Pick<ChatMessage, "conversationId" | "senderId">) => {
    const id = message.conversationId;
    if (!id || message.senderId === accountId || id === openChat) return;
    useCounts.setState(({ counts }) => ({ counts: { ...counts, [id]: (counts[id] ?? 0) + 1 } }));
  });
}
