-- Harrington CRM v3.0.0 — Hostinger MySQL/MariaDB schema
-- Database: u750252742_harrington
-- Import through phpMyAdmin only when the Node.js deployment cannot run `npm run db:schema`.
SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS `crm_users` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_credentials` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_clients` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_catalog_requests` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_catalog_issuances` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_catalog_allocations` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_visits` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_activity_logs` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_permission_definitions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_role_definitions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_departments` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_refresh_tokens` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_attendance_sessions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_tracking_sessions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_tracking_consents` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_location_devices` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_location_logs` (
  record_key VARCHAR(191) NOT NULL,
  unique_a VARCHAR(191) NULL,
  unique_b VARCHAR(191) NULL,
  unique_c VARCHAR(191) NULL,
  data JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  employee_id VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.employeeId'))) STORED,
  captured_at VARCHAR(32) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.capturedAt'))) STORED,
  visit_id VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.visitId'))) STORED,
  attendance_session_id VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.attendanceSessionId'))) STORED,
  tracking_session_id VARCHAR(191) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.trackingSessionId'))) STORED,
  source_value VARCHAR(40) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.source'))) STORED,
  PRIMARY KEY (record_key),
  UNIQUE KEY uq_a (unique_a),
  UNIQUE KEY uq_b (unique_b),
  UNIQUE KEY uq_c (unique_c),
  KEY idx_created (created_at),
  KEY idx_updated (updated_at),
  KEY idx_emp_captured (employee_id, captured_at),
  KEY idx_visit (visit_id),
  KEY idx_attendance_captured (attendance_session_id, captured_at),
  KEY idx_tracking_captured (tracking_session_id, captured_at),
  KEY idx_source_captured (source_value, captured_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_location_places` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_conversations` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_conversation_members` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_messages` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_attachments` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_tasks` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_notifications` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_system_settings` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_leave_requests` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `crm_announcements` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS crm_legacy_records (
  collection_name VARCHAR(191) NOT NULL,
  record_key VARCHAR(191) NOT NULL,
  data JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (collection_name, record_key),
  KEY idx_legacy_collection (collection_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crm_migrations (
  migration_key VARCHAR(191) PRIMARY KEY,
  checksum CHAR(64) NULL,
  detail JSON NULL,
  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
