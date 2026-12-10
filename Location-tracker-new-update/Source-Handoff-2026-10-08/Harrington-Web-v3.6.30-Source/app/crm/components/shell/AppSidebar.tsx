"use client";

import Image from "next/image";
import type { Actor, Dashboard, View } from "../../types";
import type { NavItem } from "../../constants";
import { Avatar } from "../primitives";
import { NavIcon } from "../NavIcon";
import { roleLabel } from "../../utils/formatters";

export function AppSidebar({
  actor,
  dashboard,
  view,
  items,
  mobileOpen,
  onNavigate,
}: {
  actor: Actor;
  dashboard: Dashboard;
  view: View;
  items: NavItem[];
  mobileOpen: boolean;
  onNavigate: (view: View) => void;
}) {
  return (
    <aside
      className={`sidebar ${mobileOpen ? "open" : ""}`}
      aria-label="Primary navigation"
    >
      <div className="brand-block">
        <div className="brand-logo-surface">
          <Image
            className="brand-wordmark"
            src="/harrington-logo.webp"
            alt="Harrington"
            width={273}
            height={53}
            priority
          />
        </div>
      </div>

      <nav className="side-nav">
        {(["Field Operations", "Communication", "People", "Governance"] as const).map((group) => {
          const groupedItems = items.filter((item) => item.group === group);
          if (!groupedItems.length) return null;
          return <section className="nav-group" key={group} aria-labelledby={`nav-${group.replace(/\s/g, "-").toLowerCase()}`}>
            <p className="nav-eyebrow" id={`nav-${group.replace(/\s/g, "-").toLowerCase()}`}>{group}</p>
            {groupedItems.map((item) => (
              <button
                data-testid={`nav-${item.id}`}
                key={item.id}
                className={view === item.id ? "nav-item active" : "nav-item"}
                onClick={() => onNavigate(item.id)}
                aria-current={view === item.id ? "page" : undefined}
              >
                <span className="nav-icon" aria-hidden="true"><NavIcon view={item.id} /></span>
                <span className="nav-label">{item.label}</span>
                {item.id === "catalogs" && dashboard.stats.blockedRequests > 0 && (
                  <b className="nav-badge" aria-label={`${dashboard.stats.blockedRequests} catalog exceptions`}>{dashboard.stats.blockedRequests}</b>
                )}
              </button>
            ))}
          </section>;
        })}
      </nav>

      <div className="side-policy">
        <span className="policy-lock">1</span>
        <div>
          <strong>One client, one catalog</strong>
          <p>Catalog distribution is verified from client visit records.</p>
        </div>
      </div>

      <div className="sidebar-user">
        <Avatar name={actor.name} photoKey={actor.photoKey} />
        <div>
          <strong>{actor.name}</strong>
          <span>{roleLabel(actor.role)}</span>
        </div>
        <span className="online-dot" title="Active" />
      </div>
    </aside>
  );
}
