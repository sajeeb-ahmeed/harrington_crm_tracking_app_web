import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";
import { projectPath, readProjectFile, readSourceTree } from "./helpers/source-tree.mjs";

test("ships the complete Harrington CRM shell and protected field-operations workflow", async () => {
  const [page, layout, app, css, visits, clients, reports, details, packageJson] = await Promise.all([
    readProjectFile("app/page.tsx"), readProjectFile("app/layout.tsx"), readSourceTree("app/crm"), readSourceTree("app/styles", [".css"]),
    readProjectFile("app/api/visits/route.ts"), readProjectFile("app/api/clients/route.ts"), readProjectFile("app/api/reports/route.ts"), readProjectFile("app/api/user-details/route.ts"), readProjectFile("package.json"),
  ]);
  assert.match(page, /HarringtonApp/);
  assert.match(layout, /Harrington/);
  assert.match(app, /window\.history\.pushState/);
  assert.match(app, /Daily month report/i);
  assert.match(app, /Did the representative visit with a catalog/);
  assert.match(app, /AdministrationWorkspace/);
  assert.match(css, /--h-navy-950/);
  assert.match(css, /detail-drawer/);
  assert.match(visits, /One Client, One Catalog/);
  assert.match(visits, /CatalogAllocation/);
  assert.doesNotMatch(clients, /CatalogRequest\.create/);
  assert.match(reports, /representatives/);
  assert.match(details, /AttendanceSession/);
  assert.match(details, /loadLocationRows|location-store/);
  assert.match(details, /Task/);
  assert.match(packageJson, /"qa:full"/);
  await access(projectPath("public/og.png"));
});
