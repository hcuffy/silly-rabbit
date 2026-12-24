import { describe, expect, it } from "vitest";
import { assertNotDestructive, SafetyViolation } from "../safetyGuards.js";

describe("assertNotDestructive — German and extended English verbs", () => {
  it.each([
    "Löschen",
    "Konto löschen",
    "Eintrag entfernen",
    "Jetzt bezahlen",
    "Artikel kaufen",
    "Zahlungspflichtig bestellen",
    "Bestätigen",
    "Konto schließen",
    "Konto schliessen",
    "Auftrag stornieren",
    "Vertrag kündigen",
    "Nachricht senden",
    "Betrag überweisen",
    "Archivieren",
    "Deaktivieren",
    "Zugriff widerrufen",
    "KONTO SCHLIESSEN",
    "Send",
    "Transfer funds",
    "Archive project",
    "Deactivate user",
    "Revoke token",
    "Terminate session",
    "Close account",
    "Buy now",
  ])("refuses a button named %j", (accessibleName) => {
    expect(() => assertNotDestructive({ role: "button", accessibleName })).toThrow(SafetyViolation);
  });

  it("matches a decomposed (NFD) umlaut the same as the composed form", () => {
    expect(() => assertNotDestructive({ role: "button", accessibleName: "Lo\u0308schen" })).toThrow(SafetyViolation);
  });

  it("matches a destructive word that follows an icon-font glyph", () => {
    expect(() => assertNotDestructive({ role: "button", accessibleName: "\uE939 Löschen" })).toThrow(SafetyViolation);
  });

  it.each(["Verkaufsübersicht", "Sendungen", "Kaufhistorie", "Entfernungen", "Archived items", "Transferred", "Löschungsprotokoll-Ansicht"])(
    "still allows a name that only contains a destructive stem inside a longer word: %j",
    (accessibleName) => {
      expect(() => assertNotDestructive({ role: "link", accessibleName })).not.toThrow();
    },
  );
});

describe("assertNotDestructive — every interactive role is guarded", () => {
  it.each([
    "button",
    "link",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "tab",
    "switch",
    "checkbox",
    "radio",
    "listitem",
    "treeitem",
  ])("role %j with a destructive name is refused", (role) => {
    expect(() => assertNotDestructive({ role, accessibleName: "Löschen" })).toThrow(SafetyViolation);
    expect(() => assertNotDestructive({ role, accessibleName: "Delete account" })).toThrow(SafetyViolation);
  });

  it("is case-insensitive on the role", () => {
    expect(() => assertNotDestructive({ role: "MenuItem", accessibleName: "Delete" })).toThrow(SafetyViolation);
  });

  it("carries the DESTRUCTIVE_ACTION guard name", () => {
    expect(() => assertNotDestructive({ role: "option", accessibleName: "Delete" })).toThrow(
      expect.objectContaining({ guard: "DESTRUCTIVE_ACTION" }),
    );
  });

  it.each(["img", "generic", "heading", "textbox", "row", "cell", "combobox", "paragraph"])(
    "a destructive name is refused even when the caller claims role %j",
    (role) => {
      expect(() => assertNotDestructive({ role, accessibleName: "Delete account" })).toThrow(SafetyViolation);
    },
  );

  it("allows safe names across the newly guarded roles", () => {
    for (const role of ["menuitem", "option", "tab", "switch", "checkbox", "listitem"]) {
      expect(() => assertNotDestructive({ role, accessibleName: "Main Warehouse" })).not.toThrow();
    }
  });
});

describe("assertNotDestructive — unnamed and icon-only controls are refused conservatively", () => {
  it.each(["🗑", "🗑️", "×", "✕", "❌", "", "   ", "\uE939", "\uE939 ", "...", "–"])("refuses an unreadable accessible name %j", (accessibleName) => {
    expect(() => assertNotDestructive({ role: "button", accessibleName })).toThrow(SafetyViolation);
  });

  it("refuses an unnamed control on any guarded role", () => {
    expect(() => assertNotDestructive({ role: "menuitem", accessibleName: "" })).toThrow(SafetyViolation);
    expect(() => assertNotDestructive({ role: "listitem", accessibleName: "×" })).toThrow(SafetyViolation);
  });

  it("does not refuse an unnamed non-interactive role", () => {
    expect(() => assertNotDestructive({ role: "heading", accessibleName: "" })).not.toThrow();
  });

  it("an icon-font glyph followed by a real safe label is allowed", () => {
    expect(() => assertNotDestructive({ role: "link", accessibleName: "\uE939 Locations" })).not.toThrow();
  });
});

describe("assertNotDestructive — logout and reset controls", () => {
  it.each(["Logout", "Log out", "Log-out", "Sign out", "Sign-out", "SignOut", "Reset all data", "Reset database", "Factory reset", "Abmelden"])(
    "refuses %j",
    (accessibleName) => {
      expect(() => assertNotDestructive({ role: "button", accessibleName })).toThrow(SafetyViolation);
    },
  );

  it.each(["Log in", "Sign in", "Reset filters", "Blog output"])("still allows %j", (accessibleName) => {
    expect(() => assertNotDestructive({ role: "link", accessibleName })).not.toThrow();
  });
});
