import type { StateTransition } from "./agentSessionTypes.js";

export function describeTransition(transition: StateTransition): string {
  const parts = [
    transition.urlChanged ? `url ${transition.urlBefore} -> ${transition.urlAfter}` : "url unchanged",
    transition.ariaChanged ? "page content changed" : "page content unchanged",
  ];
  if (transition.newConsoleErrors.length > 0) {
    parts.push(`${transition.newConsoleErrors.length} console/page error(s)`);
  }
  if (transition.newHttpErrors.length > 0) {
    parts.push(`${transition.newHttpErrors.length} HTTP error response(s) with status >= 400`);
  }
  if (transition.blank) {
    parts.push("page is blank");
  }
  return parts.join("; ");
}
