import { randomUUID } from "node:crypto";
import { Attachment, AttendanceSession, Conversation, Message } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS } from "@/lib/permissions";
import { deleteChatAttachment, getChatAttachment, uploadChatAttachment } from "@/db/gridfs";
import { jsonError } from "@/lib/request";
import { audit } from "@/lib/audit";
import { hardenedFileHeaders, hasValidFileSignature, normalizedChatAttachmentType, safeDownloadFilename } from "@/lib/file-validation";
import { requiresActiveMobileChatSession } from "@/lib/domain/mobile-chat-session";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CHAT_SEND);
    if (requiresActiveMobileChatSession(request.headers.get("x-client-platform"), actor.role)
      && !(await AttendanceSession.exists({ employeeId: actor.id, status: "OPEN" }))) {
      return Response.json({ error: "Check in from Harrington Field before sharing attachments." }, { status: 409 });
    }
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Attachment file is required." }, { status: 400 });
    const normalizedType = normalizedChatAttachmentType(file);
    if (!normalizedType) return Response.json({ error: "Only photos, MP4 videos, PDFs, and recorded voice messages are supported." }, { status: 415 });
    const maximumBytes = normalizedType === "video/mp4" ? MAX_VIDEO_BYTES : MAX_ATTACHMENT_BYTES;
    if (file.size <= 0 || file.size > maximumBytes) return Response.json({ error: `Attachment must be between 1 byte and ${maximumBytes / (1024 * 1024)} MB.` }, { status: 413 });
    if (!(await hasValidFileSignature(file, normalizedType))) return Response.json({ error: "Attachment content does not match its declared file type." }, { status: 415 });
    const storedFile = file.type === normalizedType
      ? file
      : new File([await file.arrayBuffer()], safeDownloadFilename(file.name), { type: normalizedType });
    const id = randomUUID();
    const gridFsId = await uploadChatAttachment(storedFile, { ownerUserId: actor.id, attachmentId: id });
    try {
      const attachment = await Attachment.create({ id, ownerUserId: actor.id, filename: safeDownloadFilename(storedFile.name), mimeType: normalizedType, sizeBytes: storedFile.size, gridFsId, messageId: null, createdAt: new Date() });
      await audit({ actorUserId: actor.id, action: "CHAT_ATTACHMENT_UPLOADED", entityType: "ATTACHMENT", entityId: id, detail: `Uploaded ${attachment.filename} (${attachment.sizeBytes} bytes).` });
      return Response.json({ attachment: attachment.toObject() }, { status: 201 });
    } catch (error) {
      await deleteChatAttachment(gridFsId);
      throw error;
    }
  } catch (error) {
    return jsonError(error, "Could not upload attachment.");
  }
}

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CHAT_VIEW);
    const url = new URL(request.url);
    const id = url.searchParams.get("id") || "";
    const attachment = await Attachment.findOne({ id }).lean();
    if (!attachment) return Response.json({ error: "Attachment not found." }, { status: 404 });
    const message = attachment.messageId
      ? await Message.findOne({ id: attachment.messageId, attachmentIds: id, deletedAt: null }).lean()
      : await Message.findOne({ attachmentIds: id, deletedAt: null }).lean();
    if (attachment.ownerUserId !== actor.id) {
      if (!message) return Response.json({ error: "Attachment is not yet available to other users." }, { status: 403 });
      const conversation = await Conversation.findOne({ id: message.conversationId, memberIds: actor.id, isActive: true }).lean();
      if (!conversation && actor.role !== "SUPER_ADMIN") return Response.json({ error: "Attachment is outside your authorized conversation scope." }, { status: 403 });
      if (!conversation && actor.role === "SUPER_ADMIN") await audit({ actorUserId: actor.id, action: "CHAT_ATTACHMENT_OVERSIGHT_VIEW", entityType: "ATTACHMENT", entityId: id, detail: "Viewed a chat attachment through authorized Super Admin oversight." });
    }
    const file = await getChatAttachment(attachment.gridFsId);
    if (!file) return Response.json({ error: "Attachment content is missing." }, { status: 404 });
    const disposition = attachment.mimeType === "application/pdf" ? "attachment" : "inline";
    const responseBody = new Uint8Array(file.body.length);
    responseBody.set(file.body);
    return new Response(responseBody, { headers: { ...hardenedFileHeaders(file.contentType), "content-length": String(file.body.length), "content-disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`, etag: file.etag, "cache-control": "private, max-age=3600" } });
  } catch (error) {
    return jsonError(error, "Could not read attachment.");
  }
}
