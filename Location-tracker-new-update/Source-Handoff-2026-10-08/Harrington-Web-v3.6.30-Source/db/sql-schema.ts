import { activeConnection } from "@/db/mysql";
import { SQL_MODEL_TABLES } from "@/db/sql-tables";

export async function ensureMySqlSchema(): Promise<void> {
  const db = activeConnection();
  for (const table of Object.values(SQL_MODEL_TABLES)) {
    await db.query(`
      CREATE TABLE IF NOT EXISTS \`${table}\` (
        record_key VARCHAR(191) NOT NULL,
        unique_a VARCHAR(191) NULL,
        unique_b VARCHAR(191) NULL,
        unique_c VARCHAR(191) NULL,
        data JSON NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (record_key),
        UNIQUE KEY uq_a (unique_a),
        UNIQUE KEY uq_b (unique_b),
        UNIQUE KEY uq_c (unique_c),
        KEY idx_created (created_at),
        KEY idx_updated (updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS crm_files (
      id VARCHAR(191) PRIMARY KEY,
      bucket VARCHAR(80) NOT NULL,
      owner_user_id VARCHAR(191) NULL,
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(160) NOT NULL,
      size_bytes BIGINT UNSIGNED NOT NULL,
      sha256 CHAR(64) NOT NULL,
      relative_path VARCHAR(700) NOT NULL,
      metadata JSON NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      UNIQUE KEY uq_bucket_stored (bucket, stored_name),
      KEY idx_files_owner (owner_user_id),
      KEY idx_files_bucket (bucket, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS crm_legacy_records (
      collection_name VARCHAR(191) NOT NULL,
      record_key VARCHAR(191) NOT NULL,
      data JSON NOT NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (collection_name, record_key),
      KEY idx_legacy_collection (collection_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS crm_migrations (
      migration_key VARCHAR(191) PRIMARY KEY,
      checksum CHAR(64) NULL,
      detail JSON NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureCheckpointLocationMigration();
  await db.query("CREATE TABLE IF NOT EXISTS crm_location_logs_archive LIKE crm_location_logs");
  await ensureActivityLogIndexMigration();
  await ensurePerformanceEventIndexMigration();
  await ensureAttendanceIndexMigration();
}

// Attendance and tracking sessions were read with full-table scans: every
// "my attendance" / "today's sessions" request parsed every employee's whole
// history in Node. That grows by roughly 100 rows a day for 50 employees and
// made check-in and the attendance screen slower every week. Index the fields
// those requests filter on.
async function ensureAttendanceIndexMigration(): Promise<void> {
  const db = activeConnection();
  const plan: Array<[string, Array<[string, string]>, Array<[string, string]>]> = [
    ["crm_attendance_sessions", [
      ["employee_id", "VARCHAR(191) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.employeeId')), 191)) STORED"],
      ["status_value", "VARCHAR(20) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')), 20)) STORED"],
      ["date_value", "VARCHAR(10) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.date')), 10)) STORED"],
      // ISO-8601 text sorts chronologically; lets the admin attendance list sort
      // and page in MySQL instead of loading every matching session into Node.
      ["check_in_value", "VARCHAR(32) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.checkInTime')), 32)) STORED"],
    ], [
      ["idx_attendance_employee_date", "(employee_id, date_value)"],
      ["idx_attendance_status", "(status_value)"],
      ["idx_attendance_date", "(date_value)"],
      ["idx_attendance_checkin", "(check_in_value)"],
      ["idx_attendance_employee_checkin", "(employee_id, check_in_value)"],
    ]],
    ["crm_tracking_sessions", [
      ["employee_id", "VARCHAR(191) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.employeeId')), 191)) STORED"],
      ["status_value", "VARCHAR(20) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')), 20)) STORED"],
    ], [
      ["idx_tracking_employee", "(employee_id)"],
      ["idx_tracking_status", "(status_value)"],
    ]],
  ];
  for (const [table, columns, indexes] of plan) {
    const [exists] = await db.query("SHOW TABLES LIKE ?", [table]);
    if ((exists as unknown[]).length === 0) continue;
    const ddlClauses: string[] = [];
    for (const [column, definition] of columns) {
      const [rows] = await db.query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
      if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD COLUMN \`${column}\` ${definition}`);
    }
    for (const [index, definition] of indexes) {
      const [rows] = await db.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [index]);
      if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD INDEX \`${index}\` ${definition}`);
    }
    if (ddlClauses.length) await db.query(`ALTER TABLE \`${table}\` ${ddlClauses.join(", ")}`);
  }
}

