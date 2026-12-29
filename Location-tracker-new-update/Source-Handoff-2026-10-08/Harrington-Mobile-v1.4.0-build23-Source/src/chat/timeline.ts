import type { ChatMessage } from "./types";

export type TimelineRow = {
  message: ChatMessage;
  /** Set on the first message of a day and after a longer silence. */
  stamp: string | null;
  /** First and last bubble of a run from one person. */
  first: boolean;
  last: boolean;
};

const GROUP_GAP_MS = 5 * 60_000;
const SILENCE_MS = 30 * 60_000;
const timeFormat = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const time = (message: ChatMessage) => new Date(message.createdAt).getTime();
const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();

/** Joins lists into one, oldest first. A later copy of a message wins, and a sent message replaces its waiting copy. */
export function mergeMessages(...lists: ChatMessage[][]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const list of lists) for (const message of list) byId.set(message.id, message);
  const sent = new Set([...byId.values()].filter((message) => !message.id.startsWith("pending:")).map((message) => message.clientMutationId));
  return [...byId.values()]
    .filter((message) => !message.id.startsWith("pending:") || !sent.has(message.clientMutationId))
    .sort((left, right) => time(left) - time(right));
}

/**
 * Puts the newest page over what the phone already has. A message missing from
 * that page was deleted; if the page does not reach the saved messages, those
 * are dropped so no hole is left in the middle.
 */
export function applyNewestPage(current: ChatMessage[], page: ChatMessage[], complete: boolean): ChatMessage[] {
  const [first] = page;
  const last = page[page.length - 1];
  if (!first || !last || complete) return page;
  const known = new Set(current.map((message) => message.id));
  if (!page.some((message) => known.has(message.id))) return page;
  const oldest = time(first);
  const newest = time(last);
  return mergeMessages(current.filter((message) => time(message) < oldest || time(message) > newest), page);
}

export function dayLabel(value: Date, now: Date): string {
  const days = Math.round((midnight(now) - midnight(value)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return WEEKDAYS[value.getDay()] ?? "";
  const date = `${value.getDate()} ${MONTHS[value.getMonth()]}`;
  return value.getFullYear() === now.getFullYear() ? date : `${date} ${value.getFullYear()}`;
}

export const clockTime = (value: string) => timeFormat.format(new Date(value));

/** "2:55 PM" within a day, "Yesterday 2:55 PM" where a day begins. */
function stampBetween(older: ChatMessage | undefined, message: ChatMessage, now: Date): string | null {
  const date = new Date(message.createdAt);
  if (!older || midnight(new Date(older.createdAt)) !== midnight(date)) return `${dayLabel(date, now)} ${timeFormat.format(date)}`;
  return time(message) - time(older) >= SILENCE_MS ? timeFormat.format(date) : null;
}

/** "now", "5m", "2h", "Yesterday", "Sunday", "3 Dec": when, for the list of chats. */
export function ago(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "";
  const minutes = Math.floor((now - new Date(value).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const date = new Date(value);
  const day = dayLabel(date, new Date(now));
  if (day === "Today") return `${Math.floor(minutes / 60)}h`;
  return /\d/.test(day) ? `${date.getDate()} ${(MONTHS[date.getMonth()] ?? "").slice(0, 3)}` : day;
}

/** Newest first, the order of a list that starts at the bottom of the screen. */
export function buildTimeline(messages: ChatMessage[], now = new Date()): TimelineRow[] {
  const joins = (older: ChatMessage | undefined, newer: ChatMessage | undefined) => Boolean(older && newer
    && older.senderId === newer.senderId
    && older.kind !== "CALL" && newer.kind !== "CALL"
    && time(newer) - time(older) < GROUP_GAP_MS
    && midnight(new Date(older.createdAt)) === midnight(new Date(newer.createdAt)));
  return messages.map((message, index) => {
    const older = messages[index - 1];
    return {
      message,
      stamp: stampBetween(older, message, now),
      first: !joins(older, message),
      last: !joins(message, messages[index + 1]),
    };
  }).reverse();
}
