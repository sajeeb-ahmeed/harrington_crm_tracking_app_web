import type { RowDataPacket } from "mysql2/promise";
import { activeConnection } from "@/db/mysql";
import type { LocationLogRecord } from "@/db/models";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

type LocationFilter = {
  employeeId?: string | { $in?: string[] };
  capturedAt?: { $gte?: Date; $gt?: Date; $lte?: Date; $lt?: Date };
  attendanceSessionId?: string;
  trackingSessionId?: string;
  visitId?: string;
  source?: string;
};

type DataRow = RowDataPacket & { data: string | Record<string, unknown> };

function revive(value: unknown): unknown {
  if (typeof value === "string" && DATE_PATTERN.test(value)) return new Date(value);
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, revive(item)]));
  }
  return value;
}

function parseLocation(row: DataRow): LocationLogRecord {
  const raw = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
  return revive(raw) as LocationLogRecord;
}

function whereFor(filter: LocationFilter) {
  const clauses: string[] = [];
  const params: string[] = [];
  if (typeof filter.employeeId === "string") {
    clauses.push("employee_id = ?");
    params.push(filter.employeeId);
  } else if (filter.employeeId?.$in?.length) {
    clauses.push(`employee_id IN (${filter.employeeId.$in.map(() => "?").join(",")})`);
    params.push(...filter.employeeId.$in);
  }
  const captured = filter.capturedAt;
  if (captured?.$gte) { clauses.push("captured_at >= ?"); params.push(captured.$gte.toISOString()); }
  if (captured?.$gt) { clauses.push("captured_at > ?"); params.push(captured.$gt.toISOString()); }
  if (captured?.$lte) { clauses.push("captured_at <= ?"); params.push(captured.$lte.toISOString()); }
  if (captured?.$lt) { clauses.push("captured_at < ?"); params.push(captured.$lt.toISOString()); }
  if (filter.attendanceSessionId) { clauses.push("attendance_session_id = ?"); params.push(filter.attendanceSessionId); }
  if (filter.trackingSessionId) { clauses.push("tracking_session_id = ?"); params.push(filter.trackingSessionId); }
  if (filter.visitId) { clauses.push("visit_id = ?"); params.push(filter.visitId); }
  if (filter.source) { clauses.push("source_value = ?"); params.push(filter.source); }
  return { sql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "", params };
}

