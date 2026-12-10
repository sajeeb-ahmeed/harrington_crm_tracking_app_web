import { AttendanceSession, Task, Visit } from "@/db/models";
import { getActor } from "@/lib/auth";
import { businessBoundary, businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    // Mobile performance is deliberately self-scoped; an employee cannot query another user.
    const scopedEmployeeIds = [actor.id];
    const url = new URL(request.url);
    const rangeDays = url.searchParams.get("range") === "30" ? 30 : 7;
    const now = new Date();
    const timeZone = await configuredBusinessTimeZone();
    const today = businessDateInZone(now, timeZone);
    const shiftDate = (date: string, offset: number) => {
      const [year, month, day] = date.split("-").map(Number);
      return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
    };
    const dayKeys = Array.from({ length: rangeDays }, (_, index) => shiftDate(today, index - (rangeDays - 1)));
    const startDate = dayKeys[0];
    const start = businessBoundary(startDate, false, timeZone);
    const [sessions, visits, tasks] = await Promise.all([
      AttendanceSession.find({ employeeId: { $in: scopedEmployeeIds }, checkInTime: { $gte: start } }).select("date checkInTime checkOutTime status workingDurationMinutes").sort({ checkInTime: 1 }).lean(),
      Visit.find({ userId: { $in: scopedEmployeeIds }, visitDate: { $gte: startDate } }).select("id visitDate status followUpStatus").lean(),
      Task.find({ assignedTo: { $in: scopedEmployeeIds }, completedAt: { $gte: start } }).select("id status completedAt").lean(),
    ]);
    const minutesByDate = new Map<string, number>();
    for (const session of sessions) {
      const checkIn = new Date(session.checkInTime).getTime();
      const checkOut = session.checkOutTime ? new Date(session.checkOutTime).getTime() : session.status === "OPEN" ? now.getTime() : checkIn;
      const minutes = Number.isFinite(checkIn) && Number.isFinite(checkOut)
        ? Math.max(0, Math.round((checkOut - checkIn) / 60_000))
        : Math.max(0, Number(session.workingDurationMinutes) || 0);
      minutesByDate.set(session.date, (minutesByDate.get(session.date) || 0) + minutes);
    }
    const days = dayKeys.map((date) => ({ date, workingMinutes: minutesByDate.get(date) || 0 }));
    const workingMinutes = days.reduce((sum, day) => sum + day.workingMinutes, 0);
    const activeDays = days.filter((day) => day.workingMinutes > 0).length;
    const completedVisits = visits.filter((visit) => visit.status === "COMPLETED").length;
    const completedFollowUps = visits.filter((visit) => visit.followUpStatus === "COMPLETED").length;
    const completedTasks = tasks.filter((task) => task.status === "DONE").length;
    const achievements = [
      workingMinutes >= (rangeDays === 7 ? 40 : 160) * 60 ? { key: "CONSISTENCY", title: "Strong consistency", detail: "Working-time target reached for this period." } : null,
      activeDays >= Math.min(5, rangeDays) ? { key: "ACTIVE_DAYS", title: "Field rhythm", detail: `${activeDays} active working days recorded.` } : null,
      completedVisits >= 5 ? { key: "VISITS", title: "Visit momentum", detail: `${completedVisits} client visits completed.` } : null,
      completedTasks >= 5 ? { key: "TASKS", title: "Execution", detail: `${completedTasks} assigned tasks completed.` } : null,
    ].filter(Boolean);
    return Response.json({
      rangeDays,
      generatedAt: now,
      summary: { workingMinutes, activeDays, completedVisits, completedFollowUps, completedTasks, averageMinutesPerActiveDay: activeDays ? Math.round(workingMinutes / activeDays) : 0 },
      days,
      achievements,
    });
  } catch (error) {
    return jsonError(error, "Could not load your performance summary.");
  }
}
