import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const overviewSource = await readFile(
  new URL("../app/crm/features/overview/Overview.tsx", import.meta.url),
  "utf8",
);
const liveMapSource = await readFile(
  new URL("../app/crm/features/overview/DashboardLiveMap.tsx", import.meta.url),
  "utf8",
);
const topbarSource = await readFile(
  new URL("../app/crm/components/shell/AppTopbar.tsx", import.meta.url),
  "utf8",
);
const dashboardApiSource = await readFile(
  new URL("../app/api/dashboard/route.ts", import.meta.url),
  "utf8",
);
const visualSystem = await readFile(
  new URL("../app/styles/visual-system.css", import.meta.url),
  "utf8",
);

test("dashboard keeps live map, full employee roster, and 7-day performance graph", () => {
  assert.match(overviewSource, /<DashboardLiveMap/);
  assert.match(overviewSource, /Visits — last 7 days/);
  assert.match(overviewSource, /dashboard-bar-chart/);
  assert.match(overviewSource, /grouped-bar completed/);
  assert.match(overviewSource, /grouped-bar planned/);
  assert.match(overviewSource, /dashboard-map-panel/);
  assert.match(overviewSource, /Operational review queue/);
  assert.match(overviewSource, /Current operational data/);
  assert.match(overviewSource, /Current representative activity/);
  assert.match(overviewSource, /Current operational updates/);
  assert.match(liveMapSource, /Live employee roster/);
  assert.match(liveMapSource, /Not yet tracked/);
  assert.doesNotMatch(liveMapSource, /\.slice\(0, 3\)/);
  assert.match(dashboardApiSource, /completed: 0, planned: 0/);
  assert.match(dashboardApiSource, /visit\.status === "COMPLETED"/);
  assert.match(dashboardApiSource, /visit\.status === "PLANNED"/);
});

test("combined dashboard has responsive desktop, tablet, and mobile layouts", () => {
  assert.match(visualSystem, /\.dashboard-analytics-grid\s*\{/);
  assert.match(visualSystem, /@media \(max-width: 1180px\)/);
  assert.match(visualSystem, /@media \(max-width: 820px\)/);
  assert.match(visualSystem, /@media \(max-width: 600px\)/);
});

test("navbar and map expose professional live operational identity", () => {
  assert.match(topbarSource, /<Bell/);
  assert.match(topbarSource, /notification-count/);
  assert.match(topbarSource, /unreadNotifications > 99/);
  assert.match(topbarSource, /Notifications, \$\{dashboard\.stats\.unreadNotifications\} unread/);
  assert.match(liveMapSource, /photoKey: string \| null/);
  assert.match(liveMapSource, /leaflet\s*\.marker/);
  assert.match(liveMapSource, /markerInitials/);
  assert.match(liveMapSource, /employee-map-marker/);
  assert.match(liveMapSource, /location:update/);
  assert.match(liveMapSource, /location:zone/);
  assert.match(liveMapSource, /<Avatar name=\{employee\.name\} photoKey=\{employee\.photoKey\} small \/>/);
  assert.match(visualSystem, /\.google-roster-row/);
  assert.match(visualSystem, /\.field-roster-avatar\s*\{/);
  assert.match(visualSystem, /\.top-actions \.notification-button/);
});
