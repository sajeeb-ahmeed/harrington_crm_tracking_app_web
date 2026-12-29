import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { Socket } from "socket.io-client";
import { apiJson, userFacingError } from "../api/client";
import { useAppStore } from "../state/store";
import { readCache, writeCache } from "../storage/cache";
import { onMessageSent, openOutbox, outboxMessage, queuedMessages, useOutbox } from "./outbox";
import { useOnlineUsers } from "./presence";
import { acquireChatSocket, releaseChatSocket } from "./realtime";
import { applyNewestPage, mergeMessages } from "./timeline";
import type { ChatConversation, ChatMessage, ChatPagination, ChatPerson } from "./types";

type MessageResponse = {
  conversation: ChatConversation;
  members: ChatPerson[];
  messages: ChatMessage[];
  pagination: ChatPagination;
  features?: string[];
};
type SavedRoom = Pick<MessageResponse, "conversation" | "members" | "messages"> & { canReact?: boolean };

const PAGE_SIZE = 40;
const SAVED_MESSAGES = 60;
// A short drop reconnects by itself; only a longer one is worth showing.
const OFFLINE_NOTICE_MS = 2_500;

const fetchPage = (conversationId: string, page: number, search = "") => apiJson<MessageResponse>(
  `/api/chat?mode=messages&conversationId=${encodeURIComponent(conversationId)}&page=${page}&limit=${PAGE_SIZE}${search ? `&search=${encodeURIComponent(search)}` : ""}`,
);