export async function countDistinctLocatedEmployees(employeeIds: string[], since?: Date): Promise<number> {
  if (!employeeIds.length) return 0;
  const placeholders = employeeIds.map(() => "?").join(",");
  const params: string[] = [...employeeIds];
  let sinceClause = "";
  if (since) {
    sinceClause = " AND captured_at >= ?";
    params.push(since.toISOString());
  }
  const [rows] = await activeConnection().execute<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT employee_id) AS total FROM crm_location_logs WHERE employee_id IN (${placeholders})${sinceClause}`,
    params,
  );
  return Number(rows[0]?.total ?? 0);
}

export async function countLocationRows(filter: LocationFilter): Promise<number> {
  const where = whereFor(filter);
  const [rows] = await activeConnection().execute<RowDataPacket[]>(
    `SELECT SUM(total) AS total FROM (
       SELECT COUNT(*) AS total FROM crm_location_logs${where.sql}
       UNION ALL
       SELECT COUNT(*) AS total FROM crm_location_logs_archive${where.sql}
     ) AS location_counts`,
    [...where.params, ...where.params],
  );
  return Number(rows[0]?.total ?? 0);
}

export async function locationRows(
  filter: LocationFilter,
  options: { order?: "asc" | "desc"; limit?: number; offset?: number } = {},
): Promise<LocationLogRecord[]> {
  const where = whereFor(filter);
  const order = options.order === "desc" ? "DESC" : "ASC";
  let paging = "";
  if (options.limit != null) {
    // mysql2/MySQL 8 can reject a server-prepared LIMIT placeholder with
    // ER_WRONG_ARGUMENTS ("Incorrect arguments to mysqld_stmt_execute").
    // These values are reduced to finite non-negative integers before they are
    // interpolated, while every user/filter value remains parameterized.
    const limit = Number.isFinite(options.limit)
      ? Math.max(0, Math.floor(options.limit))
      : 0;
    paging = ` LIMIT ${limit}`;
    if (options.offset != null) {
      const offset = Number.isFinite(options.offset)
        ? Math.max(0, Math.floor(options.offset))
        : 0;
      paging += ` OFFSET ${offset}`;
    }
  }
  const [rows] = await activeConnection().execute<DataRow[]>(
    `SELECT data FROM (
       SELECT data, captured_at, record_key FROM crm_location_logs${where.sql}
       UNION ALL
       SELECT data, captured_at, record_key FROM crm_location_logs_archive${where.sql}
     ) AS location_history ORDER BY captured_at ${order}, record_key ${order}${paging}`,
    [...where.params, ...where.params],
  );
  return rows.map(parseLocation);
}

export async function latestLocationForEmployee(employeeId: string): Promise<LocationLogRecord | null> {
  return (await locationRows({ employeeId }, { order: "desc", limit: 1 }))[0] ?? null;
}

export async function latestLocationsForEmployees(employeeIds: string[]): Promise<Array<{ _id: string; location: LocationLogRecord }>> {
  const unique = [...new Set(employeeIds.filter(Boolean))];
  if (!unique.length) return [];
  // One indexed "newest row" lookup per employee (idx_emp_captured_record).
  // The previous correlated subquery re-ran that lookup for every stored
  // point, so the admin live map took ~35 s with 35k points and kept getting
  // slower as location history grew.
  const results: Array<{ _id: string; location: LocationLogRecord }> = [];
  for (let offset = 0; offset < unique.length; offset += 100) {
    const chunk = unique.slice(offset, offset + 100);
    const sql = chunk.map(() => `(SELECT employee_id, data
       FROM crm_location_logs
       WHERE employee_id = ?
       ORDER BY captured_at DESC, record_key DESC
       LIMIT 1)`).join(" UNION ALL ");
    const [rows] = await activeConnection().execute<Array<DataRow & { employee_id: string }>>(sql, chunk);
    for (const row of rows) results.push({ _id: String(row.employee_id), location: parseLocation(row) });
  }
  return results;
}

export async function recentLocationRowsForEmployees(employeeIds: string[], receivedAfter: Date, maximumRows = 1_000): Promise<LocationLogRecord[]> {
  if (!employeeIds.length) return [];
  const placeholders = employeeIds.map(() => "?").join(",");
  const limit = Number.isFinite(maximumRows) ? Math.max(1, Math.min(2_000, Math.floor(maximumRows))) : 1_000;
  const [rows] = await activeConnection().execute<DataRow[]>(
    `SELECT data
     FROM crm_location_logs
     WHERE employee_id IN (${placeholders}) AND created_at > ?
     ORDER BY created_at ASC, record_key ASC
     LIMIT ${limit}`,
    [...employeeIds, receivedAfter.toISOString()],
  );
  return rows.map(parseLocation);
}

export async function existingLocationClientPointIds(employeeId: string, clientPointIds: string[]): Promise<Set<string>> {
  if (!clientPointIds.length) return new Set();
  const uniqueKeys = clientPointIds.map((id) => `${employeeId}:${id}`.slice(0, 191));
  const placeholders = uniqueKeys.map(() => "?").join(",");
  const [rows] = await activeConnection().execute<RowDataPacket[]>(
    `SELECT unique_a FROM crm_location_logs WHERE unique_a IN (${placeholders})`,
    uniqueKeys,
  );
  const prefix = `${employeeId}:`;
  return new Set(rows.map((row: RowDataPacket) => String(row.unique_a || "")).filter((value: string) => value.startsWith(prefix)).map((value: string) => value.slice(prefix.length)));
}
