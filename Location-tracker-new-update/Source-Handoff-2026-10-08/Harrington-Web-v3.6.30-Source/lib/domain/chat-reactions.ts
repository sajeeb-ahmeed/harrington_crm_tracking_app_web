/** The emojis a chat message can be answered with; the mobile app shows the same row. */
export const CHAT_REACTIONS = ["❤️", "😂", "😮", "😢", "👍", "🙏"] as const;

/** An empty value takes the reaction back; null means the value is not allowed. */
export function parseReaction(value: unknown): string | null {
  const emoji = String(value ?? "").trim();
  return emoji === "" || (CHAT_REACTIONS as readonly string[]).includes(emoji) ? emoji : null;
}

/** The change that leaves every other person's reaction alone. */
export function reactionUpdate(userId: string, emoji: string) {
  const path = `reactions.${userId}`;
  return emoji ? { $set: { [path]: emoji } } : { $unset: { [path]: 1 } };
}

type ReactedMessage = { senderId: string; text?: string | null; kind?: string | null; location?: unknown; reactions?: Record<string, string> | null };

function describe(message: ReactedMessage, mimeType: string): string {
  const text = String(message.text || "").replace(/\s+/g, " ").trim();
  if (text) {
    const letters = [...text];
    return `“${letters.length > 80 ? `${letters.slice(0, 80).join("").trimEnd()}…` : text}”`;
  }
  if (mimeType.startsWith("image/")) return "your photo";
  if (mimeType.startsWith("audio/")) return "your voice message";
  if (mimeType.startsWith("video/")) return "your video";
  if (mimeType) return "your file";
  if (message.kind === "CALL") return "your call";
  return message.location ? "your location" : "your message";
}

/**
 * What the author of a message is told about a reaction to it. Nothing when
 * they reacted themselves, when it was taken back or was there already, and
 * when they have left the conversation. `message` is as it was before.
 */
export function reactionNotice({ actor, emoji, message, mimeType = "", conversation }: {
  actor: { id: string; name: string };
  emoji: string;
  message: ReactedMessage;
  mimeType?: string;
  conversation: { type: string; name?: string | null; memberIds: string[] };
}): { userId: string; title: string; message: string } | null {
  const author = message.senderId;
  if (!emoji || !author || author === actor.id || !conversation.memberIds.includes(author)) return null;
  if (message.reactions?.[actor.id] === emoji) return null;
  const what = `eacted ${emoji} to ${describe(message, mimeType)}`;
  return conversation.type === "GROUP"
    ? { userId: author, title: conversation.name || "Group chat", message: `${actor.name} r${what}` }
    : { userId: author, title: actor.name, message: `R${what}` };
}
