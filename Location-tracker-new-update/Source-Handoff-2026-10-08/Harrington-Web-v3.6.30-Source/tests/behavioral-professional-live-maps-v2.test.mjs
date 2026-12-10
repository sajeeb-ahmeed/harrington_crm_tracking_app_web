import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = async (path) => readFile(new URL(path, import.meta.url), "utf8");

test("live map recovers missed points every five seconds without contaminating closed sessions", async () => {
  const workspace = await source("../app/crm/enterprise/LocationWorkspace.tsx");
  const deltaRoute = await source("../app/api/locations/delta/route.ts");

  assert.match(workspace, /setInterval\(\(\) => \{ void recoverDelta\(\); \}, 5_000\)/);
  assert.match(workspace, /value\.attendanceSessionId === activeRouteSession\.id/);
  assert.match(workspace, /selectedWorkSession\?\.status === "OPEN"/);
  assert.match(deltaRoute, /recentLocationRowsForEmployees\(scopedIds, since, 1_001\)/);
  assert.match(deltaRoute, /points: pointsByEmployee\.get\(row\.employeeId\) \?\? \[\]/);
  assert.match(deltaRoute, /"Cache-Control": "private, no-store"/);
});

test("professional maps update overlays in place and bound route layer density", async () => {
  const googleMaps = await source("../lib/google-maps-client.ts");
  const employeeMaps = await source("../app/crm/hooks/useEmployeeMovementMaps.ts");
  const teamMap = await source("../app/crm/hooks/useLocationTeamMap.ts");

  assert.match(googleMaps, /updatePoints\?:/);
  assert.match(googleMaps, /updateRoute\?:/);
  assert.match(employeeMaps, /routeMarkerIndexes\(routePoints\.length\)/);
  assert.match(employeeMaps, /routeTailStartIndex\(coordinates\.length\)/);
  assert.doesNotMatch(employeeMaps, /routeSegmentStyle/);
  assert.match(teamMap, /googleMapRef\.current\?\.updatePoints\?\.\(googlePoints\(\)\)/);
  assert.match(teamMap, /const reframeTeam = useCallback/);
});

test("location delta storage query uses the received-time employee index", async () => {
  const store = await source("../lib/domain/location-store.ts");
  const schema = await source("../db/sql-schema.ts");

  assert.match(store, /export async function recentLocationRowsForEmployees/);
  assert.match(store, /created_at > \?/);
  assert.match(schema, /\["idx_emp_received", "\(employee_id, created_at, record_key\)"\]/);
});
