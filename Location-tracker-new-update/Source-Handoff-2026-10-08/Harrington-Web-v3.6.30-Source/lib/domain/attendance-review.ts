export type AttendanceReviewUser = {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  department?: string;
  designation?: string;
  role?: string;
  roleKey?: string;
  createdAt: Date;
};

export type AttendanceReviewSession = {
  employeeId: string;
  date: string;
  checkInTime: Date;
  checkOutTime: Date | null;
  status: "OPEN" | "CLOSED";
  closureType?: "MANUAL" | "AUTO_CLOSED" | "DEVICE_SWITCH" | "LOCATION_OFF";
  locationOffMinutes?: number;
};

export type AttendanceReviewIncident = {
  employeeId: string;
  type: string;
  occurrenceCount?: number;
};

export type AttendanceReviewEmployee = AttendanceReviewUser & {
  eligibleDays: number;
  presentDays: number;
  missedDays: number;
  attendanceRate: number;
  sessionCount: number;
  autoClosedCount: number;
  lastCheckIn: Date | null;
  lastStatus: string;
  managementNote: string;
  auditNote: string;
  sessions: AttendanceReviewSession[];
  daily: Record<string, {
    status: "CHECK_IN" | "NO_CHECK_IN" | "NOT_ACTIVE";
    times: string[];
    checkOutTimes: string[];
    sessionLines: string[];
  }>;
};

export type AttendanceReview = {
  dates: string[];
  employees: AttendanceReviewEmployee[];
  totals: {
    employees: number;
    withCheckIn: number;
    withoutCheckIn: number;
    eligibleDays: number;
    presentDays: number;
    attendanceRate: number;
  };
};

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function enumerateAttendanceDates(from: string, to: string, includeFriday = false): string[] {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) return [];
  const dates: string[] = [];
  for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + 86_400_000)) {
    if (includeFriday || cursor.getUTCDay() !== 5) dates.push(dateOnly(cursor));
  }
  return dates;
}

function timeLabel(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(value);
}

export function isAttendanceExportEmployee(user: AttendanceReviewUser): boolean {
  const role = String(user.roleKey || user.role || "").trim().toUpperCase();
  if (["SUPER_ADMIN", "ADMIN", "HR", "QA"].includes(role)) return false;
  const qaIdentity = [
    /^QA(?:[-_]|$)/i.test(String(user.employeeId || "")),
    /(?:^|\s)QA(?:\s|$)/i.test(String(user.name || "")),
    /^qa[._-]/i.test(String(user.email || "").split("@")[0] || ""),
    /^QA(?:\s|$)/i.test(String(user.designation || "")),
  ];
  return !qaIdentity.some(Boolean);
}

function incidentNote(incidents: AttendanceReviewIncident[]): string {
  const counts = new Map<string, number>();
  for (const incident of incidents) {
    counts.set(incident.type, (counts.get(incident.type) ?? 0) + Math.max(1, Number(incident.occurrenceCount) || 1));
  }
  const labels: Record<string, string> = {
    SYNC_INTERRUPTION: "Sync interruptions",
    PERMISSION_REVOKED: "Permission incidents",
    SERVICE_STOPPED: "Service interruptions",
    BACKGROUND_RESTRICTED: "Background restrictions",
    DEVICE_HEALTH_ATTENTION: "Device health alerts",
  };
  const parts = [...counts.entries()].map(([type, count]) => `${labels[type] || type.replaceAll("_", " ")}: ${count}`);
  return parts.length ? parts.join("; ") : "No tracking incident recorded in this review window.";
}

