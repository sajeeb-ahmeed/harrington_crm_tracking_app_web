import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import NetInfo from "@react-native-community/netinfo";
import { create } from "zustand";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { withDeadline } from "../api/deadline";
import { uploadNativeFileJson, type NativeUploadFile } from "../api/uploads";
import { useAppStore } from "../state/store";
import { readCache, writeCache } from "../storage/cache";
import { OfflineQueue } from "../sync/offlineQueue";
import { syncAppMutations } from "../sync/service";
import { getMessageLocationSnapshot } from "../tracking/messageSnapshot";
import type { ChatAttachment, ChatMessage } from "./types";

// A message shows in the chat the moment it is sent and travels from here.
// Text that cannot go out moves to the app's offline queue; photos and voice
// stay here, on the phone, until they have been uploaded.

export type OutboxItem = {
  id: string;
  conversationId: string;
  senderId: string;
  recipientCount: number;
  text: string;
  replyToMessageId: string | null;
  forwardedFromMessageId?: string | null;
  occurredAt: string;
  files: NativeUploadFile[];
  attachments: ChatAttachment[];
  state: "SENDING" | "FAILED";
  error: string | null;
  /** The connection failed, so it is tried again without being asked. */
  waiting: boolean;
};

const CACHE_KEY = "chat:outbox";
const LOCATION_WAIT_MS = 8_000;
const RETRY_MS = 15_000;

export const useOutbox = create<{ items: OutboxItem[] }>(() => ({ items: [] }));

const sentListeners = new Set<(message: ChatMessage) => void>();
const problemListeners = new Set<(problem: { conversationId: string; message: string }) => void>();
let opened = false;
let chain: Promise<void> = Promise.resolve();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export function onMessageSent(listener: (message: ChatMessage) => void) {
  sentListeners.add(listener);
  return () => { sentListeners.delete(listener); };
}

export function onSendProblem(listener: (problem: { conversationId: string; message: string }) => void) {
  problemListeners.add(listener);
  return () => { problemListeners.delete(listener); };
}

function save(items: OutboxItem[]) {
  useOutbox.setState({ items });
  try { writeCache(CACHE_KEY, items.filter((item) => item.files.length || item.attachments.length)); } catch { /* It still sends from memory. */ }
}

const find = (id: string) => useOutbox.getState().items.find((item) => item.id === id);
const patch = (id: string, change: Partial<OutboxItem>) => save(useOutbox.getState().items.map((item) => item.id === id ? { ...item, ...change } : item));
const drop = (id: string) => save(useOutbox.getState().items.filter((item) => item.id !== id));

/** 401 too: the app was opened without internet, so its sign-in could not be renewed yet. */
const connectionFailed = (reason: unknown) => !(reason instanceof ApiError) || reason.status >= 500 || [401, 408, 429].includes(reason.status);

function fail(item: OutboxItem, reason: unknown) {
  const waiting = connectionFailed(reason);
  const error = waiting ? "Waiting for internet. It sends by itself when you are back online." : userFacingError(reason, "Message could not be sent. Please try again.");
  patch(item.id, { state: "FAILED", error, waiting });
  // Said once, not again on every automatic try.
  if (error !== item.error) for (const listener of problemListeners) listener({ conversationId: item.conversationId, message: error });
  // The first moments of a new connection often fail, so it is not left to the next network change.
  if (waiting) retryTimer ??= setTimeout(() => { retryTimer = null; retryWaiting(); }, RETRY_MS);
}

/** The phone keeps its own copy of a sent voice message, so it plays at once. */
export const voiceCacheName = (attachmentId: string) => `harrington-voice-${attachmentId}.m4a`;

async function upload(item: OutboxItem): Promise<OutboxItem> {
  let current = item;
  for (const file of item.files) {
    const { attachment } = await uploadNativeFileJson<{ attachment: ChatAttachment }>("/api/chat-attachments", "file", file);
    if (file.type === "audio/mp4") {
      try { await new File(file.uri).copy(new File(Paths.cache, voiceCacheName(attachment.id))); } catch { /* It is downloaded when played. */ }
    }
    current = { ...current, files: current.files.slice(1), attachments: [...current.attachments, attachment] };
    patch(item.id, { files: current.files, attachments: current.attachments });
  }
  return current;
}

