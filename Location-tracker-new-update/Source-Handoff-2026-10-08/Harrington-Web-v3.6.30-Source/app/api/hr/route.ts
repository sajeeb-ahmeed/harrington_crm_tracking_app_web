import { randomUUID } from "node:crypto";
import { Announcement, LeaveRequest, RoleDefinition, User } from "@/db/models";
import { getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { createNotification, notifyUsers } from "@/lib/notify";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    const url = new URL(request.url);
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 100);
    const canViewHr = hasPermission(actor, PERMISSIONS.HR_VIEW);
    const scopedIds = canViewHr ? await scopedEmployeeIds(actor) : [actor.id];
    const userId = url.searchParams.get("userId");
    if (userId && !scopedIds.includes(userId)) return Response.json({ error: "Employee is outside your authorized HR scope." }, { status: 403 });
    const filter: Record<string, unknown> = { userId: userId || { $in: scopedIds } };
    const status = url.searchParams.get("status");
    if (status && status !== "ALL") filter.status = status;
    const total = await LeaveRequest.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const [leaves, people, announcements] = await Promise.all([
      LeaveRequest.find(filter).sort({ startDate: -1, createdAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean(),
      User.find({ id: { $in: scopedIds } }).select("id name employeeId role roleKey photoKey designation department").sort({ name: 1 }).lean(),
      Announcement.find({ status: "PUBLISHED", $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] }, { $or: [{ audienceRoles: { $size: 0 } }, { audienceRoles: actor.roleKey }, { audienceRoles: actor.role }] }] }).sort({ publishedAt: -1 }).limit(30).lean(),
    ]);
    const reviewerIds = [...new Set(leaves.map((item) => item.reviewedBy).filter((id): id is string => Boolean(id)))];
    const reviewers = reviewerIds.length
      ? await User.find({ id: { $in: reviewerIds } }).select("id name employeeId role roleKey").lean()
      : [];
    const peopleMap = new Map(people.map((item) => [item.id, item]));
    const reviewerMap = new Map(reviewers.map((item) => [item.id, item]));
    return Response.json({ leaves: leaves.map((item) => ({ ...item, employee: peopleMap.get(item.userId) || null, reviewer: item.reviewedBy ? reviewerMap.get(item.reviewedBy) || null : null })), people, announcements, canManage: hasPermission(actor, PERMISSIONS.HR_MANAGE), pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return jsonError(error, "Could not load HR records.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "LEAVE_REQUEST").toUpperCase();
    if (action === "LEAVE_REQUEST") {
      const startDate = dateValue(body.startDate, "Start date");
      const endDate = dateValue(body.endDate, "End date");
      if (endDate < startDate) return Response.json({ error: "End date cannot be before start date." }, { status: 400 });
      const overlapping = await LeaveRequest.exists({
        userId: actor.id,
        status: { $in: ["PENDING", "APPROVED"] },
        startDate: { $lte: endDate },
        endDate: { $gte: startDate },
      });
      if (overlapping) return Response.json({ error: "This leave period overlaps an existing pending or approved request." }, { status: 409 });
      const id = randomUUID();
      const requestedType = String(body.type || "OTHER").toUpperCase();
      const leaveType: "CASUAL" | "SICK" | "ANNUAL" | "UNPAID" | "OTHER" =
        requestedType === "CASUAL" || requestedType === "SICK" || requestedType === "ANNUAL" || requestedType === "UNPAID"
          ? requestedType
          : "OTHER";
      const leave = await LeaveRequest.create({ id, userId: actor.id, type: leaveType, startDate, endDate, reason: required(body.reason, "Reason", 1200), status: "PENDING", reviewedBy: null, reviewNote: null, reviewedAt: null });
      const reviewers = await User.find({ status: "ACTIVE", $or: [{ role: { $in: ["SUPER_ADMIN", "HR"] } }, { roleKey: { $in: ["SUPER_ADMIN", "HR"] } }] }).distinct("id");
      await notifyUsers(reviewers, { type: "LEAVE_REQUEST", title: "Leave request submitted", message: `${actor.name} submitted a leave request for ${startDate} to ${endDate}.`, entityType: "LEAVE_REQUEST", entityId: id });
      await audit({ actorUserId: actor.id, action: "LEAVE_REQUEST_CREATED", entityType: "LEAVE_REQUEST", entityId: id, detail: `Submitted ${leave.type} leave from ${startDate} to ${endDate}.` });
      return Response.json({ leave: leave.toObject() }, { status: 201 });
    }
    if (action === "ANNOUNCEMENT") {
      requirePermission(actor, PERMISSIONS.HR_MANAGE);
      const id = randomUUID();
      const publish = body.publish === true;
      const audienceRoles = Array.isArray(body.audienceRoles) ? [...new Set(body.audienceRoles.map((value) => String(value).trim().toUpperCase()).filter(Boolean))] : [];
      if (audienceRoles.length) {
        const validRoleCount = await RoleDefinition.countDocuments({ key: { $in: audienceRoles }, active: true });
        if (validRoleCount !== audienceRoles.length) return Response.json({ error: "One or more announcement audience roles are invalid or inactive." }, { status: 400 });
      }
      const expiresAt = body.expiresAt ? new Date(String(body.expiresAt)) : null;
      if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) return Response.json({ error: "Announcement expiry must be a valid future date and time." }, { status: 400 });
      const announcement = await Announcement.create({ id, title: required(body.title, "Title", 180), body: required(body.body, "Announcement", 5000), audienceRoles, createdBy: actor.id, status: publish ? "PUBLISHED" : "DRAFT", publishedAt: publish ? new Date() : null, expiresAt });
      if (publish) {
        const recipients = await User.find({ status: "ACTIVE", ...(announcement.audienceRoles.length ? { $or: [{ role: { $in: announcement.audienceRoles } }, { roleKey: { $in: announcement.audienceRoles } }] } : {}) }).distinct("id");
        await notifyUsers(recipients, { type: "ANNOUNCEMENT", title: announcement.title, message: announcement.body.slice(0, 300), entityType: "ANNOUNCEMENT", entityId: id });
      }
      await audit({ actorUserId: actor.id, action: "ANNOUNCEMENT_CREATED", entityType: "ANNOUNCEMENT", entityId: id, detail: `Created ${publish ? "published" : "draft"} announcement “${announcement.title}”.` });
      return Response.json({ announcement: announcement.toObject() }, { status: 201 });
    }
    return Response.json({ error: "Unsupported HR action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not create HR record.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "REVIEW_LEAVE").toUpperCase();
    if (action === "CANCEL_LEAVE") {
      const leave = await LeaveRequest.findOne({ id: String(body.id || ""), userId: actor.id, status: "PENDING" });
      if (!leave) return Response.json({ error: "Pending leave request not found." }, { status: 404 });
      leave.status = "CANCELLED";
      await leave.save();
      await audit({ actorUserId: actor.id, action: "LEAVE_REQUEST_CANCELLED", entityType: "LEAVE_REQUEST", entityId: leave.id, detail: `Cancelled ${leave.type} leave from ${leave.startDate} to ${leave.endDate}.` });
      return Response.json({ leave: leave.toObject() });
    }
    if (action === "REVIEW_LEAVE") {
      requirePermission(actor, PERMISSIONS.HR_MANAGE);
      const leave = await LeaveRequest.findOne({ id: String(body.id || ""), status: "PENDING" });
      if (!leave) return Response.json({ error: "Pending leave request not found." }, { status: 404 });
      const scopedIds = await scopedEmployeeIds(actor);
      if (!scopedIds.includes(leave.userId)) return Response.json({ error: "Leave request is outside your authorized HR scope." }, { status: 403 });
      const decision = String(body.status || "").toUpperCase();
      if (!["APPROVED", "REJECTED"].includes(decision)) return Response.json({ error: "Decision must be APPROVED or REJECTED." }, { status: 400 });
      leave.status = decision as "APPROVED" | "REJECTED";
      leave.reviewedBy = actor.id;
      leave.reviewNote = String(body.reviewNote || "").trim().slice(0, 1000) || null;
      leave.reviewedAt = new Date();
      await leave.save();
      await createNotification({ userId: leave.userId, type: "LEAVE_DECISION", title: `Leave request ${decision.toLowerCase()}`, message: leave.reviewNote || `Your leave request was ${decision.toLowerCase()}.`, entityType: "LEAVE_REQUEST", entityId: leave.id });
      await audit({ actorUserId: actor.id, action: `LEAVE_${decision}`, entityType: "LEAVE_REQUEST", entityId: leave.id, detail: `${decision} leave request for ${leave.userId}.` });
      return Response.json({ leave: leave.toObject() });
    }
    if (action === "PUBLISH_ANNOUNCEMENT") {
      requirePermission(actor, PERMISSIONS.HR_MANAGE);
      const announcement = await Announcement.findOne({ id: String(body.id || "") });
      if (!announcement) return Response.json({ error: "Announcement not found." }, { status: 404 });
      if (announcement.expiresAt && announcement.expiresAt <= new Date()) return Response.json({ error: "Expired announcements cannot be published." }, { status: 409 });
      announcement.status = "PUBLISHED";
      announcement.publishedAt = new Date();
      await announcement.save();
      const recipients = await User.find({ status: "ACTIVE", ...(announcement.audienceRoles.length ? { $or: [{ role: { $in: announcement.audienceRoles } }, { roleKey: { $in: announcement.audienceRoles } }] } : {}) }).distinct("id");
      await notifyUsers(recipients, { type: "ANNOUNCEMENT", title: announcement.title, message: announcement.body.slice(0, 300), entityType: "ANNOUNCEMENT", entityId: announcement.id });
      await audit({ actorUserId: actor.id, action: "ANNOUNCEMENT_PUBLISHED", entityType: "ANNOUNCEMENT", entityId: announcement.id, detail: `Published announcement “${announcement.title}” to ${recipients.length} employee(s).` });
      return Response.json({ announcement: announcement.toObject() });
    }
    return Response.json({ error: "Unsupported HR action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not update HR record.");
  }
}

function required(value: unknown, label: string, maximum: number): string { const result = String(value || "").trim(); if (!result) throw new Error(`${label} is required.`); return result.slice(0, maximum); }
function dateValue(value: unknown, label: string): string { const result = String(value || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) throw new Error(`${label} is invalid.`); const parsed = new Date(`${result}T00:00:00.000Z`); if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result) throw new Error(`${label} is invalid.`); return result; }
