import { randomUUID } from "node:crypto";
import {
  Attachment,
  AttendanceSession,
  Conversation,
  ConversationMember,
  Message,
  Notification,
  User,
} from "@/db/models";
import { escapeRegex } from "@/lib/normalize";
import { AccessError, getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS, resolvePermissions, scopedEmployeeIds } from "@/lib/permissions";
import { normalizeGeo } from "@/lib/geo";
import { audit } from "@/lib/audit";
import { errorFields, logger } from "@/lib/logger";
import { notifyUsers } from "@/lib/notify";
import { emitRealtime } from "@/lib/realtime";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";
import { withTransaction } from "@/db/mysql";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { presentMessageLocation } from "@/lib/domain/chat-location";
import { parseReaction, reactionNotice, reactionUpdate } from "@/lib/domain/chat-reactions";
import { requiresActiveMobileChatSession } from "@/lib/domain/mobile-chat-session";

/** Chat notices must reach a phone that is asleep in a pocket, and pop up on its screen. */
const CHAT_PUSH = { priority: "high", channelId: "operations" } as const;

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CHAT_VIEW);
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "conversations";

    if (mode === "directory") {
      const users = await User.find({ status: "ACTIVE", id: { $ne: actor.id } })
        .select("id name employeeId role roleKey photoKey designation department managerUserId location territory")
        .sort({ name: 1 })
        .lean();
      const allowed = users.filter((target) => canDirectMessage(actor, target));
      return Response.json({ users: allowed });
    }

    if (mode === "messages") {
      const conversationId = url.searchParams.get("conversationId") || "";
      const conversation = await Conversation.findOne({ id: conversationId, isActive: true }).lean();
      if (!conversation) return Response.json({ error: "Conversation not found." }, { status: 404 });
      const member = conversation.memberIds.includes(actor.id);
      const privileged = actor.role === "SUPER_ADMIN" && hasPermission(actor, PERMISSIONS.CHAT_GROUP_MANAGE);
      if (!member && !privileged) return Response.json({ error: "Conversation is outside your authorized scope." }, { status: 403 });
      const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
      const limit = parsePositiveInt(url.searchParams.get("limit"), 40, 100);
      const canViewMessageLocation = hasPermission(actor, PERMISSIONS.CHAT_LOCATION_VIEW);
      const messageFilter: Record<string, unknown> = { conversationId, deletedAt: null };
      const search = url.searchParams.get("search")?.trim();
      if (search) messageFilter.text = { $regex: escapeRegex(search), $options: "i" };
      const total = await Message.countDocuments(messageFilter);
      const safePage = boundedPage(page, total, limit);
      const [rows, members, memberships] = await Promise.all([
        Message.find(messageFilter).sort({ createdAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean(),
        User.find({ id: { $in: conversation.memberIds } }).select("id name employeeId role roleKey photoKey designation department lastActiveAt").lean(),
        ConversationMember.find({ conversationId }).select("userId lastReadAt").lean(),
      ]);
      if (!member && privileged) {
        await audit({ actorUserId: actor.id, action: "CHAT_CONVERSATION_OVERSIGHT_VIEW", entityType: "CONVERSATION", entityId: conversationId, detail: `Viewed ${rows.length} message(s) through authorized Super Admin oversight.` });
      } else {
        await ConversationMember.updateOne({ conversationId, userId: actor.id }, { $set: { lastReadAt: new Date() } });
      }
      const userMap = new Map(members.map((item) => [item.id, item]));
      const attachmentIds = [...new Set(rows.flatMap((row) => row.attachmentIds || []))];
      const attachments = attachmentIds.length ? await Attachment.find({ id: { $in: attachmentIds } }).select("id filename mimeType sizeBytes").lean() : [];
      const attachmentMap = new Map(attachments.map((item) => [item.id, item]));
      return Response.json({
        conversation,
        members,
        // Phones show the emoji row only when the server can store it.
        features: ["reactions"],
        messages: rows.reverse().map((row) => presentMessageLocation(withDeliveryState({ ...row, sender: userMap.get(row.senderId) || null, attachments: (row.attachmentIds || []).map((id) => attachmentMap.get(id)).filter(Boolean) }, memberships), canViewMessageLocation)),
        pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) },
      });
    }

    const includeAll = url.searchParams.get("includeAll") === "true" && actor.role === "SUPER_ADMIN";
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 25, 100);
    const search = url.searchParams.get("search")?.trim();
    const filter: Record<string, unknown> = includeAll ? { isActive: true } : { isActive: true, memberIds: actor.id };
    if (search) {
      const matchingUserIds = await User.find({ name: { $regex: escapeRegex(search), $options: "i" } }).distinct("id");
      filter.$or = [{ name: { $regex: escapeRegex(search), $options: "i" } }, { memberIds: { $in: matchingUserIds } }];
    }
    const total = await Conversation.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const conversations = await Conversation.find(filter).sort({ lastMessageAt: -1, updatedAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean();
    const memberIds = [...new Set(conversations.flatMap((item) => item.memberIds))];
    const users = await User.find({ id: { $in: memberIds } }).select("id name employeeId role roleKey photoKey designation department lastActiveAt").lean();
    const userMap = new Map(users.map((item) => [item.id, item]));
    const memberships = await ConversationMember.find({ userId: actor.id, conversationId: { $in: conversations.map((item) => item.id) } }).lean();
    const membershipMap = new Map(memberships.map((item) => [item.conversationId, item]));
    const canViewMessageLocation = hasPermission(actor, PERMISSIONS.CHAT_LOCATION_VIEW);
    const enriched = await Promise.all(conversations.map(async (conversation) => {
      const lastMessage = await Message.findOne({ conversationId: conversation.id, deletedAt: null }).sort({ createdAt: -1 }).lean();
      const lastReadAt = membershipMap.get(conversation.id)?.lastReadAt;
      const unread = await Message.countDocuments({ conversationId: conversation.id, senderId: { $ne: actor.id }, deletedAt: null, ...(lastReadAt ? { createdAt: { $gt: lastReadAt } } : {}) });
      return {
        ...conversation,
        members: conversation.memberIds.map((id) => userMap.get(id)).filter(Boolean),
        lastMessage: lastMessage ? presentMessageLocation(lastMessage, canViewMessageLocation) : null,
        unread,
      };
    }));
    return Response.json({ conversations: enriched, pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return jsonError(error, "Could not load chat.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "SEND_MESSAGE").toUpperCase();

    if (action === "CREATE_DIRECT") {
      requirePermission(actor, PERMISSIONS.CHAT_SEND);
      const targetUserId = String(body.targetUserId || "");
      const target = await User.findOne({ id: targetUserId, status: "ACTIVE" }).lean();
      if (!target || !canDirectMessage(actor, target)) return Response.json({ error: "Direct conversation is not authorized." }, { status: 403 });
      const directKey = directConversationKey(actor.id, target.id);
      // Direct conversations are identified by the canonical directKey. For old
      // records created before directKey existed, examine only the actor's DIRECT
      // conversations and verify the exact two-member set in application code.
      // This avoids relying on permissive compatibility-query semantics for an
      // authorization-sensitive lookup.
      let legacyExisting = await Conversation.findOne({ directKey, isActive: true });
      if (!legacyExisting) {
        const legacyCandidates = await Conversation.find({ isActive: true, type: "DIRECT", memberIds: actor.id }).lean();
        const exact = legacyCandidates.find((conversation) =>
          Array.isArray(conversation.memberIds)
          && conversation.memberIds.length === 2
          && conversation.memberIds.includes(actor.id)
          && conversation.memberIds.includes(target.id),
        );
        if (exact) legacyExisting = await Conversation.findOne({ id: exact.id });
      }
      if (legacyExisting) {
        if (!legacyExisting.directKey) {
          try { await Conversation.updateOne({ id: legacyExisting.id, directKey: { $exists: false } }, { $set: { directKey } }); }
          catch (error) { const databaseError = error as { code?: number | string; errno?: number };
          if (databaseError.code !== 11000 && databaseError.code !== "ER_DUP_ENTRY" && databaseError.errno !== 1062) throw error; }
        }
        await Promise.all([actor.id, target.id].map((userId) => ConversationMember.updateOne(
          { conversationId: legacyExisting.id, userId },
          { $setOnInsert: { id: randomUUID(), conversationId: legacyExisting.id, userId, role: "ADMIN", joinedAt: new Date(), lastReadAt: new Date(), muted: false } },
          { upsert: true },
        )));
        emitRealtime("conversation:updated", { conversationId: legacyExisting.id, action: "DIRECT_READY" }, [actor.id, target.id].map((userId) => `user:${userId}`));
        return Response.json({ conversation: legacyExisting.toObject() });
      }
      const candidateId = randomUUID();
      const result = await withTransaction(async (session) => {
        const conversation = await Conversation.findOneAndUpdate(
          { directKey },
          { $setOnInsert: { id: candidateId, type: "DIRECT", directKey, name: "", createdBy: actor.id, memberIds: [actor.id, target.id], adminIds: [actor.id, target.id], lastMessageAt: null, isActive: true } },
          { upsert: true, new: true, session, setDefaultsOnInsert: true },
        );
        if (!conversation) throw new Error("Could not create direct conversation.");
        for (const userId of [actor.id, target.id]) {
          await ConversationMember.updateOne(
            { conversationId: conversation.id, userId },
            { $setOnInsert: { id: randomUUID(), conversationId: conversation.id, userId, role: "ADMIN", joinedAt: new Date(), lastReadAt: new Date(), muted: false } },
            { upsert: true, session },
          );
        }
        return { conversation: conversation.toObject(), created: conversation.id === candidateId };
      });
      if (result.created) await audit({ actorUserId: actor.id, action: "CHAT_DIRECT_CREATED", entityType: "CONVERSATION", entityId: result.conversation.id, detail: `Created a direct conversation with ${target.name}.` });
      emitRealtime("conversation:updated", { conversationId: result.conversation.id, action: "DIRECT_READY" }, [actor.id, target.id].map((userId) => `user:${userId}`));
      return Response.json({ conversation: result.conversation }, { status: result.created ? 201 : 200 });
    }

    if (action === "CREATE_GROUP") {
      requirePermission(actor, PERMISSIONS.CHAT_GROUP_CREATE);
      const name = required(body.name, "Group name", 120);
      const requested = Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];
      const memberIds = [...new Set([actor.id, ...requested])];
      const scoped = await scopedEmployeeIds(actor);
      if (actor.dataScope !== "ORGANIZATION" && memberIds.some((id) => !scoped.includes(id))) {
        return Response.json({ error: "One or more group members are outside your authorized scope." }, { status: 403 });
      }
      const validCount = await User.countDocuments({ id: { $in: memberIds }, status: "ACTIVE" });
      if (validCount !== memberIds.length) return Response.json({ error: "One or more group members are unavailable." }, { status: 400 });
      const id = randomUUID();
      const conversation = await withTransaction(async (session) => {
        const [created] = await Conversation.create([{ id, type: "GROUP", name, createdBy: actor.id, memberIds, adminIds: [actor.id], lastMessageAt: null, isActive: true }], { session });
        await ConversationMember.insertMany(memberIds.map((userId) => ({ id: randomUUID(), conversationId: id, userId, role: userId === actor.id ? "ADMIN" : "MEMBER", joinedAt: new Date(), lastReadAt: userId === actor.id ? new Date() : null, muted: false })), { session });
        return created.toObject();
      });
      await notifyUsers(memberIds.filter((idValue) => idValue !== actor.id), { type: "CHAT_GROUP_ADDED", title: `Added to ${name}`, message: `${actor.name} added you to a Harrington group conversation.`, entityType: "CONVERSATION", entityId: id, push: CHAT_PUSH });
      await audit({ actorUserId: actor.id, action: "CHAT_GROUP_CREATED", entityType: "CONVERSATION", entityId: id, detail: `Created group “${name}” with ${memberIds.length} members.` });
      emitRealtime("conversation:updated", { conversationId: id, action: "GROUP_CREATED" }, memberIds.map((userId) => `user:${userId}`));
      return Response.json({ conversation }, { status: 201 });
    }

    requirePermission(actor, PERMISSIONS.CHAT_SEND);
    const conversationId = String(body.conversationId || "");
    const conversation = await Conversation.findOne({ id: conversationId, isActive: true });
    if (!conversation || !conversation.memberIds.includes(actor.id)) return Response.json({ error: "Conversation is unavailable or unauthorized." }, { status: 403 });
    const occurredAt = body.occurredAt ? new Date(String(body.occurredAt)) : new Date();
    if (!Number.isFinite(occurredAt.getTime()) || occurredAt.getTime() > Date.now() + 5 * 60_000 || occurredAt.getTime() < Date.now() - 7 * 24 * 60 * 60_000) {
      return Response.json({ error: "Message time is outside the accepted sync window." }, { status: 400 });
    }
    if (requiresActiveMobileChatSession(request.headers.get("x-client-platform"), actor.role)) {
      const activeAtCapture = await AttendanceSession.exists({
        employeeId: actor.id,
        checkInTime: { $lte: occurredAt },
        $or: [{ checkOutTime: null }, { checkOutTime: { $gte: occurredAt } }],
      });
      if (!activeAtCapture) return Response.json({ error: "Check in from Harrington Field before sending messages." }, { status: 409 });
    }
    const clientMutationId = String(body.clientMutationId || "").trim().slice(0, 100) || null;
    if (clientMutationId) {
      const existing = await Message.findOne({ senderId: actor.id, clientMutationId, deletedAt: null }).lean();
      if (existing) {
        const existingAttachments = existing.attachmentIds.length ? await Attachment.find({ id: { $in: existing.attachmentIds } }).select("id filename mimeType sizeBytes").lean() : [];
        return Response.json({ message: presentMessageLocation(withDeliveryState({ ...existing, attachments: existingAttachments, sender: { id: actor.id, name: actor.name, employeeId: actor.employeeId, role: actor.role, photoKey: actor.photoKey } }, await ConversationMember.find({ conversationId }).select("userId lastReadAt").lean()), hasPermission(actor, PERMISSIONS.CHAT_LOCATION_VIEW)), idempotent: true });
      }
    }
    const text = String(body.text || "").trim().slice(0, 5000);
    const attachmentIds = Array.isArray(body.attachmentIds) ? [...new Set(body.attachmentIds.map(String))].slice(0, 10) : [];
    if (attachmentIds.length) {
      const ownedAttachments = await Attachment.countDocuments({ id: { $in: attachmentIds }, ownerUserId: actor.id, messageId: null });
      if (ownedAttachments !== attachmentIds.length) return Response.json({ error: "One or more attachments are unavailable, already used, or not owned by you." }, { status: 403 });
    }
    const location = body.location && typeof body.location === "object" ? normalizeGeo(body.location as never) : null;
    const automaticWorkContext = String(body.locationMode || "").toUpperCase() === "WORK_SESSION_AUTO";
    if (location && automaticWorkContext && !(await AttendanceSession.exists({ employeeId: actor.id, status: "OPEN" }))) {
      return Response.json({ error: "Automatic message location is available only during an active work session." }, { status: 409 });
    }
    if (!text && !attachmentIds.length && !location) return Response.json({ error: "Message text, attachment, or location is required." }, { status: 400 });
    const replyToMessageId = body.replyToMessageId ? String(body.replyToMessageId) : null;
    if (replyToMessageId && !(await Message.exists({ id: replyToMessageId, conversationId, deletedAt: null }))) {
      return Response.json({ error: "The replied-to message is unavailable in this conversation." }, { status: 400 });
    }
    const forwardedFromMessageId = body.forwardedFromMessageId ? String(body.forwardedFromMessageId) : null;
    if (forwardedFromMessageId && !(await Message.exists({ id: forwardedFromMessageId, deletedAt: null }))) {
      return Response.json({ error: "The forwarded message is unavailable." }, { status: 400 });
    }
    const id = randomUUID();
    const message = await withTransaction(async (session) => {
      if (attachmentIds.length) {
        const claim = await Attachment.updateMany(
          { id: { $in: attachmentIds }, ownerUserId: actor.id, messageId: null },
          { $set: { messageId: id } },
          { session },
        );
        if (claim.modifiedCount !== attachmentIds.length) throw new AccessError("One or more attachments were already used by another message.", 409);
      }
      const [created] = await Message.create([{
        id,
        conversationId,
        senderId: actor.id,
        text,
        replyToMessageId,
        forwardedFromMessageId,
        clientMutationId,
        attachmentIds,
        location: location ? { ...location, source: "MESSAGE" } : null,
        editedAt: null,
        deletedAt: null,
        createdAt: occurredAt,
      }], { session });
      const conversationUpdated = await Conversation.updateOne(
        { id: conversationId, isActive: true, memberIds: actor.id },
        { $set: { lastMessageAt: created.createdAt } },
        { session },
      );
      if (!conversationUpdated.matchedCount) throw new AccessError("Conversation is unavailable or unauthorized.", 403);
      await ConversationMember.updateOne({ conversationId, userId: actor.id }, { $set: { lastReadAt: created.createdAt } }, { session });
      if (location) {
        await writeCheckpoint({
          employeeId: actor.id,
          source: "MANUAL_PING",
          messageId: id,
          location: { ...location, reason: automaticWorkContext ? "Automatic message-time context from an active, disclosed field session." : "Location snapshot shared intentionally in chat.", foreground: true },
          userAgent: request.headers.get("user-agent") || "",
        });
      }
      return created.toObject();
    });
    const recipients = conversation.memberIds.filter((idValue) => idValue !== actor.id);
    const attachmentRows = attachmentIds.length ? await Attachment.find({ id: { $in: attachmentIds } }).select("id filename mimeType sizeBytes").lean() : [];
    const payload = { ...message, attachments: attachmentRows, sender: { id: actor.id, name: actor.name, employeeId: actor.employeeId, role: actor.role, photoKey: actor.photoKey } };
    const memberships = await ConversationMember.find({ conversationId }).select("userId lastReadAt").lean();
    const responsePayload = presentMessageLocation(withDeliveryState(payload, memberships), hasPermission(actor, PERMISSIONS.CHAT_LOCATION_VIEW));
    const publicPayload = presentMessageLocation(withDeliveryState(payload, memberships), false);
    emitRealtime("message:new", publicPayload, [`conversation:${conversationId}`, ...recipients.map((idValue) => `user:${idValue}`)]);
    if (location) {
      const privilegedOversightIds = await User.find({ status: "ACTIVE", $or: [{ role: "SUPER_ADMIN" }, { roleKey: "SUPER_ADMIN" }] }).distinct("id");
      const locationViewerIds = await authorizedLocationViewerIds([...new Set([...conversation.memberIds, ...privilegedOversightIds])]);
      emitRealtime("message:location", { conversationId, messageId: id, location }, locationViewerIds.map((userId) => `user:${userId}`));
      emitRealtime("location:update", { employeeId: actor.id, messageId: id, source: "MANUAL_PING", ...location }, [`location:${actor.id}`]);
    }
    await notifyUsers(recipients, { type: "CHAT_MESSAGE", title: conversation.type === "GROUP" ? conversation.name : actor.name, message: text || (location ? "Shared a location snapshot." : "Shared an attachment."), entityType: "CONVERSATION", entityId: conversationId, push: CHAT_PUSH });
    await audit({ actorUserId: actor.id, action: "CHAT_MESSAGE_CREATED", entityType: "MESSAGE", entityId: id, detail: `Sent a message${location ? " with a GPS snapshot" : ""}.` });
    return Response.json({ message: responsePayload }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Could not update chat.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CHAT_VIEW);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "MARK_READ").toUpperCase();
    const conversationId = String(body.conversationId || "");
    const conversation = await Conversation.findOne({ id: conversationId, isActive: true });
    if (!conversation || !conversation.memberIds.includes(actor.id)) return Response.json({ error: "Conversation is unavailable or unauthorized." }, { status: 403 });
    if (action === "MARK_READ") {
      const readAt = new Date();
      await ConversationMember.updateOne({ conversationId, userId: actor.id }, { $set: { lastReadAt: readAt } });
      await Notification.updateMany({ userId: actor.id, entityType: "CONVERSATION", entityId: conversationId, readAt: null }, { $set: { readAt } });
      emitRealtime("conversation:read", { conversationId, userId: actor.id, readAt: readAt.toISOString() }, [`conversation:${conversationId}`]);
      return Response.json({ ok: true, readAt });
    }
    if (action === "REACT") {
      requirePermission(actor, PERMISSIONS.CHAT_SEND);
      const emoji = parseReaction(body.emoji);
      if (emoji === null) return Response.json({ error: "This reaction is not available." }, { status: 400 });
      if (requiresActiveMobileChatSession(request.headers.get("x-client-platform"), actor.role) && !(await AttendanceSession.exists({ employeeId: actor.id, status: "OPEN" }))) {
        return Response.json({ error: "Check in from Harrington Field before reacting to messages." }, { status: 409 });
      }
      const messageId = String(body.messageId || "");
      const before = await Message.findOne({ id: messageId, conversationId, deletedAt: null }).lean();
      const message = before && await Message.findOneAndUpdate({ id: messageId, conversationId, deletedAt: null }, reactionUpdate(actor.id, emoji), { new: true });
      if (!message) return Response.json({ error: "This message is no longer available." }, { status: 404 });
      const reactions = message.reactions || {};
      emitRealtime("message:reaction", { conversationId, messageId, reactions }, [`conversation:${conversationId}`]);
      // The reaction is stored; telling the author must not make it fail.
      await notifyAboutReaction(actor, emoji, before, conversation).catch((error) => logger.warn(errorFields(error), "Reaction notification failed"));
      return Response.json({ messageId, reactions });
    }
    requirePermission(actor, PERMISSIONS.CHAT_GROUP_MANAGE);
    if (conversation.type !== "GROUP" || !conversation.adminIds.includes(actor.id)) return Response.json({ error: "Only a group administrator can manage this conversation." }, { status: 403 });
    if (action === "ADD_MEMBER") {
      const userId = String(body.userId || "");
      const scoped = await scopedEmployeeIds(actor);
      if (actor.dataScope !== "ORGANIZATION" && !scoped.includes(userId)) return Response.json({ error: "Employee is outside your authorized team scope." }, { status: 403 });
      const target = await User.findOne({ id: userId, status: "ACTIVE" }).lean();
      if (!target) return Response.json({ error: "Employee not found." }, { status: 404 });
      if (!conversation.memberIds.includes(userId)) {
        await withTransaction(async (session) => {
          await Conversation.updateOne({ id: conversationId, isActive: true }, { $addToSet: { memberIds: userId } }, { session });
          await ConversationMember.updateOne(
            { conversationId, userId },
            { $setOnInsert: { id: randomUUID(), conversationId, userId, role: "MEMBER", joinedAt: new Date(), lastReadAt: null, muted: false } },
            { upsert: true, session },
          );
        });
        conversation.memberIds.push(userId);
        await notifyUsers([userId], { type: "CHAT_GROUP_ADDED", title: `Added to ${conversation.name}`, message: `${actor.name} added you to this group conversation.`, entityType: "CONVERSATION", entityId: conversationId, push: CHAT_PUSH });
        await audit({ actorUserId: actor.id, action: "CHAT_GROUP_MEMBER_ADDED", entityType: "CONVERSATION", entityId: conversationId, detail: `Added ${target.name} to “${conversation.name}”.` });
        emitRealtime("conversation:updated", { conversationId, action: "MEMBER_ADDED" }, conversation.memberIds.map((memberId) => `user:${memberId}`));
      }
      return Response.json({ conversation: conversation.toObject() });
    }
    if (action === "REMOVE_MEMBER") {
      const userId = String(body.userId || "");
      if (userId === actor.id) return Response.json({ error: "Transfer group administration before removing yourself." }, { status: 409 });
      await withTransaction(async (session) => {
        await Conversation.updateOne({ id: conversationId, isActive: true }, { $pull: { memberIds: userId, adminIds: userId } }, { session });
        await ConversationMember.deleteOne({ conversationId, userId }, { session });
      });
      conversation.memberIds = conversation.memberIds.filter((id) => id !== userId);
      conversation.adminIds = conversation.adminIds.filter((id) => id !== userId);
      await audit({ actorUserId: actor.id, action: "CHAT_GROUP_MEMBER_REMOVED", entityType: "CONVERSATION", entityId: conversationId, detail: `Removed ${userId} from “${conversation.name}”.` });
      emitRealtime("conversation:updated", { conversationId, action: "MEMBER_REMOVED" }, [...conversation.memberIds, userId].map((memberId) => `user:${memberId}`));
      return Response.json({ conversation: conversation.toObject() });
    }
    return Response.json({ error: "Unsupported chat action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not manage chat.");
  }
}

async function notifyAboutReaction(
  actor: { id: string; name: string },
  emoji: string,
  message: Parameters<typeof reactionNotice>[0]["message"] & { attachmentIds?: string[] },
  conversation: { id: string; type: string; name?: string | null; memberIds: string[] },
): Promise<void> {
  const attachment = !message.text && message.attachmentIds?.length
    ? await Attachment.findOne({ id: message.attachmentIds[0] }).select("mimeType").lean()
    : null;
  const notice = reactionNotice({ actor, emoji, message, mimeType: attachment?.mimeType, conversation });
  if (!notice) return;
  await notifyUsers([notice.userId], { type: "CHAT_REACTION", title: notice.title, message: notice.message, entityType: "CONVERSATION", entityId: conversation.id, push: CHAT_PUSH });
}

function directConversationKey(firstUserId: string, secondUserId: string): string { return [firstUserId, secondUserId].sort().join(":"); }

function canDirectMessage(actor: Awaited<ReturnType<typeof getActor>>, target: { id: string; role: string; roleKey?: string | null; managerUserId?: string | null }): boolean {
  if (target.id === actor.id) return false;
  if (["SUPER_ADMIN", "ADMIN"].includes(actor.role)) return true;
  if (actor.role === "HR") return true;
  if (actor.role === "SALES_MANAGER") return target.managerUserId === actor.id || ["SUPER_ADMIN", "ADMIN", "HR"].includes(String(target.roleKey || target.role));
  return ["SUPER_ADMIN", "ADMIN", "HR", "SALES_MANAGER"].includes(String(target.roleKey || target.role)) || target.id === actor.managerUserId;
}

async function authorizedLocationViewerIds(candidateIds: string[]): Promise<string[]> {
  const viewers = await User.find({ id: { $in: [...new Set(candidateIds)] }, status: "ACTIVE" })
    .select("id role roleKey permissionAllow permissionDeny")
    .lean();
  const resolved = await Promise.all(viewers.map(async (viewer) => {
    const permissions = await resolvePermissions({
      id: viewer.id,
      role: viewer.role,
      roleKey: viewer.roleKey,
      permissionAllow: viewer.permissionAllow,
      permissionDeny: viewer.permissionDeny,
    });
    if (!permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW)) return null;
    return viewer.id;
  }));
  return resolved.filter((id): id is string => Boolean(id));
}

function withDeliveryState<T extends { senderId: string; createdAt: Date | string }>(message: T, memberships: Array<{ userId: string; lastReadAt?: Date | string | null }>) {
  const createdAt = new Date(message.createdAt).getTime();
  const recipients = memberships.filter((membership) => membership.userId !== message.senderId);
  const readByCount = recipients.filter((membership) => membership.lastReadAt && new Date(membership.lastReadAt).getTime() >= createdAt).length;
  return {
    ...message,
    delivery: {
      state: readByCount > 0 ? "READ" : "DELIVERED",
      deliveredAt: message.createdAt,
      readByCount,
      recipientCount: recipients.length,
    },
  };
}

function required(value: unknown, label: string, maximum: number): string {
  const result = String(value || "").trim();
  if (!result) throw new Error(`${label} is required.`);
  return result.slice(0, maximum);
}
