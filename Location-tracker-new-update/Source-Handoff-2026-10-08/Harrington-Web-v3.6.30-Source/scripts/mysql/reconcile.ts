import { readFile } from "node:fs/promises";
import path from "node:path";
import type { RowDataPacket } from "mysql2/promise";
import { allModels } from "@/db/models";
import { activeConnection, connectDatabase, disconnectDatabase } from "@/db/mysql";

const manifestPath = path.resolve(process.argv[2] || "migration/prepared/source-counts.json");
const sourceManifest = JSON.parse(await readFile(manifestPath, "utf8")) as { collections?: Record<string, number>; gridFs?: Record<string, { files: number }> };
const collections = sourceManifest.collections ?? {};
const sourceByModel: Record<string, number> = {
  User: collections.users ?? 0,
  Credential: collections.credentials ?? 0,
  Client: collections.clients ?? 0,
  Visit: collections.visits ?? 0,
  ActivityLog: collections.activitylogs ?? 0,
  CatalogRequest: collections.catalogrequests ?? 0,
  CatalogIssuance: collections.catalogissuances ?? 0,
  CatalogAllocation: collections.catalogallocations ?? 0,
  PermissionDefinition: collections.permissiondefinitions ?? 0,
  RoleDefinition: collections.roledefinitions ?? 0,
  Department: collections.departments ?? 0,
  RefreshToken: process.env.MIGRATE_AUTH_SESSIONS === "true" ? (collections.refreshtokens ?? 0) : 0,
  AttendanceSession: collections.attendancesessions ?? 0,
  TrackingSession: collections.trackingsessions ?? 0,
  LocationLog: collections.locationlogs ?? 0,
  Conversation: collections.conversations ?? 0,
  ConversationMember: collections.conversationmembers ?? 0,
  Message: collections.messages ?? 0,
  Attachment: collections.attachments ?? 0,
  Task: collections.tasks ?? 0,
  Notification: collections.notifications ?? 0,
  SystemSetting: collections.systemsettings ?? 0,
  LeaveRequest: collections.leaverequests ?? 0,
  Announcement: collections.announcements ?? 0,
};

await connectDatabase();
const results: Array<{ model: string; mysql: number; expected: number; ok: boolean }> = [];
for (const model of allModels) {
  const mysql = await model.countDocuments();
  const expected = sourceByModel[model.modelName] ?? 0;
  results.push({ model: model.modelName, mysql, expected, ok: mysql === expected });
}
const [fileRows] = await activeConnection().query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM crm_files");
const expectedFiles = Object.values(sourceManifest.gridFs ?? {}).reduce((sum, item) => sum + Number(item.files ?? 0), 0);
const mysqlFiles = Number(fileRows[0]?.count ?? 0);
const fileResult = { model: "Files", mysql: mysqlFiles, expected: expectedFiles, ok: mysqlFiles === expectedFiles };
results.push(fileResult);

const [legacyRows] = await activeConnection().query<RowDataPacket[]>("SELECT collection_name, COUNT(*) AS count FROM crm_legacy_records GROUP BY collection_name ORDER BY collection_name");
const ok = results.every((row) => row.ok);
const output = { ok, generatedAt: new Date().toISOString(), sourceManifest: manifestPath, results, legacyCollections: legacyRows };
console.log(JSON.stringify(output, null, 2));
await disconnectDatabase();
if (!ok) process.exitCode = 1;