export function buildAttendanceReview(input: {
  users: AttendanceReviewUser[];
  sessions: AttendanceReviewSession[];
  incidents?: AttendanceReviewIncident[];
  dates: string[];
  timeZone: string;
}): AttendanceReview {
  const sessionsByEmployee = new Map<string, AttendanceReviewSession[]>();
  for (const session of input.sessions) {
    const rows = sessionsByEmployee.get(session.employeeId) ?? [];
    rows.push(session);
    sessionsByEmployee.set(session.employeeId, rows);
  }
  const incidentsByEmployee = new Map<string, AttendanceReviewIncident[]>();
  for (const incident of input.incidents ?? []) {
    const rows = incidentsByEmployee.get(incident.employeeId) ?? [];
    rows.push(incident);
    incidentsByEmployee.set(incident.employeeId, rows);
  }

  const employees = input.users.map((user): AttendanceReviewEmployee => {
    const employeeSessions = (sessionsByEmployee.get(user.id) ?? []).sort((a, b) => a.checkInTime.getTime() - b.checkInTime.getTime());
    const createdDate = dateOnly(user.createdAt);
    const daily: AttendanceReviewEmployee["daily"] = {};
    let eligibleDays = 0;
    let presentDays = 0;
    for (const date of input.dates) {
      if (date < createdDate) {
        daily[date] = { status: "NOT_ACTIVE", times: [], checkOutTimes: [], sessionLines: [] };
        continue;
      }
      eligibleDays += 1;
      const sessions = employeeSessions.filter((session) => session.date === date);
      if (sessions.length) presentDays += 1;
      daily[date] = {
        status: sessions.length ? "CHECK_IN" : "NO_CHECK_IN",
        times: sessions.map((session) => timeLabel(session.checkInTime, input.timeZone)),
        checkOutTimes: sessions.map((session) => session.checkOutTime ? timeLabel(session.checkOutTime, input.timeZone) : "OPEN"),
        sessionLines: sessions.map((session) => `IN ${timeLabel(session.checkInTime, input.timeZone)} · OUT ${session.checkOutTime ? timeLabel(session.checkOutTime, input.timeZone) : "OPEN"}${session.closureType === "AUTO_CLOSED" ? " · AUTO" : session.closureType === "LOCATION_OFF" ? " · LOCATION OFF" : ""}`),
      };
    }
    const sessionCount = employeeSessions.length;
    const missedDays = Math.max(0, eligibleDays - presentDays);
    const autoClosedCount = employeeSessions.filter((session) => session.closureType === "AUTO_CLOSED").length;
    const latest = employeeSessions.at(-1) ?? null;
    const noteParts = presentDays === 0
      ? ["No check-in recorded during the reviewed working days."]
      : [`Check-in recorded on ${presentDays} of ${eligibleDays} eligible working days.`];
    if (sessionCount > presentDays) noteParts.push(`${sessionCount} sessions across ${presentDays} attendance day(s).`);
    if (autoClosedCount) noteParts.push(`Auto-closed session(s): ${autoClosedCount}.`);
    const offMinutes = employeeSessions.reduce((sum, session) => sum + (session.locationOffMinutes ?? 0), 0);
    if (offMinutes) noteParts.push(`Location off while checked in: ${offMinutes} min.`);
    if (latest?.status === "OPEN") noteParts.push("Latest session remains open.");
    return {
      ...user,
      eligibleDays,
      presentDays,
      missedDays,
      attendanceRate: eligibleDays ? presentDays / eligibleDays : 0,
      sessionCount,
      autoClosedCount,
      lastCheckIn: latest?.checkInTime ?? null,
      lastStatus: latest ? latest.closureType === "AUTO_CLOSED" ? "AUTO CLOSED" : latest.closureType === "LOCATION_OFF" ? "LOCATION OFF" : latest.status : "NO CHECK-IN",
      managementNote: noteParts.join(" "),
      auditNote: incidentNote(incidentsByEmployee.get(user.id) ?? []),
      sessions: employeeSessions,
      daily,
    };
  }).sort((a, b) => a.presentDays - b.presentDays || a.sessionCount - b.sessionCount || a.name.localeCompare(b.name));

  const eligibleDays = employees.reduce((sum, employee) => sum + employee.eligibleDays, 0);
  const presentDays = employees.reduce((sum, employee) => sum + employee.presentDays, 0);
  return {
    dates: input.dates,
    employees,
    totals: {
      employees: employees.length,
      withCheckIn: employees.filter((employee) => employee.presentDays > 0).length,
      withoutCheckIn: employees.filter((employee) => employee.presentDays === 0 && employee.eligibleDays > 0).length,
      eligibleDays,
      presentDays,
      attendanceRate: eligibleDays ? presentDays / eligibleDays : 0,
    },
  };
}