async function deliver(id: string) {
  const waiting = find(id);
  if (!waiting || waiting.state !== "SENDING") return;
  if (useAppStore.getState().account?.id !== waiting.senderId) return fail(waiting, new Error("Signed out"));
  let item = waiting;
  try {
    item = await upload(item);
  } catch (reason) {
    return fail(item, reason);
  }
  const location = await withDeadline(getMessageLocationSnapshot(), LOCATION_WAIT_MS, "Location took too long.").catch(() => null);
  const body = {
    action: "SEND_MESSAGE",
    conversationId: item.conversationId,
    text: item.text,
    attachmentIds: item.attachments.map((attachment) => attachment.id),
    replyToMessageId: item.replyToMessageId,
    forwardedFromMessageId: item.forwardedFromMessageId ?? null,
    location,
    locationMode: location ? "WORK_SESSION_AUTO" : null,
    clientMutationId: item.id,
    occurredAt: item.occurredAt,
  };
  try {
    const { message } = await apiJson<{ message: ChatMessage }>("/api/chat", { method: "POST", body: JSON.stringify(body) });
    for (const listener of sentListeners) listener(message);
    drop(id);
  } catch (reason) {
    if (!connectionFailed(reason) || item.attachments.length) return fail(item, reason);
    OfflineQueue.enqueue({ id, kind: "CHAT_MESSAGE", path: "/api/chat", method: "POST", body });
    useAppStore.getState().set({ mutationQueueCount: OfflineQueue.count() });
    drop(id);
    void syncAppMutations();
  }
}

/** One at a time, so messages arrive in the order they were written. */
function start(id: string) {
  chain = chain.then(() => deliver(id)).catch(() => undefined);
}

export function sendChatMessage(input: Pick<OutboxItem, "conversationId" | "senderId" | "recipientCount" | "text" | "replyToMessageId" | "forwardedFromMessageId" | "files">) {
  const item: OutboxItem = { ...input, id: Crypto.randomUUID(), occurredAt: new Date().toISOString(), attachments: [], state: "SENDING", error: null, waiting: false };
  save([...useOutbox.getState().items, item]);
  start(item.id);
}

export function retryChatMessage(id: string) {
  if (find(id)?.state !== "FAILED") return;
  patch(id, { state: "SENDING", error: null, waiting: false });
  start(id);
}

export const discardChatMessage = drop;

function retryWaiting() {
  const accountId = useAppStore.getState().account?.id;
  for (const item of useOutbox.getState().items) {
    if (!item.waiting || item.senderId !== accountId) continue;
    patch(item.id, { state: "SENDING", waiting: false });
    start(item.id);
  }
}

/** Brings back what was still unsent when the app closed, and sends it when the phone is online. */
export function openOutbox() {
  if (!opened) {
    opened = true;
    const kept = (readCache<OutboxItem[]>(CACHE_KEY) ?? []).filter((item) => item.files.every((file) => new File(file.uri).exists));
    const present = new Set(useOutbox.getState().items.map((item) => item.id));
    save([...kept.filter((item) => !present.has(item.id)).map((item) => ({ ...item, state: "FAILED" as const, waiting: item.state === "SENDING" || item.waiting })), ...useOutbox.getState().items]);
    NetInfo.addEventListener((network) => { if (network.isConnected && network.isInternetReachable !== false) retryWaiting(); });
  }
  retryWaiting();
}

/** How a message looks in the chat while it is still on this phone. */
export function outboxMessage(item: OutboxItem): ChatMessage {
  return {
    id: `pending:${item.id}`,
    conversationId: item.conversationId,
    senderId: item.senderId,
    text: item.text,
    createdAt: item.occurredAt,
    replyToMessageId: item.replyToMessageId,
    forwardedFromMessageId: item.forwardedFromMessageId ?? null,
    clientMutationId: item.id,
    attachments: [
      ...item.attachments,
      ...item.files.map((file, index) => ({ id: `local:${item.id}:${index}`, filename: file.name, mimeType: file.type, sizeBytes: 0, localUri: file.uri })),
    ],
    delivery: { state: item.state === "FAILED" && !item.waiting ? "FAILED" : "PENDING", readByCount: 0, recipientCount: item.recipientCount },
  };
}

/** Text the offline queue still holds for this chat. */
export function queuedMessages(conversationId: string, senderId: string, recipientCount: number): ChatMessage[] {
  return OfflineQueue.list(100)
    .filter((mutation) => mutation.kind === "CHAT_MESSAGE" && mutation.body.conversationId === conversationId)
    .map((mutation) => ({
      id: `pending:${mutation.id}`,
      conversationId,
      senderId,
      text: String(mutation.body.text || ""),
      createdAt: String(mutation.body.occurredAt || mutation.createdAt),
      replyToMessageId: mutation.body.replyToMessageId ? String(mutation.body.replyToMessageId) : null,
      forwardedFromMessageId: mutation.body.forwardedFromMessageId ? String(mutation.body.forwardedFromMessageId) : null,
      clientMutationId: mutation.id,
      attachments: [],
      delivery: { state: "PENDING" as const, readByCount: 0, recipientCount },
    }));
}
