export type Api = (
  path: string,
  init?: RequestInit,
) => Promise<{ response: Response; data: Record<string, unknown> }>;

export type Notice = (
  type: "success" | "warning" | "error",
  message: string,
) => void;

export type EnterpriseActor = {
  id: string;
  name: string;
  role: string;
  roleKey?: string;
  permissions: string[];
};

export type ModuleProps = {
  actor: EnterpriseActor;
  api: Api;
  notify: Notice;
};

export type EnterprisePagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export const ENTERPRISE_PERMISSIONS = {
  attendanceView: "attendance.view",
  attendanceCheckin: "attendance.checkin",
  attendanceCheckout: "attendance.checkout",
  reportsExport: "reports.export",
  locationView: "location.view",
  locationHistory: "location.history",
  chatView: "chat.view",
  tasksView: "tasks.view",
  notificationsView: "notifications.view",
  hrView: "hr.view",
  rolesView: "roles.view",
  departmentsView: "departments.view",
  settingsManage: "settings.manage",
  auditView: "audit_logs.view",
} as const;
