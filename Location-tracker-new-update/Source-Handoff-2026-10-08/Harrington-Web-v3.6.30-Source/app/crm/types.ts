export type Role = "SUPER_ADMIN" | "ADMIN" | "SALES_USER" | "HR" | "SALES_MANAGER" | "ACCOUNTS";
export type View = "overview" | "users" | "attendance" | "locations" | "chat" | "tasks" | "clients" | "visits" | "followups" | "catalogs" | "reports" | "notifications" | "hr" | "administration" | "audit" | "profile";

export type Actor = {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  territory: string;
  designation: string;
  department: string;
  about: string;
  bio: string;
  role: Role;
  storedRole?: string;
  roleKey?: string;
  managerUserId?: string | null;
  departmentId?: string | null;
  permissions: string[];
  status: string;
  photoKey: string | null;
  isLocal: boolean;
};

export type Dashboard = {
  actor: Actor;
  generatedAt: string;
  businessTimeZone: string;
  stats: {
    activeUsers: number;
    superAdminUsers: number;
    adminUsers: number;
    salesUsers: number;
    clients: number;
    visitsMonth: number;
    plannedVisits: number;
    completedVisits: number;
    catalogsIssued: number;
    blockedRequests: number;
    followUpsDue: number;
    overdueFollowUps: number;
    operationalIssues: number;
    profileCompletion: number;
    activeAttendance: number;
    overdueTasks: number;
    unreadNotifications: number;
    trackedEmployees: number;
    pendingLeave: number;
  };
  trend: { day: string; count: number; completed: number; planned: number }[];
  activities: Activity[];
  attention: CatalogRecord[];
  overdueTaskAttention: {
    id: string;
    title: string;
    status: string;
    priority: string;
    progress: number;
    dueDate: string | null;
  }[];
  team: TeamMember[];
  upcoming: Visit[];
};

export type UserRecord = {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  territory: string;
  manager: string | null;
  designation: string;
  department: string;
  about: string;
  bio: string;
  role: Role;
  roleKey?: string;
  managerUserId?: string | null;
  departmentId?: string | null;
  status: string;
  photoKey: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  clients: number;
  visitsMonth: number;
};

export type RoleOption = { key: string; name: string; description: string; permissions: string[]; isSystem: boolean };
export type DepartmentOption = { id: string; key: string; name: string; description: string; managerUserId: string | null; status: string };

export type ClientRecord = {
  id: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  location: string;
  address: string;
  businessType: string;
  clientType: string;
  contactDesignation: string;
  website: string;
  notes: string;
  ownerUserId: string;
  latitude?: number | null;
  longitude?: number | null;
  geofenceRadiusMeters?: number;
  ownerName: string;
  status: string;
  createdAt: string;
  catalogCode: string | null;
  catalogIssuedAt: string | null;
  lastVisit: string | null;
  visitCount: number;
};

export type Visit = {
  id: string;
  visitDate: string;
  title: string;
  purpose: string;
  outcome: string;
  products: string;
  notes: string;
  visitedWithCatalog: boolean;
  catalogAction: "NONE" | "PRESENTED" | "DISTRIBUTED";
  catalogType: string | null;
  catalogCode: string | null;
  catalogReceiver: string | null;
  catalogDistributionNote: string | null;
  catalogDistributedAt: string | null;
  clientCurrentCatalogCode?: string | null;
  client?: {
    businessName: string;
    contactName: string;
    contactDesignation: string;
    email: string;
    phone: string;
    location: string;
    address: string;
    businessType: string;
    clientType: string;
    website: string;
    ownerUserId: string;
    status: string;
    currentCatalogCode: string | null;
  } | null;
  nextAction: string | null;
  followUpDate: string | null;
  followUpStatus: string | null;
  followUpCompletedAt?: string | null;
  followUpCompletionNote?: string | null;
  status: string;
  startedAt?: string | null;
  endedAt?: string | null;
  dwellMinutes?: number | null;
  progress?: number;
  location: string;
  createdAt?: string;
  updatedAt?: string;
  clientId: string;
  clientName: string;
  userId: string;
  userName: string;
};

export type CatalogRecord = {
  id: string;
  reference: string;
  catalogType?: string;
  purpose?: string;
  status: string;
  duplicateReason?: string | null;
  reason?: string | null;
  resolutionNote?: string | null;
  createdAt: string;
  clientId?: string;
  clientName: string;
  location?: string;
  requestedBy: string;
  catalogCode?: string | null;
  visitId?: string | null;
  distributionSource?: "LEGACY_APPLICATION" | "CLIENT_VISIT";
  receiverName?: string | null;
  distributionNote?: string | null;
  isReplacement?: number;
};

export type Activity = {
  id: string;
  action: string;
  detail: string;
  createdAt: string;
  actorName: string;
  actorRole: Role;
};

export type TeamMember = {
  id: string;
  name: string;
  role: Role;
  photoKey: string | null;
  location: string;
  visits: number;
  clients: number;
  followUps: number;
};


export type FollowUpRecord = {
  id: string;
  clientId: string;
  clientName: string;
  userId: string;
  userName: string;
  userRole: Role;
  action: string;
  dueDate: string;
  status: string;
  overdue: boolean;
  purpose: string;
  outcome: string;
  notes: string;
  location: string;
  products: string;
  visitDate: string;
  completionNote: string | null;
  completedAt: string | null;
};

export type ProfileRecord = Actor & {
  manager: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  stats: { clients: number; visits: number; followUps: number; catalogs: number };
};

