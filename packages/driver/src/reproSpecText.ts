import { parseAriaSnapshot, type AriaNode } from "@silly-rabbit/engine";

const PLACEHOLDER = /<TIME>|<ID>|<TEXT>|\[redacted[^\]]*\]/;

function visibleNames(node: AriaNode): string[] {
  const own = node.name === undefined || node.role.startsWith("/") ? [] : [node.name];
  return [...own, ...node.children.flatMap(visibleNames)];
}

function literalsMissingFrom(source: string, other: string): string[] {
  const otherNames = new Set(visibleNames(parseAriaSnapshot(other)));
  const missing = visibleNames(parseAriaSnapshot(source)).filter((name) => !otherNames.has(name));
  return [...new Set(missing.flatMap((name) => name.split(PLACEHOLDER)).map((part) => part.trim()))].filter((part) => part.length > 0);
}

function assertion(literal: string, matcher: "toContain" | "not.toContain"): string {
  return `await expect.poll(async () => page.ariaSnapshot()).${matcher}(${JSON.stringify(literal)});`;
}

export function textAssertions(before: string, after: string): string[] {
  const removed = literalsMissingFrom(before, after);
  if (removed.length > 0) {
    return removed.map((literal) => assertion(literal, "toContain"));
  }
  const healthyNames = visibleNames(parseAriaSnapshot(before));
  const added = literalsMissingFrom(after, before).filter((literal) => !healthyNames.some((name) => name.includes(literal)));
  return added.map((literal) => assertion(literal, "not.toContain"));
}
