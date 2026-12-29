import { useEffect, useMemo, useState } from "react";
import { serverClockOffsetMs } from "../api/clock";
import { useAppStore } from "../state/store";
import type { WorkSession } from "../types/contracts";
import { currentQuarter, workedQuarters } from "./workday";

const CLOCK_MS = 10_000;

/** Today's work as the screens show it: the time worked, the sessions and the dial. */
export function useWorkday() {
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  const checkedInAt = useAppStore((state) => state.checkedInAt);
  const summarySeconds = useAppStore((state) => state.todayWorkingSeconds);
  const summaryAt = useAppStore((state) => state.workingSummaryGeneratedAt);
  const saved = useAppStore((state) => state.todaySessions);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [checkedIn, summaryAt]);

  const serverTime = now + serverClockOffsetMs();
  const workedSeconds = summarySeconds + (checkedIn ? Math.max(0, Math.floor((serverTime - (summaryAt ? new Date(summaryAt).getTime() : now)) / 1_000)) : 0);
  // Right after check-in the server's list does not have the new session yet.
  const sessions = useMemo<WorkSession[]>(() => {
    if (!checkedIn || !checkedInAt || saved.some((session) => session.status === "OPEN")) return saved;
    return [{ id: "open", status: "OPEN", closureType: "MANUAL", checkInTime: checkedInAt, checkOutTime: null, workingSeconds: 0 }, ...saved];
  }, [checkedIn, checkedInAt, saved]);
  return { now, serverTime, workedSeconds, sessions, worked: workedQuarters(sessions, now), quarter: currentQuarter(now) };
}
