import { findAllNodes, type AriaNode } from "./ariaTree.js";

const STATE_QUERY_PARAMETERS = ["step", "tab", "view"];

function describeDialogs(tree: AriaNode): string[] {
  return findAllNodes(tree, (node) => node.role === "dialog").map(() => "dialog");
}

function describeSwitchedTabs(tree: AriaNode): string[] {
  return findAllNodes(tree, (node) => node.role === "tablist").flatMap((tabList, tabListIndex) =>
    findAllNodes(tabList, (node) => node.role === "tab").flatMap((tab, tabIndex) =>
      tabIndex > 0 && tab.attrs.selected ? [`tab:${tabListIndex}:${tabIndex}`] : [],
    ),
  );
}

function describeQueryState(rawUrl: string): string[] {
  const url = new URL(rawUrl);
  const fragmentQuery = url.hash.split("?")[1] ?? "";
  return [url.searchParams, new URLSearchParams(fragmentQuery)].flatMap((parameters) =>
    STATE_QUERY_PARAMETERS.flatMap((name) => parameters.getAll(name).map((value) => `${name}=${value}`)),
  );
}

export function deriveScreenStateKey(rawUrl: string, tree: AriaNode): string {
  return [...describeQueryState(rawUrl), ...describeDialogs(tree), ...describeSwitchedTabs(tree)].join("\n");
}