async function ensurePerformanceEventIndexMigration(): Promise<void> {
  const db = activeConnection();
  const generatedColumns: Array<[string, string]> = [
    ["employee_id", "VARCHAR(191) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.employeeId')), 191)) STORED"],
    ["kind_value", "VARCHAR(40) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.kind')), 40)) STORED"],
    ["occurred_at_value", "VARCHAR(32) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.occurredAt'))) STORED"],
  ];
  const ddlClauses: string[] = [];
  for (const [column, definition] of generatedColumns) {
    const [rows] = await db.query(`SHOW COLUMNS FROM crm_performance_events LIKE ?`, [column]);
    if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD COLUMN \`${column}\` ${definition}`);
  }
  const indexes: Array<[string, string]> = [
    ["idx_performance_time", "(occurred_at_value)"],
    ["idx_performance_kind_time", "(kind_value, occurred_at_value)"],
    ["idx_performance_employee_time", "(employee_id, occurred_at_value)"],
  ];
  for (const [index, definition] of indexes) {
    const [rows] = await db.query("SHOW INDEX FROM crm_performance_events WHERE Key_name = ?", [index]);
    if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD INDEX \`${index}\` ${definition}`);
  }
  if (ddlClauses.length) await db.query(`ALTER TABLE crm_performance_events ${ddlClauses.join(", ")}`);
}

async function ensureActivityLogIndexMigration(): Promise<void> {
  const db = activeConnection();
  const generatedColumns: Array<[string, string]> = [
    ["actor_user_id", "VARCHAR(191) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.actorUserId')), 191)) STORED"],
    ["action_value", "VARCHAR(100) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.action')), 100)) STORED"],
    ["entity_type_value", "VARCHAR(100) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.entityType')), 100)) STORED"],
    ["entity_id_value", "VARCHAR(191) GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(data, '$.entityId')), 191)) STORED"],
    ["event_created_at", "VARCHAR(32) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.createdAt'))) STORED"],
  ];
  const ddlClauses: string[] = [];
  for (const [column, definition] of generatedColumns) {
    const [rows] = await db.query(`SHOW COLUMNS FROM crm_activity_logs LIKE ?`, [column]);
    if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD COLUMN \`${column}\` ${definition}`);
  }
  const [indexRows] = await db.query("SHOW INDEX FROM crm_activity_logs WHERE Key_name = 'idx_activity_dedupe'");
  if ((indexRows as unknown[]).length === 0) {
    ddlClauses.push("ADD INDEX `idx_activity_dedupe` (actor_user_id, action_value, entity_type_value, entity_id_value, event_created_at)");
  }
  if (ddlClauses.length) await db.query(`ALTER TABLE crm_activity_logs ${ddlClauses.join(", ")}`);
}

