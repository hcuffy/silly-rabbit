import { createHash } from "node:crypto";
import { parseAriaSnapshot, type AriaNode } from "./ariaTree.js";
import { reportsError } from "./errorAlerts.js";

function collectRegions(node: AriaNode, path: string, regions: Map<string, string>): Map<string, string> {
  regions.set(path, [node.name, node.value].filter((part) => part !== undefined).join(" "));
  const seenByRole = new Map<string, number>();
  for (const child of node.children) {
    const position = seenByRole.get(child.role) ?? 0;
    seenByRole.set(child.role, position + 1);
    collectRegions(child, `${path}/${child.role}[${position}]`, regions);
  }
  return regions;
}

function toRegions(snapshot: string): Map<string, string> {
  return collectRegions(parseAriaSnapshot(snapshot), "", new Map());
}

export function describeChangedRegions(before: string, after: string): string {
  const known = toRegions(before);
  const current = toRegions(after);
  const changed = [...new Set([...known.keys(), ...current.keys()])].filter((path) => known.get(path) !== current.get(path)).toSorted();
  const errorTexts = changed.map((path) => current.get(path) ?? "").filter(reportsError);
  return createHash("sha256").update(JSON.stringify({ changed, errorTexts })).digest("hex");
}
