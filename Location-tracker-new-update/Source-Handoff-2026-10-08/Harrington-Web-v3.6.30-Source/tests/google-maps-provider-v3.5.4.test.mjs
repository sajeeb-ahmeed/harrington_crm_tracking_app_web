import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Google Maps Advanced Markers are configurable with an OSM fallback", async () => {
  const [provider, locationWorkspace, movementMaps, teamMap, dashboard, productionEnv, config] = await Promise.all([
    read("lib/google-maps-client.ts"),
    read("app/crm/enterprise/LocationWorkspace.tsx"),
    read("app/crm/hooks/useEmployeeMovementMaps.ts"),
    read("app/crm/hooks/useLocationTeamMap.ts"),
    read("app/crm/features/overview/DashboardLiveMap.tsx"),
    read(".env.production.example"),
    read("next.config.ts"),
  ]);
  const location = `${locationWorkspace}\n${movementMaps}`;
  assert.match(provider, /NEXT_PUBLIC_GOOGLE_MAPS_API_KEY/);
  assert.match(provider, /NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID/);
  assert.match(provider, /AdvancedMarkerElement/);
  assert.match(provider, /photoUrl/);
  assert.match(provider, /placeLabel/);
  assert.match(location, /googleMapsConfigured/);
  assert.match(location, /tile\.openstreetmap\.org/);
  assert.match(teamMap, /renderGooglePointMap/);
  assert.match(teamMap, /tile\.openstreetmap\.org/);
  assert.match(dashboard, /renderGooglePointMap/);
  assert.match(dashboard, /tile\.openstreetmap\.org/);
  assert.match(productionEnv, /NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=/);
  assert.match(config, /maps\.googleapis\.com/);
});

test("Hostinger startup and runbook are included", async () => {
  const [startup, runbook] = await Promise.all([
    read("app.js"),
    read("../LOCAL-AND-PRODUCTION-RUN-CHECK-GUIDE.md"),
  ]);
  assert.doesNotMatch(startup, /tsx\/esm/);
  assert.match(startup, /dist\/server\.mjs/);
  assert.match(startup, /void import\(/);
  assert.doesNotMatch(startup, /^\s*await\s+import\(/m);
  assert.match(runbook, /npm run db:schema/);
  assert.match(runbook, /crm\.harrington\.com\.co\/api\/health/);
});

test("live refresh preserves operator map viewport and navigation returns to the page top", async () => {
  const [provider, locationWorkspace, movementMaps, teamMap, dashboard, app, enterpriseCss, visualCss] = await Promise.all([
    read("lib/google-maps-client.ts"),
    read("app/crm/enterprise/LocationWorkspace.tsx"),
    read("app/crm/hooks/useEmployeeMovementMaps.ts"),
    read("app/crm/hooks/useLocationTeamMap.ts"),
    read("app/crm/features/overview/DashboardLiveMap.tsx"),
    read("app/crm/HarringtonApp.tsx"),
    read("app/styles/enterprise.css"),
    read("app/styles/visual-system.css"),
  ]);
  const location = `${locationWorkspace}\n${movementMaps}`;
  assert.match(provider, /getViewport/);
  assert.match(provider, /if \(!viewport && points\.length > 1\) fitPoints\(points\)/);
  assert.match(provider, /updatePoints: replaceMarkers/);
  assert.match(teamMap, /mapViewportRef/);
  assert.match(location, /selectedMapViewportRef/);
  assert.match(location, /historyMapViewportRef/);
  assert.match(teamMap, /leafletRuntimeRef/);
  assert.match(teamMap, /if \(!runtime\.didFitInitialBounds && !mapViewportRef\.current && valid\.length > 1\)/);
  assert.match(teamMap, /markerLayer\.clearLayers\(\)/);
  assert.match(dashboard, /mapViewportRef/);
  assert.match(dashboard, /if \(!savedViewport && bounds\.length > 1\)/);
  assert.match(app, /window\.scrollTo\(\{ top: 0, left: 0, behavior: "auto" \}\)/);
  assert.match(app, /mainAreaRef\.current\?\.scrollTo/);
  assert.match(enterpriseCss, /\.live-map \{[^}]*isolation: isolate/);
  assert.match(visualCss, /\.dashboard-map-wrap \{[^}]*isolation: isolate/);
});
