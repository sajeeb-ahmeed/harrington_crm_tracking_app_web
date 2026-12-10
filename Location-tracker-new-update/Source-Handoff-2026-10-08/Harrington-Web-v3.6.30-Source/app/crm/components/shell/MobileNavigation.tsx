"use client";

import type { NavItem } from "../../constants";
import type { View } from "../../types";
import { NavIcon } from "../NavIcon";

export function MobileNavigation({
  items,
  activeView,
  onNavigate,
}: {
  items: NavItem[];
  activeView: View;
  onNavigate: (view: View) => void;
}) {
  return (
    <nav className="mobile-nav" aria-label="Mobile navigation">
      {items.map((item) => (
        <button
          key={item.id}
          className={activeView === item.id ? "active" : ""}
          onClick={() => onNavigate(item.id)}
        >
          <span><NavIcon view={item.id} size={21} /></span>
          <small>{item.label.split(" ")[0]}</small>
        </button>
      ))}
    </nav>
  );
}
