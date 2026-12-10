import { ENTERPRISE_PERMISSIONS } from "./enterprise/contracts";
import type { View } from "./types";

export type NavItem = {
  id: View;
  label: string;
  short: string;
  group: "Field Operations" | "Communication" | "People" | "Governance";
  permission?: string;
};

export const NAV_ITEMS: NavItem[] = [
  { id: "overview", label: "Dashboard", short: "⌂", group: "Field Operations" },
  { id: "attendance", label: "Attendance", short: "✓", group: "Field Operations", permission: ENTERPRISE_PERMISSIONS.attendanceView },
  { id: "locations", label: "Location", short: "⌖", group: "Field Operations", permission: ENTERPRISE_PERMISSIONS.locationView },
  { id: "tasks", label: "Tasks", short: "□", group: "Field Operations", permission: ENTERPRISE_PERMISSIONS.tasksView },
  { id: "clients", label: "Clients", short: "◇", group: "Field Operations", permission: "clients.view" },
  { id: "visits", label: "Visits", short: "↗", group: "Field Operations", permission: "visits.view" },
  { id: "followups", label: "Follow-ups", short: "↻", group: "Field Operations", permission: "followups.view" },
  { id: "catalogs", label: "Catalog", short: "▤", group: "Field Operations", permission: "catalogs.view" },
  { id: "chat", label: "Messages", short: "✉", group: "Communication", permission: ENTERPRISE_PERMISSIONS.chatView },
  { id: "notifications", label: "Notifications", short: "!", group: "Communication", permission: ENTERPRISE_PERMISSIONS.notificationsView },
  { id: "users", label: "Users", short: "♙", group: "People", permission: "users.view" },
  { id: "hr", label: "People operations", short: "◎", group: "People" },
  { id: "reports", label: "Reports", short: "▥", group: "Governance", permission: "reports.view" },
  { id: "administration", label: "Administration", short: "⚙", group: "Governance" },
  { id: "audit", label: "Audit & security", short: "◉", group: "Governance", permission: ENTERPRISE_PERMISSIONS.auditView },
  { id: "profile", label: "My profile", short: "○", group: "Governance" },
];

export const LOCATIONS = [
  "Gulshan",
  "Banani",
  "Dhanmondi",
  "Uttara",
  "Bashundhara",
  "Tejgaon",
  "Mohakhali",
] as const;

export const CLIENT_TYPES = ["Potential", "Non Potential"] as const;
export const BUSINESS_TYPES = [
  "Real Estate Developer",
  "Architecture & Design",
  "Interior Design",
  "Construction Contractor",
  "Dealer / Retailer",
  "Hospitality",
  "Corporate / Procurement",
  "Homeowner",
  "Architect",
  "Architecture Firm",
  "Architecture & Interior Design",
  "Interior Designer",
  "Developer",
  "Other",
] as const;

export function normalizedClientType(
  value?: string | null,
): (typeof CLIENT_TYPES)[number] {
  return value?.trim().toLowerCase().replace(/[ _-]+/g, "-") === "non-potential"
    ? "Non Potential"
    : "Potential";
}
