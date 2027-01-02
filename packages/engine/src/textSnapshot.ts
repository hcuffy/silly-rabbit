import { expandInlineValues, filterAriaTree, parseAriaSnapshot, serializeAriaNode, type AriaNode } from "./ariaTree.js";
import { ID_PATTERNS, isTransientNode, LONG_HEX, maskText, UUID, VOLATILE_VALUE_PATTERNS } from "./mask.js";
import { redactReadableSnapshot } from "./redactReadableSnapshot.js";
import { maskVisibleTimes } from "./textTimeMask.js";

const TOKEN_WITH_DIGIT = /\b(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{24,}\b/g;
const TEXT_ID_PATTERNS = [UUID, LONG_HEX, TOKEN_WITH_DIGIT, ...VOLATILE_VALUE_PATTERNS];

function replaceWith(text: string, patterns: typeof ID_PATTERNS, placeholder: string): string {
  return patterns.reduce((current, pattern) => current.replace(pattern, placeholder), text);
}

export function maskVisibleText(text: string): string {
  const withoutTimes = maskVisibleTimes(text.trim().replace(/\s+/g, " "));
  return replaceWith(withoutTimes, TEXT_ID_PATTERNS, "<ID>");
}

function maskVisibleNames(node: AriaNode): AriaNode {
  const mask = node.role.startsWith("/") ? maskText : maskVisibleText;
  return {
    ...node,
    name: node.name === undefined ? undefined : mask(node.name),
    children: node.children.map(maskVisibleNames),
  };
}

export function deriveTextSnapshot(rawAriaSnapshot: string): string {
  const tree = parseAriaSnapshot(redactReadableSnapshot(rawAriaSnapshot));
  const withoutTransient = filterAriaTree(tree, (node) => !isTransientNode(node));
  return serializeAriaNode(maskVisibleNames(expandInlineValues(withoutTransient)));
}
