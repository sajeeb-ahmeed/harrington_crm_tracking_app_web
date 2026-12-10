import assert from "node:assert/strict";
import test from "node:test";
import { readProjectFile, readSourceTree } from "./helpers/source-tree.mjs";

test("enterprise CRM preserves legacy operations and adds secure modular capabilities", async () => {
  const [pkg, app, enterpriseUi, css, models, enterpriseModels, permissions, auth, server, attendance, locations, chat, tasks, hr, verification, migrate, seed, env] = await Promise.all([
    readProjectFile("package.json"), readSourceTree("app/crm"), readSourceTree("app/crm/enterprise"), readSourceTree("app/styles", [".css"]),
    readProjectFile("db/models/index.ts"), readProjectFile("db/models/enterprise.ts"), readProjectFile("lib/permissions.ts"), readProjectFile("lib/auth.ts"), readProjectFile("server.ts"),
    readProjectFile("app/api/attendance/route.ts"), readProjectFile("app/api/locations/route.ts"), readProjectFile("app/api/chat/route.ts"), readProjectFile("app/api/tasks/route.ts"), readProjectFile("app/api/hr/route.ts"),
    readProjectFile("app/api/system-verification/route.ts"), readProjectFile("db/sql-schema.ts"), readProjectFile("scripts/seed-enterprise.ts"), readProjectFile("lib/env.ts"),
  ]);
  const packageMetadata = JSON.parse(pkg);
  assert.match(packageMetadata.version, /^3\.\d+\.\d+$/, "Expected a valid Harrington CRM v3 semantic version");
  assert.match(pkg, /socket\.io/);
  assert.match(app, /Client 360° detail/);
  assert.match(app, /One client, one catalog/i);
  for (const moduleName of ["AttendanceWorkspace", "LocationWorkspace", "ChatWorkspace", "TasksWorkspace", "NotificationsWorkspace", "HRWorkspace", "AdministrationWorkspace", "AuditWorkspace"]) assert.match(app, new RegExp(moduleName));
  assert.match(enterpriseUi, /foreground|visible/i);
  assert.match(enterpriseUi, /GPS snapshot/);
  assert.match(enterpriseUi, /DetailDrawer/);
  assert.match(enterpriseUi, /ActiveBrowserTracker/);
  assert.match(enterpriseUi, /presence:snapshot/);
  assert.match(enterpriseUi, /Authorized oversight/);
  assert.match(enterpriseUi, /Manage group/);
  assert.match(enterpriseUi, /message-search-field/);
  assert.match(css, /\.chat-search > svg \{ position: absolute/);
  assert.match(css, /\.message-search-field > svg \{ position: absolute/);
  assert.match(css, /\.message-panel \{ display: flex; flex-direction: column;/);
  assert.match(css, /\.message-stream \{ flex: 1 1 auto; min-height: 0;/);
  assert.match(css, /Harrington Enterprise CRM v2\.0/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /min-height: 44px/);
  for (const role of ["SUPER_ADMIN", "ADMIN", "USER", "SALES_USER", "HR", "SALES_MANAGER", "ACCOUNTS"]) assert.match(models, new RegExp(role));
  for (const model of ["AttendanceSession", "TrackingSession", "LocationLog", "Conversation", "Message", "Task", "Notification", "LeaveRequest", "Announcement"]) assert.match(enterpriseModels, new RegExp(model));
  assert.match(enterpriseModels, /row\.status === "OPEN" \? row\.employeeId : null/);
  assert.match(permissions, /RoleDefinition/);
  assert.match(permissions, /Legacy Sales User/);
  assert.match(auth, /verifyAccessToken/);
  assert.match(auth, /verifyLocalSession/);
  assert.match(server, /SocketIOServer/);
  assert.match(server, /Conversation\.exists/);
  assert.match(server, /presence:snapshot/);
  assert.match(server, /contentSecurityPolicy/);
  for (const route of [attendance, locations, chat, tasks, hr]) assert.match(route, /requirePermission/);
  assert.match(attendance, /CHECK_IN/);
  assert.match(attendance, /CHECK_OUT/);
  assert.match(locations, /Continuous browser location writes have been retired/);
  assert.match(chat, /source: "MESSAGE"/);
  assert.match(chat, /CHAT_CONVERSATION_OVERSIGHT_VIEW/);
  assert.match(chat, /ADD_MEMBER/);
  assert.match(tasks, /TASK_CREATED/);
  assert.match(hr, /LEAVE_REQUEST/);
  assert.match(verification, /Broken location links/);
  assert.match(verification, /Invalid conversation members/);
  assert.match(migrate, /ensureMySqlSchema/);
  assert.match(migrate, /CREATE TABLE IF NOT EXISTS/);
  assert.doesNotMatch(migrate, /DROP DATABASE|DROP TABLE|TRUNCATE TABLE/i);
  assert.match(seed, /No user, credential, client, visit/);
  assert.match(env, /AUTO_SEED === "true"/);
});
