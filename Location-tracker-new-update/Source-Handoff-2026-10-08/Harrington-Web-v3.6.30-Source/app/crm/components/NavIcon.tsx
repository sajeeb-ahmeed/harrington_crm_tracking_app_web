"use client";

import {
  Bell,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CalendarCheck2,
  ClipboardCheck,
  FileChartColumn,
  Gauge,
  History,
  MapPinned,
  MessageSquareText,
  RefreshCcw,
  Settings2,
  ShieldCheck,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { ComponentType } from "react";
import type { View } from "../types";

const icons: Record<View, ComponentType<{ size?: number; strokeWidth?: number }>> = {
  overview: Gauge,
  attendance: ClipboardCheck,
  locations: MapPinned,
  tasks: BriefcaseBusiness,
  clients: Building2,
  visits: CalendarCheck2,
  followups: RefreshCcw,
  catalogs: BookOpen,
  chat: MessageSquareText,
  notifications: Bell,
  users: UsersRound,
  hr: UserRound,
  reports: FileChartColumn,
  administration: Settings2,
  audit: ShieldCheck,
  profile: History,
};

export function NavIcon({ view, size = 18 }: { view: View; size?: number }) {
  const Icon = icons[view];
  return <Icon size={size} strokeWidth={1.9} aria-hidden="true" />;
}
