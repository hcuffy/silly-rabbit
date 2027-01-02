import { parseAriaTree } from "./ariaTree.js";
import { normalizeText } from "./normalizeText.js";
import type { AriaNode } from "./types.js";

const EDITABLE_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);
const FRAGMENT_ROLES = new Set(["text", "strong", "emphasis", "mark", "code", "deletion", "insertion", "subscript", "superscript", "time"]);

function isUserInput(node: AriaNode): boolean {
  return EDITABLE_ROLES.has(node.role) || (node.role === "option" && !node.selected);
}

function inputTexts(node: AriaNode): string[] {
  const own = isUserInput(node) ? [node.value, node.role === "option" ? node.name : undefined] : [];
  return [...own.filter((text) => text !== undefined).map(normalizeText), ...node.children.flatMap(inputTexts)].filter((text) => text !== "");
}

function visibleTexts(siblings: readonly AriaNode[], unsaved: ReadonlySet<string>): string[] {
  return siblings.flatMap((node) => {
    if (isUserInput(node) || (FRAGMENT_ROLES.has(node.role) && siblings.length > 1)) {
      return [];
    }
    const typed = node.children.flatMap(inputTexts);
    const own = [node.name, node.value]
      .filter((text) => text !== undefined)
      .map(normalizeText)
      .filter((text) => !unsaved.has(text) && !typed.some((input) => text.includes(input)));
    return [...own, ...visibleTexts(node.children, unsaved)];
  });
}

export function ariaShowsExactText(ariaText: string, expected: string, editableTexts: readonly string[]): boolean {
  const unsaved = new Set(editableTexts.map(normalizeText));
  return visibleTexts(parseAriaTree(ariaText), unsaved).includes(normalizeText(expected));
}
