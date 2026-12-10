import * as SQLite from "expo-sqlite";

export const database = SQLite.openDatabaseSync("harrington-field.db");

database.execSync(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS location_recovery_sessions (
    tracking_session_id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_point_id TEXT NOT NULL,
    tracking_session_id TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL NOT NULL,
    captured_at TEXT NOT NULL,
    position_source TEXT NOT NULL,
    foreground INTEGER NOT NULL DEFAULT 0,
    speed_mps REAL,
    heading_degrees REAL,
    place_label TEXT,
    sequence_no INTEGER,
    is_mocked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_pending_session_capture
    ON pending_points (tracking_session_id, captured_at, id);

  CREATE TABLE IF NOT EXISTS delivered_points (
    client_point_id TEXT PRIMARY KEY,
    tracking_session_id TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL NOT NULL,
    captured_at TEXT NOT NULL,
    position_source TEXT NOT NULL,
    foreground INTEGER NOT NULL DEFAULT 0,
    speed_mps REAL,
    heading_degrees REAL,
    place_label TEXT,
    sequence_no INTEGER NOT NULL,
    is_mocked INTEGER NOT NULL DEFAULT 0,
    acknowledged_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_delivered_session_sequence
    ON delivered_points (tracking_session_id, sequence_no);

  CREATE TABLE IF NOT EXISTS compliance_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    details_json TEXT
  );

  CREATE TABLE IF NOT EXISTS tracking_runtime (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    tracking_session_id TEXT,
    policy_tracking INTEGER NOT NULL DEFAULT 0,
    last_captured_at TEXT,
    last_sequence_number INTEGER,
    last_ack_sequence INTEGER,
    missing_sequence_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_attendance_actions (
    id TEXT PRIMARY KEY,
    action TEXT NOT NULL CHECK (action = 'CHECK_OUT'),
    employee_id TEXT,
    attendance_session_id TEXT NOT NULL,
    tracking_session_id TEXT,
    device_id TEXT NOT NULL,
    location_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_mutations (
    id TEXT PRIMARY KEY,
    mutation_kind TEXT NOT NULL,
    request_path TEXT NOT NULL,
    request_method TEXT NOT NULL,
    body_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_pending_mutations_created
    ON pending_mutations (created_at, id);

  CREATE TABLE IF NOT EXISTS tracking_sequence (
    tracking_session_id TEXT PRIMARY KEY,
    next_sequence INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_cache (
    cache_key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS performance_events (
    id TEXT PRIMARY KEY,
    event_kind TEXT NOT NULL,
    event_name TEXT NOT NULL,
    duration_ms INTEGER,
    status_code INTEGER,
    success INTEGER NOT NULL DEFAULT 1,
    detail TEXT,
    metadata_json TEXT,
    occurred_at TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_performance_events_time
    ON performance_events (occurred_at, id);
`);

const pendingColumns = new Set(
  database.getAllSync<{ name: string }>("PRAGMA table_info(pending_points)").map((column) => column.name),
);
if (!pendingColumns.has("client_point_id")) database.execSync("ALTER TABLE pending_points ADD COLUMN client_point_id TEXT");
if (!pendingColumns.has("speed_mps")) database.execSync("ALTER TABLE pending_points ADD COLUMN speed_mps REAL");
if (!pendingColumns.has("heading_degrees")) database.execSync("ALTER TABLE pending_points ADD COLUMN heading_degrees REAL");
if (!pendingColumns.has("place_label")) database.execSync("ALTER TABLE pending_points ADD COLUMN place_label TEXT");
if (!pendingColumns.has("sequence_no")) database.execSync("ALTER TABLE pending_points ADD COLUMN sequence_no INTEGER");
if (!pendingColumns.has("is_mocked")) database.execSync("ALTER TABLE pending_points ADD COLUMN is_mocked INTEGER NOT NULL DEFAULT 0");

const pendingAttendanceColumns = new Set(
  database.getAllSync<{ name: string }>("PRAGMA table_info(pending_attendance_actions)").map((column) => column.name),
);
if (!pendingAttendanceColumns.has("employee_id")) database.execSync("ALTER TABLE pending_attendance_actions ADD COLUMN employee_id TEXT");

const runtimeColumns = new Set(
  database.getAllSync<{ name: string }>("PRAGMA table_info(tracking_runtime)").map((column) => column.name),
);
if (!runtimeColumns.has("last_captured_at")) database.execSync("ALTER TABLE tracking_runtime ADD COLUMN last_captured_at TEXT");
if (!runtimeColumns.has("last_sequence_number")) database.execSync("ALTER TABLE tracking_runtime ADD COLUMN last_sequence_number INTEGER");
if (!runtimeColumns.has("last_ack_sequence")) database.execSync("ALTER TABLE tracking_runtime ADD COLUMN last_ack_sequence INTEGER");
if (!runtimeColumns.has("missing_sequence_count")) database.execSync("ALTER TABLE tracking_runtime ADD COLUMN missing_sequence_count INTEGER NOT NULL DEFAULT 0");
