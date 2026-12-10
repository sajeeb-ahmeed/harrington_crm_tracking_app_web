export const SQL_MODEL_TABLES = {
  User: "crm_users",
  Credential: "crm_credentials",
  Client: "crm_clients",
  CatalogRequest: "crm_catalog_requests",
  CatalogIssuance: "crm_catalog_issuances",
  CatalogAllocation: "crm_catalog_allocations",
  Visit: "crm_visits",
  ActivityLog: "crm_activity_logs",
  PermissionDefinition: "crm_permission_definitions",
  RoleDefinition: "crm_role_definitions",
  Department: "crm_departments",
  RefreshToken: "crm_refresh_tokens",
  AttendanceSession: "crm_attendance_sessions",
  TrackingSession: "crm_tracking_sessions",
  TrackingConsent: "crm_tracking_consents",
  LocationDevice: "crm_location_devices",
  TrackingIncident: "crm_tracking_incidents",
  LocationLog: "crm_location_logs",
  LocationPlace: "crm_location_places",
  Conversation: "crm_conversations",
  ConversationMember: "crm_conversation_members",
  Message: "crm_messages",
  Attachment: "crm_attachments",
  Task: "crm_tasks",
  Notification: "crm_notifications",
  PushDevice: "crm_push_devices",
  SystemSetting: "crm_system_settings",
  LeaveRequest: "crm_leave_requests",
  Announcement: "crm_announcements",
  PerformanceEvent: "crm_performance_events",
} as const;

export type SqlModelName = keyof typeof SQL_MODEL_TABLES;
export function tableForModel(modelName: string): string {
  const table = (SQL_MODEL_TABLES as Record<string, string>)[modelName];
  if (!table) throw new Error(`Unknown SQL model: ${modelName}`);
  return table;
}
