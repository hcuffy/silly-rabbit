import { findAllNodes, findFirstNode, type AriaNode } from "./ariaTree.js";
import { ID_PATTERNS, TIME_PATTERNS, VOLATILE_VALUE_PATTERNS } from "./mask.js";
import { toStableElement } from "./recurrence.js";

const STATE_QUERY_PARAMETERS = ["step", "tab", "view"];

const VOLATILE_LABEL_PATTERNS = [...TIME_PATTERNS, ...ID_PATTERNS, ...VOLATILE_VALUE_PATTERNS];

function toStableLabel(label: string): string {
  return toStableElement(VOLATILE_LABEL_PATTERNS.reduce((current, pattern) => current.replace(pattern, "#"), label));
}

function describeDialogs(tree: AriaNode): string[] {
  return findAllNodes(tree, (node) => node.role === "dialog").map((dialog) => {
    const label = dialog.name || findFirstNode(dialog, (node) => node.role === "heading")?.name;
    return label ? `dialog:${toStableLabel(label)}` : "dialog";
  });
}

function describeSwitchedTabs(tree: AriaNode): string[] {
  return findAllNodes(tree, (node) => node.role === "tablist").flatMap((tabList, tabListIndex) =>
    findAllNodes(tabList, (node) => node.role === "tab").flatMap((tab, tabIndex) =>
      tabIndex > 0 && tab.attrs.selected ? [`tab:${tabListIndex}:${tabIndex}`] : [],
    ),
  );
}

export function describeQueryState(rawUrl: string): string[] {
  const url = new URL(rawUrl);
  const fragmentQuery = url.hash.split("?")[1] ?? "";
  return [url.searchParams, new URLSearchParams(fragmentQuery)].flatMap((parameters) =>
    STATE_QUERY_PARAMETERS.flatMap((name) => parameters.getAll(name).map((value) => `${name}=${value}`)),
  );
}

export function deriveScreenStateKey(rawUrl: string, tree: AriaNode): string {
  return [...describeQueryState(rawUrl), ...describeDialogs(tree), ...describeSwitchedTabs(tree)].join("\n");
}
