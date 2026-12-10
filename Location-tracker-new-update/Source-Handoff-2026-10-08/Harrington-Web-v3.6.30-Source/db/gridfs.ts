import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RowDataPacket } from "mysql2/promise";
import { activeConnection, connectDatabase } from "@/db/mysql";

const configuredStorageRoot = process.env.UPLOAD_ROOT?.trim();
const storageRoot = configuredStorageRoot
  ? path.resolve(configuredStorageRoot)
  : path.join(/* turbopackIgnore: true */ process.cwd(), "storage", "uploads");

type FileRow = RowDataPacket & {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  relative_path: string;
};

function safeExtension(filename: string): string {
  const extension = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, "");
  return extension.slice(0, 12);
}

async function uploadFile(file: File, bucket: string, metadata: Record<string, unknown>): Promise<string> {
  await connectDatabase();
  const id = randomUUID();
  const extension = safeExtension(file.name);
  const storedName = `${id}${extension}`;
  const relativePath = path.posix.join(bucket, storedName);
  const absolutePath = path.join(storageRoot, bucket, storedName);
  const body = Buffer.from(await file.arrayBuffer());
  const sha256 = createHash("sha256").update(body).digest("hex");
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, body, { flag: "wx" });
  try {
    await activeConnection().execute(
      `INSERT INTO crm_files (id, bucket, owner_user_id, original_name, stored_name, mime_type, size_bytes, sha256, relative_path, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, bucket, String(metadata.userId ?? metadata.ownerUserId ?? "") || null, file.name.slice(0, 255), storedName, file.type || "application/octet-stream", body.length, sha256, relativePath, JSON.stringify(metadata)],
    );
  } catch (error) {
    await rm(absolutePath, { force: true });
    throw error;
  }
  return id;
}

async function getFile(id: string, bucket: string): Promise<{ body: Buffer; contentType: string; etag: string; filename: string } | null> {
  await connectDatabase();
  const [rows] = await activeConnection().execute<FileRow[]>(
    "SELECT id, original_name, mime_type, size_bytes, sha256, relative_path FROM crm_files WHERE id = ? AND bucket = ? LIMIT 1",
    [id, bucket],
  );
  const row = rows[0];
  if (!row) return null;
  const absolutePath = path.resolve(storageRoot, row.relative_path);
  if (!absolutePath.startsWith(storageRoot + path.sep)) return null;
  try {
    const body = await readFile(absolutePath);
    return { body, contentType: row.mime_type, etag: `${row.sha256}-${row.size_bytes}`, filename: row.original_name };
  } catch { return null; }
}

async function deleteFile(id: string | null | undefined, bucket: string): Promise<void> {
  if (!id) return;
  await connectDatabase();
  const [rows] = await activeConnection().execute<FileRow[]>("SELECT relative_path FROM crm_files WHERE id = ? AND bucket = ? LIMIT 1", [id, bucket]);
  const row = rows[0];
  if (!row) return;
  await activeConnection().execute("DELETE FROM crm_files WHERE id = ? AND bucket = ?", [id, bucket]);
  const absolutePath = path.resolve(storageRoot, row.relative_path);
  if (absolutePath.startsWith(storageRoot + path.sep)) await rm(absolutePath, { force: true });
}

export async function uploadProfilePhoto(file: File, metadata: { userId: string; uploadedBy: string }): Promise<string> {
  return uploadFile(file, "profilePhotos", metadata);
}
export async function getProfilePhoto(key: string) { return getFile(key, "profilePhotos"); }
export async function deleteProfilePhoto(key: string | null | undefined) { return deleteFile(key, "profilePhotos"); }
export async function uploadChatAttachment(file: File, metadata: { ownerUserId: string; attachmentId: string }): Promise<string> {
  return uploadFile(file, "chatAttachments", metadata);
}
export async function getChatAttachment(key: string) { return getFile(key, "chatAttachments"); }
export async function deleteChatAttachment(key: string | null | undefined) { return deleteFile(key, "chatAttachments"); }
