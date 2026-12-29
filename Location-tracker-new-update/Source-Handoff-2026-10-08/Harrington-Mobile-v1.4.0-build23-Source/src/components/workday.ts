import type { WorkSession } from "../types/contracts";

const QUARTER_MS = 15 * 60_000;
const QUARTERS = 96;

/** Which quarters of today were worked, for the dial. Sessions of an earlier day are left out. */
export function workedQuarters(sessions: Pick<WorkSession, "checkInTime" | "checkOutTime">[], now: number): string {
  const day = new Date(now);
  const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const quarters = new Array<string>(QUARTERS).fill("0");
  for (const session of sessions) {
    const from = Math.max(midnight, new Date(session.checkInTime).getTime());
    const to = Math.min(now, session.checkOutTime ? new Date(session.checkOutTime).getTime() : now);
    if (!(to > from)) continue;
    const last = Math.min(QUARTERS - 1, Math.floor((to - 1 - midnight) / QUARTER_MS));
    for (let index = Math.floor((from - midnight) / QUARTER_MS); index <= last; index += 1) quarters[index] = "1";
  }
  return quarters.join("");
}

export function currentQuarter(now: number): number {
  const day = new Date(now);
  return day.getHours() * 4 + Math.floor(day.getMinutes() / 15);
}

/** "4:53" for the dial. */
export const hoursAndMinutes = (seconds: number) => {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};

/** "2h 41m", "57m". */
export const lengthOf = (minutes: number) => {
  const whole = Math.max(0, Math.floor(minutes));
  return whole < 60 ? `${whole}m` : `${Math.floor(whole / 60)}h ${whole % 60}m`;
};

export const timeOf = (value: string | number) => new Date(value).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const dateOf = (value: number) => new Date(value).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(/^(\w+) /, "$1, ");

/** "11:20 AM to now", "10:05 to 11:02 AM", "11:20 AM to 1:05 PM". */
export function spanOf(from: string, to: string | null): string {
  const start = timeOf(from);
  if (!to) return `${start} to now`;
  const end = timeOf(to);
  return start.slice(-2) === end.slice(-2) ? `${start.slice(0, -3)} to ${end}` : `${start} to ${end}`;
}
