import { randomUUID } from "node:crypto";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { Credential, Department, User } from "@/db/models";
import { hashLocalPassword } from "@/lib/local-auth";

type RepairAction = { userId: string; changes: string[] };

function normalizedDepartmentKey(value: unknown): string | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return null;
  if (text.includes("human") || text === "hr") return "HUMAN_RESOURCES";
  if (text.includes("account") || text.includes("finance")) return "ACCOUNTS";
  if (text.includes("sales") || text.includes("marketing") || text.includes("client")) return "SALES_MARKETING";
  if (text.includes("executive") || text.includes("management") || text.includes("admin")) return "MANAGEMENT";
  return null;
}

await connectDatabase();
try {
  const [users, credentials, departments] = await Promise.all([
    User.find({}).lean(),
    Credential.find({}).lean(),
    Department.find({ status: "ACTIVE" }).lean(),
  ]);

  const credentialUserIds = new Set(credentials.map((row) => row.userId));
  const departmentIds = new Set(departments.map((row) => row.id));
  const departmentByKey = new Map(departments.map((row) => [row.key, row.id] as const));
  const actions: RepairAction[] = [];

  for (const user of users) {
    const legacy = user as typeof user & {
      fullName?: string;
      jobTitle?: string;
      accountStatus?: string;
      employmentStatus?: string;
    };
    const changes: Record<string, unknown> = {};
    const labels: string[] = [];

    const stableId = String(user.id ?? "").trim();
    if (!stableId) continue;

    if (!String(user.name ?? "").trim()) {
      changes.name = String(legacy.fullName ?? user.email?.split("@")[0] ?? `Employee ${stableId.slice(-6)}`).trim();
      labels.push("display identity restored");
    }
    if (!String(user.employeeId ?? "").trim()) {
      changes.employeeId = `MIG-${stableId.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase()}`;
      labels.push("employee ID generated");
    }
    if (!String(user.designation ?? "").trim() && legacy.jobTitle) {
      changes.designation = legacy.jobTitle;
      labels.push("designation restored");
    }

    if (user.departmentId && !departmentIds.has(user.departmentId)) {
      const departmentKey = normalizedDepartmentKey(user.department);
      changes.departmentId = departmentKey ? (departmentByKey.get(departmentKey) ?? null) : null;
      labels.push("department link repaired");
    }

    if (!credentialUserIds.has(stableId)) {
      const disabledPassword = `${randomUUID()}-${randomUUID()}`;
      const password = await hashLocalPassword(disabledPassword);
      await Credential.updateOne(
        { userId: stableId },
        { $set: {
          userId: stableId,
          email: String(user.email ?? "").trim().toLowerCase(),
          passwordHash: password.hash,
          passwordSalt: password.salt,
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
          passwordChangedAt: new Date(),
          createdAt: user.createdAt ?? new Date(),
          updatedAt: new Date(),
        } },
        { upsert: true },
      );
      changes.status = "INACTIVE";
      changes.sessionVersion = Number(user.sessionVersion ?? 0) + 1;
      labels.push("non-login legacy account secured and deactivated");
    }

    if (Object.keys(changes).length) {
      await User.updateOne({ id: stableId }, { $set: changes });
      actions.push({ userId: stableId, changes: labels });
    }
  }

  console.log(JSON.stringify({ ok: true, repairedUsers: actions.length, actions }, null, 2));
} finally {
  await disconnectDatabase();
}