/** Everything one open conversation needs: messages, people, typing, presence and sending state. */
export function useChatRoom(initial: ChatConversation, onProblem: (message: string) => void) {
  const accountId = useAppStore((state) => state.account?.id) ?? "";
  const lastMutationSyncAt = useAppStore((state) => state.lastMutationSyncAt);
  const queueCount = useAppStore((state) => state.mutationQueueCount);
  const outbox = useOutbox((state) => state.items);
  const onlineUserIds = useOnlineUsers((state) => state.ids);
  const conversationId = initial.id;
  const cacheKey = `chat:room:${accountId}:${conversationId}`;
  const [saved] = useState(() => readCache<SavedRoom>(cacheKey));
  const [conversation, setConversation] = useState<ChatConversation>(() => ({ ...initial, ...saved?.conversation, members: initial.members?.length ? initial.members : saved?.members ?? [] }));
  const [members, setMembers] = useState<ChatPerson[]>(() => initial.members?.length ? initial.members : saved?.members ?? []);
  const [messages, setMessages] = useState<ChatMessage[]>(() => saved?.messages ?? []);
  const [loaded, setLoaded] = useState(Boolean(saved));
  const [hasMore, setHasMore] = useState(false);
  const [typingUserIds, setTypingUserIds] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  // Older servers cannot store reactions; then the chat does not offer them.
  const [canReact, setCanReact] = useState(Boolean(saved?.canReact));
  const page = useRef(1);
  const loadingOlder = useRef(false);
  const socketRef = useRef<Socket | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSentAt = useRef(0);
  const problem = useRef(onProblem);
  problem.current = onProblem;
  const recipientCount = Math.max(1, members.length - 1);

  const markRead = useCallback(() => {
    if (AppState.currentState !== "active") return;
    void apiJson<{ ok: true }>("/api/chat", { method: "PATCH", body: JSON.stringify({ action: "MARK_READ", conversationId }) }).catch(() => undefined);
  }, [conversationId]);

  const refresh = useCallback(async () => {
    if (AppState.currentState !== "active") return;
    try {
      const result = await fetchPage(conversationId, 1);
      setConversation((current) => ({ ...current, ...result.conversation, members: result.members || current.members }));
      setMembers(result.members || []);
      setMessages((current) => applyNewestPage(current, result.messages || [], result.pagination.totalPages <= 1));
      setHasMore(page.current < result.pagination.totalPages);
      setCanReact(Boolean(result.features?.includes("reactions")));
      markRead();
    } catch (reason) {
      problem.current(userFacingError(reason, "Messages could not be loaded. They appear when the connection returns."));
    } finally {
      setLoaded(true);
    }
  }, [conversationId, markRead]);

  const loadOlder = useCallback(async () => {
    if (loadingOlder.current || !hasMore) return;
    loadingOlder.current = true;
    try {
      const result = await fetchPage(conversationId, page.current + 1);
      page.current += 1;
      setMessages((current) => mergeMessages(result.messages || [], current));
      setHasMore(page.current < result.pagination.totalPages);
    } catch { /* Scrolling again asks again. */ } finally {
      loadingOlder.current = false;
    }
  }, [conversationId, hasMore]);

  const search = useCallback(async (query: string) => (await fetchPage(conversationId, 1, query)).messages || [], [conversationId]);

  useEffect(() => { void refresh(); }, [refresh, lastMutationSyncAt]);
  useEffect(() => {
    openOutbox();
    const forget = onMessageSent((message) => { if (message.conversationId === conversationId) setMessages((current) => mergeMessages(current, [message])); });
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void refresh(); });
    return () => { forget(); subscription.remove(); };
  }, [conversationId, refresh]);

  // Saved shortly after the last change, so opening the chat again needs no internet.
  useEffect(() => {
    if (!accountId || !messages.length) return;
    const timer = setTimeout(() => writeCache(cacheKey, { conversation, members, messages: messages.slice(-SAVED_MESSAGES), canReact }), 400);
    return () => clearTimeout(timer);
  }, [accountId, cacheKey, canReact, conversation, members, messages]);

  useEffect(() => {
    let socket: Socket;
    try {
      socket = acquireChatSocket();
    } catch (reason) {
      problem.current(userFacingError(reason, "Live chat is unavailable."));
      return;
    }
    socketRef.current = socket;
    let offlineTimer: ReturnType<typeof setTimeout> | null = null;
    const waitOffline = () => { offlineTimer ??= setTimeout(() => setOffline(true), OFFLINE_NOTICE_MS); };
    const onConnect = () => {
      if (offlineTimer) clearTimeout(offlineTimer);
      offlineTimer = null;
      setOffline(false);
      socket.emit("conversation:join", conversationId);
      openOutbox();
      void refresh();
    };
    const onMessage = (message: ChatMessage) => {
      if (message.conversationId !== conversationId) return;
      setMessages((current) => mergeMessages(current, [message]));
      setTypingUserIds((current) => current.filter((id) => id !== message.senderId));
      if (message.senderId !== accountId) markRead();
    };
    const onTypingStart = (payload: { conversationId?: string; userId?: string }) => {
      const userId = payload.userId;
      if (payload.conversationId !== conversationId || !userId || userId === accountId) return;
      setTypingUserIds((current) => current.includes(userId) ? current : [...current, userId]);
    };
    const onTypingStop = (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId === conversationId) setTypingUserIds((current) => current.filter((id) => id !== payload.userId));
    };
    const onReaction = (payload: { conversationId?: string; messageId?: string; reactions?: Record<string, string> }) => {
      if (payload.conversationId !== conversationId) return;
      setMessages((current) => current.map((message) => message.id === payload.messageId ? { ...message, reactions: payload.reactions ?? {} } : message));
    };
    const onRead = (payload: { conversationId?: string; userId?: string; readAt?: string }) => {
      if (payload.conversationId !== conversationId || payload.userId === accountId || !payload.readAt) return;
      const readAt = new Date(payload.readAt).getTime();
      setMessages((current) => current.map((message) => message.senderId === accountId && message.delivery?.state !== "READ" && new Date(message.createdAt).getTime() <= readAt
        ? { ...message, delivery: { state: "READ", deliveredAt: message.delivery?.deliveredAt || message.createdAt, readByCount: Math.max(1, message.delivery?.readByCount || 0), recipientCount: message.delivery?.recipientCount || 1 } }
        : message));
    };
    socket.on("connect", onConnect);
    socket.on("disconnect", waitOffline);
    socket.on("message:new", onMessage);
    socket.on("typing:start", onTypingStart);
    socket.on("typing:stop", onTypingStop);
    socket.on("conversation:read", onRead);
    socket.on("message:reaction", onReaction);
    if (socket.connected) socket.emit("conversation:join", conversationId); else waitOffline();
    return () => {
      if (offlineTimer) clearTimeout(offlineTimer);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      socket.emit("typing:stop", { conversationId });
      socket.emit("conversation:leave", conversationId);
      socket.off("connect", onConnect);
      socket.off("disconnect", waitOffline);
      socket.off("message:new", onMessage);
      socket.off("typing:start", onTypingStart);
      socket.off("typing:stop", onTypingStop);
      socket.off("conversation:read", onRead);
      socket.off("message:reaction", onReaction);
      socketRef.current = null;
      releaseChatSocket();
    };
  }, [accountId, conversationId, markRead, refresh]);

  /** Shows at once; the same emoji again takes it back. */
  const react = useCallback(async (message: ChatMessage, emoji: string) => {
    const before = message.reactions ?? {};
    const next = before[accountId] === emoji ? "" : emoji;
    const put = (reactions: Record<string, string>) => setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions } : item));
    const { [accountId]: _mine, ...others } = before;
    put(next ? { ...others, [accountId]: next } : others);
    try {
      const saved = await apiJson<{ reactions: Record<string, string> }>("/api/chat", { method: "PATCH", body: JSON.stringify({ action: "REACT", conversationId, messageId: message.id, emoji: next }) });
      put(saved.reactions);
    } catch (reason) {
      put(before);
      problem.current(userFacingError(reason, "Your reaction could not be sent. Please try again."));
    }
  }, [accountId, conversationId]);

  const stopTyping = useCallback(() => {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = null;
    typingSentAt.current = 0;
    socketRef.current?.emit("typing:stop", { conversationId });
  }, [conversationId]);

  const noteTyping = useCallback(() => {
    if (Date.now() - typingSentAt.current > 1_000) {
      typingSentAt.current = Date.now();
      socketRef.current?.emit("typing:start", { conversationId });
    }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, 1_500);
  }, [conversationId, stopTyping]);

  const all = useMemo(() => {
    const unsent = outbox.filter((item) => item.conversationId === conversationId && item.senderId === accountId).map(outboxMessage);
    const queued = queueCount ? queuedMessages(conversationId, accountId, recipientCount) : [];
    return unsent.length || queued.length ? mergeMessages(messages, queued, unsent) : messages;
  }, [accountId, conversationId, messages, outbox, queueCount, recipientCount]);

  return { accountId, conversation, members, messages: all, loaded, loadOlder, search, typingUserIds, onlineUserIds, offline, canReact, react, noteTyping, stopTyping, recipientCount };
}
