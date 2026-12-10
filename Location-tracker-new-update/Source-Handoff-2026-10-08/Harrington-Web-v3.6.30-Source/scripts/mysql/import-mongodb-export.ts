/* eslint-disable @typescript-eslint/no-explicit-any */
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { allModels } from "@/db/models";
import { activeConnection, connectDatabase, disconnectDatabase } from "@/db/mysql";

const source = path.resolve(process.argv[2] || process.env.MYSQL_EXPORT_DIR || "migration/prepared/json");
const preparedRoot = path.dirname(source);
const dryRun = process.argv.includes("--dry-run");
const migrateSessions = process.env.MIGRATE_AUTH_SESSIONS === "true";
const uploadRoot = path.resolve(process.env.UPLOAD_ROOT?.trim() || path.join(process.cwd(), "storage", "uploads"));

const aliases: Record<string, string> = {
  users: "User", credentials: "Credential", clients: "Client", visits: "Visit", activitylogs: "ActivityLog",
  catalogrequests: "CatalogRequest", catalogissuances: "CatalogIssuance", catalogallocations: "CatalogAllocation",
  permissiondefinitions: "PermissionDefinition", roledefinitions: "RoleDefinition", departments: "Department",
  refreshtokens: "RefreshToken", attendancesessions: "AttendanceSession", trackingsessions: "TrackingSession",
  locationlogs: "LocationLog", conversations: "Conversation", conversationmembers: "ConversationMember",
  messages: "Message", attachments: "Attachment", tasks: "Task", notifications: "Notification",
  systemsettings: "SystemSetting", leaverequests: "LeaveRequest", announcements: "Announcement",
};
const models = new Map(allModels.map((model) => [model.modelName, model]));

function normalizedStem(filename: string): string {
  return filename.replace(/\.(json|ndjson)$/i, "").toLowerCase().replace(/[._-]/g, "");
}
function extendedJson(value: any): any {
  if (Array.isArray(value)) return value.map(extendedJson);
  if (!value || typeof value !== "object") return value;
  if ("$date" in value) return new Date(typeof value.$date === "object" ? Number(value.$date.$numberLong) : value.$date);
  if ("$oid" in value) return String(value.$oid);
  if ("$numberLong" in value) return Number.isSafeInteger(Number(value.$numberLong)) ? Number(value.$numberLong) : String(value.$numberLong);
  if ("$numberInt" in value) return Number(value.$numberInt);
  if ("$numberDouble" in value) return Number(value.$numberDouble);
  if ("$binary" in value) return value;
  const converted = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, extendedJson(item)]));
  if (converted._id !== undefined && converted.id === undefined) converted.id = String(converted._id);
  delete converted._id;
  delete converted.__v;
  return converted;
}
async function load(file: string): Promise<any[]> {
  const text = await readFile(file, "utf8");
  try { const parsed = JSON.parse(text); return Array.isArray(parsed) ? parsed : [parsed]; }
  catch { return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)); }
}
function filterFor(modelName: string, row: any): Record<string, unknown> {
  if (modelName === "CatalogAllocation") return { clientId: row.clientId };
  if (modelName === "Credential") return { userId: row.userId };
  if (["SystemSetting", "RoleDefinition", "PermissionDefinition"].includes(modelName)) return { key: row.key };
  return { id: row.id };
}

await connectDatabase();
const files = (await readdir(source)).filter((name) => /\.(json|ndjson)$/i.test(name)).sort();
type ImportReportEntry = { source: number; imported: number; skipped: number; errors: string[] };
const report: Record<string, ImportReportEntry> = {};
for (const filename of files) {
  const stem = normalizedStem(filename);
  if (stem.includes("profilephotos") || stem.includes("chatattachmentschunks") || stem.includes("chatattachmentsfiles")) continue;
  const rows = (await load(path.join(source, filename))).map(extendedJson);
  if (!rows.length) continue;
  const modelName = aliases[stem];
  if (modelName === "RefreshToken" && !migrateSessions) {
    report[filename] = { source: rows.length, imported: 0, skipped: rows.length, errors: ["Skipped intentionally: users must sign in again after migration."] };
    continue;
  }
  const model = modelName ? models.get(modelName) : undefined;
  const entry: ImportReportEntry = report[modelName || `legacy:${stem}`] = { source: rows.length, imported: 0, skipped: 0, errors: [] };
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    try {
      if (model) {
        if (!dryRun) await model.updateOne(filterFor(model.modelName, row), { $set: row }, { upsert: true });
      } else {
        const key = String(row.id ?? row.key ?? `${stem}-${index}`).slice(0, 191);
        if (!dryRun) await activeConnection().execute(
          `INSERT INTO crm_legacy_records (collection_name, record_key, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE data=VALUES(data)`,
          [stem.slice(0, 191), key, JSON.stringify(row)],
        );
      }
      entry.imported += 1;
    } catch (error) {
      entry.skipped += 1;
      entry.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
}

const manifestFile = path.join(preparedRoot, "files-manifest.json");
try {
  const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as Array<any>;
  const fileEntry: ImportReportEntry = report.files = { source: manifest.length, imported: 0, skipped: 0, errors: [] };
  for (const file of manifest) {
    try {
      const sourceFile = path.join(preparedRoot, "files", file.relativePath);
      const targetFile = path.join(uploadRoot, file.relativePath);
      if (!dryRun) {
        await mkdir(path.dirname(targetFile), { recursive: true });
        await copyFile(sourceFile, targetFile);
        await activeConnection().execute(
          `INSERT INTO crm_files (id, bucket, owner_user_id, original_name, stored_name, mime_type, size_bytes, sha256, relative_path, metadata, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE owner_user_id=VALUES(owner_user_id), original_name=VALUES(original_name), mime_type=VALUES(mime_type), size_bytes=VALUES(size_bytes), sha256=VALUES(sha256), relative_path=VALUES(relative_path), metadata=VALUES(metadata)`,
          [file.id, file.bucket, file.ownerUserId, file.originalName, file.storedName, file.mimeType, file.sizeBytes, file.sha256, file.relativePath, JSON.stringify(file.metadata ?? {}), new Date(file.createdAt)],
        );
      }
      fileEntry.imported += 1;
    } catch (error) {
      fileEntry.skipped += 1;
      fileEntry.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
} catch (error) {
  report.files = { source: 0, imported: 0, skipped: 0, errors: [`File manifest unavailable: ${error instanceof Error ? error.message : String(error)}`] };
}

const output = { dryRun, migrateSessions, generatedAt: new Date().toISOString(), source, report };
await writeFile(path.join(preparedRoot, "mysql-import-report.json"), JSON.stringify(output, null, 2));
console.log(JSON.stringify(output, null, 2));
await disconnectDatabase();
if (Object.values(report).some((entry) => entry.errors.some((message) => !message.startsWith("Skipped intentionally")))) process.exitCode = 1;
