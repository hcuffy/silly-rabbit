import { History, PanelLeftClose, PanelLeftOpen, Play, RefreshCw, Settings, Video, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet } from "react-router";
import { ThemeToggle } from "./components/ThemeToggle.js";

const NAV_ICON_SIZE = 18;

interface NavItem {
  to: string;
  label: string;
  Icon: LucideIcon;
  end?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "New audit", Icon: Play, end: true },
  { to: "/runs", label: "Run history", Icon: History },
  { to: "/session-recordings", label: "Session recordings", Icon: Video },
  { to: "/cycles", label: "Cycles", Icon: RefreshCw },
  { to: "/settings", label: "Settings", Icon: Settings },
];

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const CollapseIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <div className={`app-shell${collapsed ? " app-shell--collapsed" : ""}`}>
      <nav className="app-shell__rail" aria-label="Main">
        <div className="app-shell__rail-header">
          {!collapsed && (
            <span className="app-shell__brand">
              <img
                src="/images/silly-rabbit-logo-detailed-1024.png"
                alt="Silly Rabbit logo"
                className="app-shell__brand-logo"
                width={28}
                height={28}
              />
              Silly Rabbit
            </span>
          )}
          <button
            type="button"
            className="app-shell__collapse-toggle"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((value) => !value)}>
            <CollapseIcon size={NAV_ICON_SIZE} aria-hidden="true" />
          </button>
        </div>
        {NAV_ITEMS.map(({ to, label, Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="app-shell__link" aria-label={collapsed ? label : undefined}>
            <Icon size={NAV_ICON_SIZE} aria-hidden="true" />
            {!collapsed && label}
          </NavLink>
        ))}
        <ThemeToggle collapsed={collapsed} iconSize={NAV_ICON_SIZE} />
      </nav>
      <main className="app-shell__content">
        <Outlet />
      </main>
    </div>
  );
}
