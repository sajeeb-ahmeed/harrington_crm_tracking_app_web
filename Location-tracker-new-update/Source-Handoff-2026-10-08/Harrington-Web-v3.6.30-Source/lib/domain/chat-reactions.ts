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
