import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { getThemePreference, setThemePreference, type ThemePreference } from "../lib/theme.js";

interface ThemeOption {
  label: string;
  Icon: LucideIcon;
  next: ThemePreference;
}

const THEME_OPTIONS: Record<ThemePreference, ThemeOption> = {
  system: { label: "System", Icon: Monitor, next: "light" },
  light: { label: "Light", Icon: Sun, next: "dark" },
  dark: { label: "Dark", Icon: Moon, next: "system" },
};

interface ThemeToggleProps {
  collapsed: boolean;
  iconSize: number;
}

export function ThemeToggle({ collapsed, iconSize }: ThemeToggleProps) {
  const [preference, setPreference] = useState(getThemePreference);
  const { label, Icon, next } = THEME_OPTIONS[preference];
  const description = `Theme: ${label}. Switch to ${THEME_OPTIONS[next].label}`;

  return (
    <button
      type="button"
      className="app-shell__theme-toggle"
      aria-label={description}
      title={description}
      onClick={() => {
        setThemePreference(next);
        setPreference(next);
      }}>
      <Icon size={iconSize} aria-hidden="true" />
      {!collapsed && `Theme: ${label}`}
    </button>
  );
}
