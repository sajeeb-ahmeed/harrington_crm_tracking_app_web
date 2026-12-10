import { getProfilePhoto, uploadProfilePhoto, deleteProfilePhoto } from "@/db/gridfs";
import { ActivityLog, User } from "@/db/models";
import { getActor, hasPermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { apiError } from "@/lib/api";
import { config } from "@/lib/env";
import { hardenedFileHeaders, hasValidFileSignature, PROFILE_IMAGE_TYPES } from "@/lib/file-validation";

export const runtime = "nodejs";


export async function GET(request: Request) {
  try {
    await getActor(request);
    const key = new URL(request.url).searchParams.get("key");
    if (!key) return new Response("Not found", { status: 404 });
    const object = await getProfilePhoto(key);
    if (!object) return new Response("Not found", { status: 404 });
    if (!PROFILE_IMAGE_TYPES.has(object.contentType as "image/jpeg" | "image/png" | "image/webp")) return new Response("Unsupported profile photo", { status: 415 });
    return new Response(new Uint8Array(object.body), {
      headers: {
        ...hardenedFileHeaders(object.contentType),
        etag: object.etag,
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    const form = await request.formData();
    const submittedUserId = form.get("userId");
    const userId = typeof submittedUserId === "string" && submittedUserId.trim()
      ? submittedUserId.trim()
      : actor.id;
    const file = form.get("photo");
    if (!(file instanceof File)) return Response.json({ error: "Choose a profile photo." }, { status: 400 });
    return saveProfilePhoto(actor, userId, file);
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await getActor(request);
    const url = new URL(request.url);
    const userId = String(url.searchParams.get("userId") || actor.id).trim();
    const contentType = String(request.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
    const fileName = String(request.headers.get("x-upload-filename") || `profile-${Date.now()}.jpg`).slice(0, 180);
    const body = await request.arrayBuffer();
    const file = new File([body], fileName, { type: contentType });
    return saveProfilePhoto(actor, userId, file);
  } catch (error) {
    return apiError(error);
  }
}

async function saveProfilePhoto(actor: Awaited<ReturnType<typeof getActor>>, userId: string, file: File) {
  if (!PROFILE_IMAGE_TYPES.has(file.type as "image/jpeg" | "image/png" | "image/webp")) return Response.json({ error: "Profile photo must be a JPG, PNG, or WebP image." }, { status: 415 });
  if (file.size <= 0 || file.size > config.maxProfilePhotoBytes) return Response.json({ error: `Profile photo must be between 1 byte and ${Math.ceil(config.maxProfilePhotoBytes / 1024 / 1024)} MB.` }, { status: 413 });
  if (!(await hasValidFileSignature(file))) return Response.json({ error: "Profile photo content does not match its declared image type." }, { status: 415 });

  const target = await User.findOne({ id: userId }).lean();
  if (!target) return Response.json({ error: "User not found." }, { status: 404 });
  const updatingSelf = actor.id === userId;
  const scope = await scopedEmployeeIds(actor);
  const canManageTarget = hasPermission(actor, PERMISSIONS.USERS_UPDATE) && scope.includes(userId);
  if (!updatingSelf && !canManageTarget) {
    return Response.json({ error: "You can update only your own profile photo." }, { status: 403 });
  }
  const key = await uploadProfilePhoto(file, { userId, uploadedBy: actor.id });
  let previous: string | null = null;
  try {
    const replacedDocument = await User.findOneAndUpdate(
      { id: userId },
      { $set: { photoKey: key } },
      { new: false },
    );
    const replaced = replacedDocument?.toObject?.() ?? replacedDocument;
    if (!replaced) throw new Error("User profile no longer exists.");
    previous = replaced.photoKey ?? null;
  } catch (error) {
    await deleteProfilePhoto(key);
    throw error;
  }
  if (previous && previous !== key) await deleteProfilePhoto(previous);
  await ActivityLog.create({
    id: crypto.randomUUID(), actorUserId: actor.id, action: "PROFILE_PHOTO_UPDATED",
    entityType: "USER", entityId: userId, detail: `${target.name} profile photo updated`,
  });
  return Response.json({ key, url: `/api/photos?key=${encodeURIComponent(key)}` });
}
