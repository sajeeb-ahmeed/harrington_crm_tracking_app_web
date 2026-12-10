"use client";

import { Bell } from "lucide-react";
import type { Actor, Dashboard, View } from "../../types";
import { NAV_ITEMS } from "../../constants";
import { Avatar, BackButton } from "../primitives";
import { firstName, relativeTime } from "../../utils/formatters";

export function AppTopbar({
  actor,
  dashboard,
  view,
  pageTitle,
  mobileMenuOpen,
  lastRefresh,
  loading,
  onToggleMenu,
  onBack,
  onRefresh,
  onOpenCommand,
  onSignOut,
  onNavigate,
}: {
  actor: Actor;
  dashboard: Dashboard;
  view: View;
  pageTitle: string;
  mobileMenuOpen: boolean;
  lastRefresh: string | null;
  loading: boolean;
  onToggleMenu: () => void;
  onBack: () => void;
  onRefresh: () => void;
  onOpenCommand: () => void;
  onSignOut: () => void;
  onNavigate: (view: View) => void;
}) {
  const currentGroup =
    NAV_ITEMS.find((item) => item.id === view)?.group ?? "Field Operations";
  return (
    <header className="topbar">
      <div className="topbar-leading">
        <button
          className="mobile-menu-button"
          type="button"
          aria-label="Open navigation"
          aria-expanded={mobileMenuOpen}
          onClick={onToggleMenu}
        >
          <span />
          <span />
          <span />
        </button>
        {view !== "overview" && <BackButton onClick={onBack} label="Back" />}
        <div className="topbar-title">
          <p className="breadcrumb">{currentGroup} / {pageTitle}</p>
          <h1 title={pageTitle}>{pageTitle}</h1>
        </div>
      </div>

      <div className="top-actions">
        <button className="command-trigger" type="button" onClick={onOpenCommand} aria-label="Open global search">
          <span aria-hidden="true">⌕</span><span>Search</span><kbd>Ctrl K</kbd>
        </button>
        <span className="refresh-status">
          Updated {lastRefresh ? relativeTime(lastRefresh) : "now"}
        </span>
        <button
          className="secondary-button small"
          onClick={onRefresh}
          disabled={loading}
        >
          ↻ Refresh
        </button>
        {actor.isLocal && (
          <button
            className="secondary-button small"
            data-testid="sign-out"
            onClick={onSignOut}
          >
            Sign out
          </button>
        )}
        <button
          className="icon-button notification-button"
          type="button"
          title="Notifications"
          aria-label={`Notifications, ${dashboard.stats.unreadNotifications} unread`}
          onClick={() => onNavigate("notifications")}
        >
          <Bell size={19} strokeWidth={1.9} aria-hidden="true" />
          {dashboard.stats.unreadNotifications > 0 && (
            <span className="notification-count" aria-hidden="true">
              {dashboard.stats.unreadNotifications > 99
                ? "99+"
                : dashboard.stats.unreadNotifications}
            </span>
          )}
        </button>
        <button className="profile-chip" onClick={() => onNavigate("profile")}>
          <Avatar name={actor.name} photoKey={actor.photoKey} small />
          <span>
            <strong>{firstName(actor.name)}</strong>
            <small>{actor.location}</small>
          </span>
        </button>
      </div>
    </header>
  );
}