async function ensureCheckpointLocationMigration(): Promise<void> {
  const db = activeConnection();
  const [appliedRows] = await db.query("SELECT migration_key FROM crm_migrations WHERE migration_key = 'checkpoint_tracking_v1'");
  const firstApplication = (appliedRows as unknown[]).length === 0;
  const generatedColumns: Array<[string, string]> = [
    ["employee_id", "VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.employeeId'))) STORED"],
    ["captured_at", "VARCHAR(32) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.capturedAt'))) STORED"],
    ["visit_id", "VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.visitId'))) STORED"],
    ["attendance_session_id", "VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.attendanceSessionId'))) STORED"],
    ["tracking_session_id", "VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.trackingSessionId'))) STORED"],
    ["source_value", "VARCHAR(40) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.source'))) STORED"],
  ];
  const indexes: Array<[string, string]> = [
    ["idx_emp_captured", "(employee_id, captured_at)"],
    ["idx_emp_captured_record", "(employee_id, captured_at, record_key)"],
    ["idx_emp_received", "(employee_id, created_at, record_key)"],
    ["idx_visit", "(visit_id)"],
    ["idx_attendance_captured", "(attendance_session_id, captured_at)"],
    ["idx_tracking_captured", "(tracking_session_id, captured_at)"],
    ["idx_source_captured", "(source_value, captured_at)"],
  ];

  // Build one idempotent ALTER instead of rebuilding the high-volume location
  // table once per missing column/index. Existing/partially migrated databases
  // are detected from INFORMATION_SCHEMA-compatible SHOW results first.
  const ddlClauses: string[] = [];
  for (const [column, definition] of generatedColumns) {
    const [rows] = await db.query(`SHOW COLUMNS FROM crm_location_logs LIKE ?`, [column]);
    if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD COLUMN \`${column}\` ${definition}`);
  }
  for (const [index, definition] of indexes) {
    const [rows] = await db.query(`SHOW INDEX FROM crm_location_logs WHERE Key_name = ?`, [index]);
    if ((rows as unknown[]).length === 0) ddlClauses.push(`ADD INDEX \`${index}\` ${definition}`);
  }
  if (ddlClauses.length) {
    await db.query(`ALTER TABLE crm_location_logs ${ddlClauses.join(", ")}`);
  }

  // Normalize legacy evidence exactly once. Re-running this JSON-expression scan
  // at every application start would become increasingly expensive as route
  // history grows. The migration marker is written only after this succeeds.
  if (firstApplication) {
    await db.query(`
      UPDATE crm_location_logs
      SET data = JSON_SET(
        data,
        '$.source', CASE JSON_UNQUOTE(JSON_EXTRACT(data, '$.source'))
          WHEN 'CHECK_IN' THEN 'ATTENDANCE_CHECKIN'
          WHEN 'CHECK_OUT' THEN 'ATTENDANCE_CHECKOUT'
          WHEN 'MESSAGE' THEN 'MANUAL_PING'
          WHEN 'LIVE_TRACKING' THEN 'HEARTBEAT'
          ELSE JSON_UNQUOTE(JSON_EXTRACT(data, '$.source'))
        END,
        '$.verification', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(data, '$.verification')), 'UNVERIFIED'),
        '$.suspicionFlags', COALESCE(JSON_EXTRACT(data, '$.suspicionFlags'), JSON_ARRAY())
      )
      WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.source')) IN ('CHECK_IN','CHECK_OUT','MESSAGE','LIVE_TRACKING')
         OR JSON_EXTRACT(data, '$.verification') IS NULL
    `);
  }
  const [adaptiveRows] = await db.query("SELECT migration_key FROM crm_migrations WHERE migration_key = 'adaptive_tracking_v2'");
  if ((adaptiveRows as unknown[]).length === 0) {
    await db.query(`
      UPDATE crm_system_settings
      SET data = JSON_SET(
        data,
        '$.value', 30,
        '$.description', 'Field tracking sampling interval in seconds; movement thresholds and OS power controls reduce redundant points.'
      )
      WHERE record_key = 'location.tracking_interval_seconds'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(data, '$.value')) AS UNSIGNED) = 300
        AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.description')) = 'Foreground-only opportunistic heartbeat interval; never continuous coverage.'
    `);
    await db.query(
      "INSERT INTO crm_migrations (migration_key, checksum, detail) VALUES ('adaptive_tracking_v2', ?, ?)",
      ["adaptive-tracking-2026-08-25", JSON.stringify({ migratedLegacyDefaultSeconds: 30, preservedCustomizedIntervals: true })],
    );
  }

  if (firstApplication) {
    const [roleRows] = await db.query("SELECT record_key, data FROM crm_role_definitions WHERE record_key IN ('SALES_USER','USER')");
    for (const row of roleRows as Array<{ record_key: string; data: string | { permissions?: string[] } }>) {
      const data = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
      data.permissions = (data.permissions ?? []).filter((permission: string) => !["location.view", "location.live", "location.history"].includes(permission));
      await db.query("UPDATE crm_role_definitions SET data = ? WHERE record_key = ?", [JSON.stringify(data), row.record_key]);
    }
    await db.query(
      "INSERT INTO crm_migrations (migration_key, checksum, detail) VALUES ('checkpoint_tracking_v1', ?, ?)",
      ["checkpoint-tracking-2026-07-28", JSON.stringify({ legacyLocationsRemainUnverified: true, foregroundHeartbeatSeconds: 300, selfLocationAccessRemovedByDefault: true })],
    );
  }
}

// Backward-compatible alias for internal callers.
export const ensureSqlSchema = ensureMySqlSchema;