export type UserDetails = {
  user: Omit<UserRecord, "clients" | "visitsMonth">;
  stats: { clients: number; visits: number; completedVisits: number; plannedVisits: number; openFollowUps: number; overdueFollowUps: number; catalogs: number; attendanceSessions?: number; locationPoints?: number; openTasks?: number; pendingLeave?: number; conversations?: number };
  clients: { id: string; businessName: string; contactName: string; contactDesignation: string; phone: string; email: string; location: string; address: string; businessType: string; clientType: string; website: string; notes: string; status: string; catalogCode: string | null; createdAt: string }[];
  visits: Visit[];
  followUps: FollowUpRecord[];
  catalogs: { id: string; reference: string; clientName: string; catalogType: string; purpose: string; status: string; createdAt: string; resolutionNote: string | null; visitId: string | null; distributionSource: "LEGACY_APPLICATION" | "CLIENT_VISIT"; catalogCode: string | null }[];
  attendance: { id: string; date: string; checkInTime: string; checkOutTime: string | null; status: string; workingDurationMinutes: number; checkInLocation: { accuracy: number }; checkOutLocation?: { accuracy: number } | null }[];
  locations: { id: string; source: string; latitude: number; longitude: number; accuracy: number; capturedAt: string }[];
  tasks: { id: string; title: string; description: string; status: string; priority: string; progress: number; dueDate: string | null; assignedTo: string[]; assignedBy: string; createdAt: string }[];
  leaveRequests: { id: string; type: string; startDate: string; endDate: string; reason: string; status: string; reviewNote?: string | null; createdAt: string }[];
  conversations: { id: string; type: string; name: string; lastMessageAt: string | null; joinedAt: string | null; isActive: boolean }[];
  activity: { id: string; action: string; detail: string; createdAt: string }[];
};

export type ReportVisit = Visit & { month: number; userRole: Role; progress: number };

export type ReportMonth = {
  month: number;
  label: string;
  total: number;
  completed: number;
  planned: number;
  followUp: number;
  cancelled: number;
  completionRate: number;
  representatives: { userId: string; name: string; total: number; completed: number; planned: number; followUp: number; cancelled: number; completionRate: number }[];
  visits: ReportVisit[];
};

export type ReportDay = {
  date: string;
  day: number;
  weekday: string;
  isToday: boolean;
  isFuture: boolean;
  total: number;
  completed: number;
  planned: number;
  followUp: number;
  cancelled: number;
  completionRate: number;
  visits: ReportVisit[];
};

export type ReportData = {
  year: number;
  generatedAt: string;
  totals: { visits: number; completed: number; planned: number; followUp: number; cancelled: number; completionRate: number; clients: number; catalogsIssued: number; duplicateControls: number; catalogVisits: number; catalogDistributions: number };
  months: ReportMonth[];
  visits: ReportVisit[];
};

export type VerificationData = {
  generatedAt: string;
  database: string;
  overall: "PASS" | "WARN" | "FAIL";
  counts: Record<string, number>;
  checks: { key: string; label: string; status: "PASS" | "WARN" | "FAIL"; count: number; detail: string }[];
  indexes: { collection: string; indexes: number }[];
  repaired?: { visitTitles: number; followUpStates: number; catalogVisitStates: number; clientBusinessTypes: number; catalogSources: number };
};



export type ClientDetails = {
  client: ClientRecord & { updatedAt: string };
  stats: { visits: number; completedVisits: number; openFollowUps: number; catalogRequests: number; activeCatalog: string | null };
  visits: Visit[];
  catalogs: { id: string; reference: string; catalogType: string; purpose: string; status: string; duplicateReason: string | null; resolutionNote: string | null; createdAt: string; resolvedAt: string | null; requestedBy: string; visitId: string | null; distributionSource: "LEGACY_APPLICATION" | "CLIENT_VISIT"; catalogCode: string | null; issuanceStatus: string | null; issuedAt: string | null; isReplacement: boolean }[];
  activity: { id: string; action: string; detail: string; actorName: string; createdAt: string }[];
};

export type CatalogDetails = {
  request: { id: string; reference: string; catalogType: string; purpose: string; status: string; duplicateReason: string | null; resolutionNote: string | null; createdAt: string; updatedAt: string; resolvedAt: string | null; visitId: string | null; distributionSource: "LEGACY_APPLICATION" | "CLIENT_VISIT" };
  client: { id: string; businessName: string; contactName: string; contactDesignation: string; email: string; phone: string; location: string; address: string; businessType: string; clientType: string; website: string; status: string } | null;
  requester: { id: string; name: string; role: Role; employeeId: string; territory: string } | null;
  allocation: { catalogCode: string; currentIssuanceId: string; allocatedAt: string; updatedAt: string } | null;
  issuances: { id: string; catalogCode: string; status: string; isReplacement: boolean; replacementReason: string | null; visitId: string | null; receiverName: string | null; distributionNote: string | null; issuedBy: string; issuedAt: string }[];
  relatedVisits: { id: string; visitDate: string; title: string; purpose: string; outcome: string; status: string; visitedWithCatalog: boolean; catalogAction: string; catalogCode: string | null; userName: string }[];
  activity: { id: string; action: string; detail: string; actorName: string; createdAt: string }[];
};

export type Toast = { type: "success" | "error" | "warning"; message: string } | null;
export type ConfirmDialogState = { title: string; message: string; confirmLabel?: string; tone?: "default" | "danger"; resolve: (confirmed: boolean) => void } | null;
export type ActionDialogField = { name: string; label: string; type?: "text" | "password" | "date" | "textarea"; defaultValue?: string; placeholder?: string; required?: boolean; minLength?: number };
export type ActionDialogState = { title: string; message: string; submitLabel: string; tone?: "default" | "danger"; fields: ActionDialogField[]; resolve: (values: Record<string, string> | null) => void } | null;
