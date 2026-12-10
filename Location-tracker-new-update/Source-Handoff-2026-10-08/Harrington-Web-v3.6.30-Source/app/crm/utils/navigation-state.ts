import { NAV_ITEMS } from "../constants";
import type { View } from "../types";

export const USER_FILTER_DEFAULTS = { search: "", location: "", role: "ALL", status: "ALL", from: "", to: "" };
export const CLIENT_FILTER_DEFAULTS = { search: "", location: "", catalog: "ALL", owner: "ALL", from: "", to: "" };
export const VISIT_FILTER_DEFAULTS = { search: "", location: "", status: "ALL", user: "ALL", catalog: "ALL", from: "", to: "" };
export const CATALOG_FILTER_DEFAULTS = { search: "", status: "ALL" };
export const FOLLOW_UP_FILTER_DEFAULTS = { search: "", status: "ALL", user: "ALL", from: "", to: "" };

export function getInitialView(): View {
  if (typeof window === "undefined") return "overview";
  const requested = new URL(window.location.href).searchParams.get("view") as View | null;
  return requested && NAV_ITEMS.some((item) => item.id === requested) ? requested : "overview";
}

export function getInitialFilters<T extends Record<string, string>>(targetView: View, defaults: T): T {
  if (typeof window === "undefined" || getInitialView() !== targetView) return { ...defaults };
  const url = new URL(window.location.href);
  return Object.fromEntries(
    Object.entries(defaults).map(([key, value]) => [key, url.searchParams.get(key) ?? value]),
  ) as T;
}
