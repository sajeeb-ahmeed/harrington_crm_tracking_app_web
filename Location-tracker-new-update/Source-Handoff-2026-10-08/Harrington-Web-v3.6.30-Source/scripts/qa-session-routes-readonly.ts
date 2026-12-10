import assert from "node:assert/strict";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";

const baseUrl = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");

async function main() {
  await connectDatabase();
  const administrator = await User.findOne({ status: "ACTIVE", roleKey: "SUPER_ADMIN" }).lean()
    ?? await User.findOne({ status: "ACTIVE", role: "SUPER_ADMIN" }).lean();
  assert(administrator, "An active Super Admin is required for the read-only session-route QA.");
  const token = await createAccessToken(administrator);
  const request = async (path: string) => {
    const response = await fetch(`${baseUrl}${path}`, { headers: { authorization: `Bearer ${token}` } });
    const data = await response.json() as Record<string, unknown>;
    return { response, data };
  };

  const current = await request("/api/locations?mode=current");
  assert.equal(current.response.status, 200);
  const employees = (current.data.employees || []) as Array<{ id: string; name: string }>;
  assert(employees.length > 0, "Authorized location scope should contain employees.");

  let selectedEmployee: { id: string; name: string } | null = null;
  let sessions: Array<Record<string, unknown>> = [];
  let sessionsResponse: Record<string, unknown> | null = null;
  for (const employee of employees) {
    const result = await request(`/api/locations?mode=sessions&employeeId=${encodeURIComponent(employee.id)}&page=1&limit=12`);
    assert.equal(result.response.status, 200);
    const candidateSessions = (result.data.sessions || []) as Array<Record<string, unknown>>;
    if (candidateSessions.length) {
      selectedEmployee = employee;
      sessions = candidateSessions;
      sessionsResponse = result.data;
      break;
    }
  }
  assert(selectedEmployee && sessionsResponse, "At least one employee should have a work-session history record.");
  const defaultSessionId = String(sessionsResponse.defaultSessionId || "");
  const defaultSession = sessions.find((session) => session.id === defaultSessionId);
  assert(defaultSession, "The API default must reference a session in the returned page.");
  const activeSession = sessions.find((session) => session.status === "OPEN");
  if (activeSession) assert.equal(defaultSessionId, activeSession.id, "Active check-in must be the default session.");
  else assert.equal(defaultSessionId, sessions[0].id, "Latest completed session must be the default session.");

  const missingSelection = await request(`/api/locations?mode=session-route&employeeId=${encodeURIComponent(selectedEmployee.id)}&granularity=hour`);
  assert.equal(missingSelection.response.status, 200, "A missing client selection should recover to the employee's default session.");
  assert.equal((missingSelection.data.session as { id?: string } | undefined)?.id, defaultSessionId);
  const recoveredRoutePoints = (missingSelection.data.routePoints || []) as Array<{ attendanceSessionId?: string | null }>;
  assert(recoveredRoutePoints.every((point) => point.attendanceSessionId === defaultSessionId), "Automatic recovery must remain isolated to one work session.");

  const route = await request(`/api/locations?mode=session-route&employeeId=${encodeURIComponent(selectedEmployee.id)}&attendanceSessionId=${encodeURIComponent(defaultSessionId)}&granularity=hour&page=1&limit=500`);
  assert.equal(route.response.status, 200);
  assert.equal((route.data.session as { id?: string } | undefined)?.id, defaultSessionId);
  const routePoints = (route.data.routePoints || []) as Array<{ id: string; attendanceSessionId?: string | null }>;
  assert(routePoints.every((point) => point.attendanceSessionId === defaultSessionId), "Every mapped point must belong to the selected work session.");
  let alternateSessionVerified = false;
  const alternateSession = sessions.find((session) => session.id !== defaultSessionId);
  if (alternateSession) {
    const alternateSessionId = String(alternateSession.id);
    const alternateRoute = await request(`/api/locations?mode=session-route&employeeId=${encodeURIComponent(selectedEmployee.id)}&attendanceSessionId=${encodeURIComponent(alternateSessionId)}&granularity=hour&page=1&limit=500`);
    assert.equal(alternateRoute.response.status, 200);
    const alternateRoutePoints = (alternateRoute.data.routePoints || []) as Array<{ attendanceSessionId?: string | null }>;
    assert(alternateRoutePoints.every((point) => point.attendanceSessionId === alternateSessionId), "Switching sessions must replace the route instead of merging it.");
    alternateSessionVerified = true;
  }

  console.log(JSON.stringify({
    ok: true,
    suite: "session-route-readonly",
    employee: selectedEmployee.name,
    returnedSessions: sessions.length,
    defaultSessionId,
    defaultStatus: defaultSession.status,
    validatedRoutePoints: Number(route.data.routePointCount || 0),
    displayedRoutePoints: routePoints.length,
    routeSampled: route.data.routeSampled === true,
    missingSelectionRecovered: true,
    alternateSessionVerified,
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => disconnectDatabase());
