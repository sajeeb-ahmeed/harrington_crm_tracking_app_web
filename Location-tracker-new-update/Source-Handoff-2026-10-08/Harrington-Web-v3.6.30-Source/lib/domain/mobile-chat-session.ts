export function requiresActiveMobileChatSession(platform: string | null, role: string): boolean {
  if (String(platform || "").toLowerCase() !== "native") return false;
  return ["SALES_USER", "SALES_MANAGER", "USER"].includes(String(role || "").toUpperCase());
}
