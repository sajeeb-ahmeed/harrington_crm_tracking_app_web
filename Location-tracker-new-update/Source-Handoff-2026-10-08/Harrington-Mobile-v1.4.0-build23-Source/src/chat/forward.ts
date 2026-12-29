import { File, Paths } from "expo-file-system";
import { apiJson } from "../api/client";
import type { NativeUploadFile } from "../api/uploads";
import { loadProtectedFile } from "../components/AuthenticatedImage";
import { sendChatMessage, voiceCacheName } from "./outbox";
import type { ChatAttachment, ChatConversation, ChatMessage, ChatPerson } from "./types";

export type ForwardTarget = { key: string; name: string; note: string; group: boolean; photoKey?: string | null; conversation: ChatConversation | null; person: ChatPerson | null };

const nameOf = (conversation: ChatConversation, accountId: string) => conversation.name || conversation.members?.filter((member) => member.id !== accountId).map((member) => member.name).join(", ") || "Direct chat";

/** Every chat first, newest on top, then the colleagues there is no chat with yet. */
export function forwardTargets(conversations: ChatConversation[], directory: ChatPerson[], accountId: string, word: string): ForwardTarget[] {
  const direct = new Set<string>();
  const chats = conversations.map((conversation): ForwardTarget => {
    const group = conversation.type === "GROUP";
    const peer = group ? null : conversation.members?.find((member) => member.id !== accountId) ?? null;
    if (peer) direct.add(peer.id);
    return { key: conversation.id, name: nameOf(conversation, accountId), note: group ? `${conversation.members?.length || 0} members` : peer?.designation || "", group, photoKey: peer?.photoKey, conversation, person: peer };
  });
  const people = directory.filter((person) => !direct.has(person.id)).map((person): ForwardTarget => ({ key: person.id, name: person.name, note: person.designation || "", group: false, photoKey: person.photoKey, conversation: null, person }));
  const clean = word.trim().toLowerCase();
  return [...chats, ...people].filter((target) => !clean || target.name.toLowerCase().includes(clean));
}

/** The server gives every message its own files, so a forwarded one is sent again from this phone. */
async function ownCopy(attachment: ChatAttachment): Promise<NativeUploadFile> {
  const path = `/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`;
  const audio = attachment.mimeType.startsWith("audio/");
  const loaded = new File(await loadProtectedFile(path, audio ? voiceCacheName(attachment.id) : `harrington-forward-${attachment.id}`));
  // The upload takes the name from the file, and a voice message carries its shape there.
  const name = audio ? attachment.filename : `forward-${attachment.id}.${{ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "application/pdf": "pdf" }[attachment.mimeType] ?? "bin"}`;
  const copy = new File(Paths.cache, name);
  if (!copy.exists) await loaded.copy(copy);
  return { uri: copy.uri, name, type: attachment.mimeType };
}

export async function forwardMessage(message: ChatMessage, target: ForwardTarget, accountId: string): Promise<void> {
  const files = await Promise.all((message.attachments ?? []).map(ownCopy));
  const conversation = target.conversation ?? (await apiJson<{ conversation: ChatConversation }>("/api/chat", { method: "POST", body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: target.person?.id }) })).conversation;
  sendChatMessage({ conversationId: conversation.id, senderId: accountId, recipientCount: Math.max(1, (target.conversation?.members?.length ?? 2) - 1), text: message.text, replyToMessageId: null, forwardedFromMessageId: message.id, files });
}
