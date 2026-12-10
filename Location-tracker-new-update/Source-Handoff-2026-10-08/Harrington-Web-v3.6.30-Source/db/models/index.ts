import { sqlModel } from "@/db/sql-model";
import { enterpriseModels } from "./enterprise";

export type AppRole = "SUPER_ADMIN" | "ADMIN" | "USER" | "SALES_USER" | "HR" | "SALES_MANAGER" | "ACCOUNTS";
export type UserStatus = "ACTIVE" | "PENDING" | "INACTIVE";

export interface UserRecord {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  normalizedPhone?: string;
  location: string;
  territory: string;
  manager: string | null;
  designation: string;
  department: string;
  about: string;
  bio: string;
  role: AppRole;
  roleKey?: string;
  managerUserId?: string | null;
  departmentId?: string | null;
  permissionAllow?: string[];
  permissionDeny?: string[];
  status: UserStatus;
  photoKey: string | null;
  lastActiveAt: Date | null;
  sessionInvalidBefore?: Date | null;
  sessionVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CredentialRecord {
  userId: string;
  email: string;
  passwordHash: string;
  passwordSalt: string;
  failedLoginCount?: number;
  lockedUntil?: Date | null;
  lastFailedLoginAt?: Date | null;
  passwordChangedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClientRecord {
  id: string;
  businessName: string;
  normalizedName: string;
  contactName: string;
  email: string;
  normalizedEmail: string;
  phone: string;
  normalizedPhone: string;
  location: string;
  address: string;
  businessType: string;
  clientType: string;
  contactDesignation: string;
  website: string;
  notes: string;
  ownerUserId: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusMeters: number;
  coordinatesSetAt: Date | null;
  coordinatesSetBy: string | null;
  status: "ACTIVE" | "INACTIVE";
  createdAt: Date;
  updatedAt: Date;
}

export type CatalogRequestStatus =
  | "ISSUED"
  | "BLOCKED"
  | "HOLD"
  | "CONFIRMED_DUPLICATE"
  | "REJECTED"
  | "REPLACEMENT_ISSUED"
  | "CANCELLED";

export interface CatalogRequestRecord {
  id: string;
  reference: string;
  clientId: string;
  requestedBy: string;
  visitId: string | null;
  distributionSource: "LEGACY_APPLICATION" | "CLIENT_VISIT";
  catalogType: string;
  purpose: string;
  status: CatalogRequestStatus;
  duplicateReason: string | null;
  resolutionNote: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CatalogIssuanceRecord {
  id: string;
  clientId: string;
  requestId: string;
  visitId: string | null;
  catalogCode: string;
  issuedBy: string;
  isReplacement: boolean;
  replacementReason: string | null;
  receiverName: string | null;
  distributionNote: string | null;
  status: "ACTIVE" | "REPLACED" | "REVOKED";
  issuedAt: Date;
}

export interface CatalogAllocationRecord {
  clientId: string;
  currentIssuanceId: string;
  catalogCode: string;
  sourceVisitId: string | null;
  allocatedAt: Date;
  updatedAt: Date;
}

export interface VisitRecord {
  id: string;
  clientId: string;
  userId: string;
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
  catalogDistributedAt: Date | null;
  nextAction: string | null;
  followUpDate: string | null;
  followUpStatus: "OPEN" | "COMPLETED" | "CANCELLED" | null;
  followUpCompletedAt: Date | null;
  followUpCompletionNote: string | null;
  status: "PLANNED" | "IN_PROGRESS" | "FOLLOW_UP" | "COMPLETED" | "CANCELLED";
  startedAt: Date | null;
  endedAt: Date | null;
  dwellMinutes: number | null;
  location: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ActivityLogRecord {
  id: string;
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}


export const User = sqlModel<UserRecord>({
  name: "User", key: (row) => row.id,
  unique: [
    (row) => row.employeeId?.toUpperCase(),
    (row) => row.email?.toLowerCase(),
    (row) => row.status === "INACTIVE" ? null : row.normalizedPhone,
  ],
  defaults: () => ({ manager: null, designation: "", department: "", about: "", bio: "", role: "USER", status: "ACTIVE", photoKey: null, lastActiveAt: null, sessionInvalidBefore: null, sessionVersion: 0, permissionAllow: [], permissionDeny: [] }),
});
export const Credential = sqlModel<CredentialRecord>({
  name: "Credential", key: (row) => row.userId,
  unique: [(row) => row.email?.toLowerCase()],
  defaults: () => ({ failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: new Date() }),
});
export const Client = sqlModel<ClientRecord>({
  name: "Client", key: (row) => row.id,
  unique: [(row) => row.normalizedName, (row) => row.normalizedEmail, (row) => row.normalizedPhone],
  defaults: () => ({ businessType: "", contactDesignation: "", website: "", notes: "", latitude: null, longitude: null, geofenceRadiusMeters: 150, coordinatesSetAt: null, coordinatesSetBy: null, status: "ACTIVE" }),
});
export const CatalogRequest = sqlModel<CatalogRequestRecord>({
  name: "CatalogRequest", key: (row) => row.id,
  unique: [(row) => row.reference],
  defaults: () => ({ visitId: null, distributionSource: "LEGACY_APPLICATION", duplicateReason: null, resolutionNote: null, resolvedAt: null }),
});
export const CatalogIssuance = sqlModel<CatalogIssuanceRecord>({
  name: "CatalogIssuance", key: (row) => row.id,
  unique: [(row) => row.catalogCode], timestamps: false,
  defaults: () => ({ visitId: null, isReplacement: false, replacementReason: null, receiverName: null, distributionNote: null, status: "ACTIVE", issuedAt: new Date() }),
});
export const CatalogAllocation = sqlModel<CatalogAllocationRecord>({
  name: "CatalogAllocation", key: (row) => row.clientId,
  unique: [(row) => row.currentIssuanceId], timestamps: false,
  defaults: () => ({ sourceVisitId: null, allocatedAt: new Date(), updatedAt: new Date() }),
});
export const Visit = sqlModel<VisitRecord>({
  name: "Visit", key: (row) => row.id,
  unique: [(row) => row.status === "IN_PROGRESS" && row.userId ? row.userId : null],
  defaults: () => ({ title: "", notes: "", visitedWithCatalog: false, catalogAction: "NONE", catalogType: null, catalogCode: null, catalogReceiver: null, catalogDistributionNote: null, catalogDistributedAt: null, nextAction: null, followUpDate: null, followUpStatus: null, followUpCompletedAt: null, followUpCompletionNote: null, startedAt: null, endedAt: null, dwellMinutes: null }),
});
export const ActivityLog = sqlModel<ActivityLogRecord>({
  name: "ActivityLog", key: (row) => row.id,
  defaults: () => ({ ip: null, userAgent: null, metadata: null }),
});

export * from "./enterprise";
export const allModels = [User, Credential, Client, CatalogRequest, CatalogIssuance, CatalogAllocation, Visit, ActivityLog, ...enterpriseModels];
