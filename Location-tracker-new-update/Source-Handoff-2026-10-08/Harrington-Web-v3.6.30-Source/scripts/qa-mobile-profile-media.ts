import { Attachment, ActivityLog, User } from "@/db/models";
import { connectDatabase, databaseHealth, disconnectDatabase } from "@/db/mysql";
import { deleteChatAttachment, deleteProfilePhoto } from "@/db/gridfs";
import { createAccessToken } from "@/lib/tokens";
import { PATCH as patchProfile } from "@/app/api/profile/route";
import { PUT as uploadProfilePhoto } from "@/app/api/photos/route";
import { POST as uploadChatAttachment } from "@/app/api/chat-attachments/route";

type UserShape = {
  id: string;
  email: string;
  role: string;
  roleKey?: string;
  sessionVersion?: number;
  status: string;
  about?: string;
  photoKey?: string | null;
};

const startedAt = new Date();
const createdAttachmentIds: string[] = [];
const createdFileIds: string[] = [];
let photoUser: UserShape | null = null;
let originalAbout = "";

function requireOk(response: Response, label: string): Promise<Record<string, unknown>> {
  return response.json().then((body) => {
    if (!response.ok) throw new Error(`${label} failed (${response.status}): ${String((body as { error?: unknown }).error || "unknown error")}`);
    return body as Record<string, unknown>;
  });
}

function authorizedRequest(url: string, token: string, init: RequestInit): Request {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("X-Client-Platform", "native");
  return new Request(url, { ...init, headers });
}

await connectDatabase();
const health = await databaseHealth();
if (!/(?:^|_)(?:local|qa|test)$/i.test(health.database)) {
  throw new Error("Mobile media QA is allowed only on a database whose name ends in _local, _qa, or _test.");
}

const users = await User.find({ status: "ACTIVE" }).lean<UserShape[]>();
const admin = users.find((user) => (user.roleKey || user.role).toUpperCase() === "SUPER_ADMIN");
photoUser = users.find((user) => !user.photoKey) || null;
if (!admin || !photoUser) throw new Error("QA requires an active Super Admin and an active user without a profile photo.");

const adminToken = await createAccessToken({ id: admin.id, email: admin.email, role: admin.roleKey || admin.role, sessionVersion: admin.sessionVersion ?? 0 });
const photoToken = photoUser.id === admin.id
  ? adminToken
  : await createAccessToken({ id: photoUser.id, email: photoUser.email, role: photoUser.roleKey || photoUser.role, sessionVersion: photoUser.sessionVersion ?? 0 });
originalAbout = photoUser.about || "";

try {
  const marker = `Mobile profile persistence QA ${Date.now()}`;
  const profileResponse = await patchProfile(authorizedRequest("http://qa.local/api/profile", photoToken, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ about: marker }),
  }));
  const profileBody = await requireOk(profileResponse, "Partial profile update");
  const storedUser = await User.findOne({ id: photoUser.id }).lean<UserShape>();
  if ((profileBody.profile as { about?: string } | undefined)?.about !== marker || storedUser?.about !== marker) {
    throw new Error("Profile API response and MySQL record did not match.");
  }

  const photoResponse = await uploadProfilePhoto(authorizedRequest(`http://qa.local/api/photos?userId=${encodeURIComponent(photoUser.id)}`, photoToken, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg", "X-Upload-Filename": "qa-profile.jpg" },
    body: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
  }));
  const photoBody = await requireOk(photoResponse, "Profile photo upload");
  const photoKey = String(photoBody.key || "");
  if (!photoKey) throw new Error("Profile photo upload returned no storage key.");
  createdFileIds.push(photoKey);
  const storedPhotoUser = await User.findOne({ id: photoUser.id }).lean<UserShape>();
  if (storedPhotoUser?.photoKey !== photoKey) throw new Error("Profile photo key was not persisted to MySQL.");

  const chatForm = new FormData();
  chatForm.append("file", new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])], "qa-chat.jpg", { type: "image/jpeg" }));
  const chatResponse = await uploadChatAttachment(authorizedRequest("http://qa.local/api/chat-attachments", adminToken, { method: "POST", body: chatForm }));
  const chatBody = await requireOk(chatResponse, "Chat image upload");
  const attachment = chatBody.attachment as { id?: string; gridFsId?: string } | undefined;
  if (!attachment?.id || !attachment.gridFsId) throw new Error("Chat upload returned an incomplete attachment record.");
  createdAttachmentIds.push(attachment.id);
  createdFileIds.push(attachment.gridFsId);
  if (!(await Attachment.exists({ id: attachment.id, ownerUserId: admin.id }))) throw new Error("Chat attachment was not persisted to MySQL.");

  console.log(JSON.stringify({
    qa: "mobile profile and media persistence",
    database: health.database,
    checks: { profilePatch: "PASS", profilePhoto: "PASS", chatAttachment: "PASS" },
    result: "PASS",
  }, null, 2));
} finally {
  if (photoUser) await User.updateOne({ id: photoUser.id }, { $set: { about: originalAbout, photoKey: null } });
  for (const attachmentId of createdAttachmentIds) await Attachment.deleteOne({ id: attachmentId });
  for (const fileId of createdFileIds) {
    await deleteProfilePhoto(fileId);
    await deleteChatAttachment(fileId);
  }
  await ActivityLog.deleteMany({ createdAt: { $gte: startedAt }, action: { $in: ["PROFILE_UPDATED", "PROFILE_PHOTO_UPDATED", "CHAT_ATTACHMENT_UPLOADED"] } });
  await disconnectDatabase();
}
