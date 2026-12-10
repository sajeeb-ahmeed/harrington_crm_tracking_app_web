import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { incidentResponseState, incidentResponseWindow } from "../lib/domain/tracking-incidents.ts";

test("incident response windows prioritize critical evidence", () => {
  assert.equal(incidentResponseWindow("CRITICAL"), 5);
  assert.equal(incidentResponseWindow("HIGH"), 10);
  assert.equal(incidentResponseWindow("MEDIUM"), 20);
  const response = incidentResponseState({ severity: "CRITICAL", status: "OPEN", startedAt: new Date("2026-09-28T00:00:00.000Z"), acknowledgedAt: null }, new Date("2026-09-28T00:06:00.000Z"));
  assert.equal(response.overdue, true);
});

test("acknowledged and recovered incidents are not response-overdue", () => {
  const acknowledged = incidentResponseState({ severity: "CRITICAL", status: "ACKNOWLEDGED", startedAt: new Date("2026-09-28T00:00:00.000Z"), acknowledgedAt: new Date("2026-09-28T00:03:00.000Z") }, new Date("2026-09-28T01:00:00.000Z"));
  const recovered = incidentResponseState({ severity: "HIGH", status: "RECOVERED", startedAt: new Date("2026-09-28T00:00:00.000Z"), acknowledgedAt: null }, new Date("2026-09-28T01:00:00.000Z"));
  assert.equal(acknowledged.overdue, false);
  assert.equal(recovered.overdue, false);
});

test("incident API and workspace expose owner and response evidence", async () => {
  const [route, workspace] = await Promise.all([
    readFile(new URL("../app/api/tracking/incidents/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/crm/enterprise/LocationWorkspace.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(route, /responseDueAt/);
  assert.match(route, /ownerById/);
  assert.match(route, /overdue:/);
  assert.match(workspace, /Response overdue/);
});
