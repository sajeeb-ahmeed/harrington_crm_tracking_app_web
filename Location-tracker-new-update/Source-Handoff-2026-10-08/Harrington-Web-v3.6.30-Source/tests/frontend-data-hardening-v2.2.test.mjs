import assert from "node:assert/strict";
import test from "node:test";
import { displayName, initials, stableRecordKey } from "../lib/display.ts";
import { readProjectFile, readSourceTree } from "./helpers/source-tree.mjs";

test("display helpers are null-safe and deterministic", () => {
  assert.equal(initials(undefined), "UT");
  assert.equal(initials(null), "UT");
  assert.equal(initials("  Sajeeb Ahmed  "), "SA");
  assert.equal(displayName(undefined, "EMP-100"), "EMP-100");
  assert.equal(displayName("", ""), "Unnamed team member");
  assert.equal(stableRecordKey("user", undefined, "EMP-1", 0), "user:EMP-1:0");
});

test("team user rendering guards malformed legacy records", async () => {
  const [app, usersRoute, migration, audit] = await Promise.all([
    readSourceTree("app/crm"), readProjectFile("app/api/users/route.ts"), readProjectFile("scripts/mysql/import-mongodb-export.ts"), readProjectFile("scripts/static-release-audit.mjs"),
  ]);
  assert.match(app, /displayName\(user\.name/);
  assert.match(app, /normalizeUserRecord\(record, index\)/);
  assert.match(app, /stableRecordKey\("team-user"/);
  assert.match(app, /stableRecordKey\("mobile-team-user"/);
  assert.match(app, /function Avatar\([\s\S]*name\?: unknown/);
  assert.match(app, /import Image from "next\/image"/);
  assert.doesNotMatch(app, /function initials\(value: string\)/);
  assert.match(usersRoute, /documentIdText/);
  assert.match(usersRoute, /displayName\(user\.name/);
  assert.match(migration, /extendedJson/);
  assert.match(migration, /converted\._id/);
  assert.match(audit, /Script target existence/);
});

test("client type is enforced as exactly two options", async () => {
  const [app, clientsRoute] = await Promise.all([readSourceTree("app/crm"), readProjectFile("app/api/clients/route.ts")]);
  assert.match(app, /CLIENT_TYPES = \["Potential", "Non Potential"\]/);
  assert.match(clientsRoute, /ALLOWED_CLIENT_TYPES/);
  assert.match(clientsRoute, /Client type must be either Potential or Non Potential/);
});

test("profile loading guard uses a locally declared runtime component", async () => {
  const app = await readSourceTree("app/crm");
  assert.match(app, /function StatePanel\(/);
  assert.match(app, /<StatePanel title="Loading your profile"/);
  assert.doesNotMatch(app, /profile\?\.updatedAt/);
});
