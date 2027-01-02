import { createHash } from "node:crypto";
import type { ScannedElement } from "./accessibilityTypes.js";

const MAX_ATTRIBUTE_LENGTH = 60;
const RELATIVE_URL_BASE = "http://relative.invalid";
export const IDENTIFYING_ATTRIBUTES = ["id", "name", "type", "src", "href"];
const VOLATILE_VALUE = /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|\d+/gi;

export const ELEMENT_CONTEXT_READER = `(element) => {
  const anchors = new Set(["main", "nav", "header", "footer", "aside", "section", "article", "form", "dialog", "body"]);
  const parentOf = (node) => node.parentElement ?? node.getRootNode().host;
  const idOf = (node) => node.getAttribute("id") ?? "";
  const anchorKey = (node) => node.localName + "#" + idOf(node).replace(/${VOLATILE_VALUE.source}/gi, "#");
  const ordinalOf = (target) => Array.from(target.getRootNode().querySelectorAll(target.localName))
    .filter((peer) => anchorKey(peer) === anchorKey(target) && peer.querySelector(element.localName))
    .indexOf(target);
  const position = [];
  let current = element;
  let anchor = "";
  while (current && !anchor) {
    const tag = current.localName;
    let index = 0;
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      const isComparable = current === element || sibling.querySelector(element.localName);
      index += sibling.localName === tag && isComparable ? 1 : 0;
    }
    position.push(tag + ":" + index);
    current = parentOf(current);
    if (current && (idOf(current) || anchors.has(current.localName))) {
      anchor = anchorKey(current);
      position.push("anchor:" + ordinalOf(current));
    }
  }
  const isCode = element.localName === "script" || element.localName === "style";
  const ownText = isCode ? [] : Array.from(element.childNodes).filter((node) => node.nodeType === 3);
  return {
    text: ownText.map((node) => node.textContent).join(" ").replace(/\\s+/g, " ").trim().slice(0, 200),
    labels: ["aria-label", "alt", "title", "value", "placeholder"].map((name) => element.getAttribute(name) ?? ""),
    anchor,
    position: position.join(">"),
  };
}`;

function withoutCredentials(value: string): string {
  try {
    const url = new URL(value, RELATIVE_URL_BASE);
    if (url.username === "" && url.password === "") {
      return value;
    }
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return value.includes("@") ? "" : value;
  }
}

function describeAttribute(name: string, value: string): string {
  const withoutQuery = value.startsWith("data:") ? "data:" : (withoutCredentials(value).split(/[?#]/)[0] ?? "");
  return `[${name}=${withoutQuery.slice(0, MAX_ATTRIBUTE_LENGTH)}]`;
}

function hashOf(values: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 8);
}

function identityOf({ context }: ScannedElement): string {
  const { text, labels, anchor, position } = context;
  const content = [text, ...labels].map((value) => value.replace(VOLATILE_VALUE, "#"));
  const contentHash = content.some((value) => value) ? hashOf(content) : "-";
  return `${contentHash}.${hashOf([anchor, position])}`;
}

export function describeScannedElement(element: ScannedElement): string {
  const identifying = IDENTIFYING_ATTRIBUTES.flatMap((name) => {
    const value = element.attributes[name];
    return value ? [describeAttribute(name, value)] : [];
  });
  return `${element.tag}${identifying.join("")} @${identityOf(element)}`;
}

export function exampleElements(elements: readonly string[], limit: number): string {
  return elements
    .slice(0, limit)
    .map((element) => element.replace(/ @(?:[0-9a-f]{8}|-)\.[0-9a-f]{8}$/, ""))
    .join(", ");
}
