import { createHash } from "node:crypto";
import type { ScannedElement } from "./accessibilityTypes.js";

const MAX_ATTRIBUTE_LENGTH = 60;
const RELATIVE_URL_BASE = "http://relative.invalid";
export const IDENTIFYING_ATTRIBUTES = ["id", "name", "type", "src", "href"];
const DISTINGUISHING_ATTRIBUTES = ["id", "name", "src", "href"];
const VOLATILE_VALUE = /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|\d+/gi;

export const ELEMENT_CONTEXT_READER = `(element) => {
  const landmarks = new Set([
    "main", "nav", "header", "footer", "aside", "section", "article", "form", "fieldset", "dialog",
    "table", "tr", "td", "ul", "ol", "li", "a", "button", "label",
  ]);
  const ancestry = [];
  const position = [];
  for (let current = element; current; current = current.parentElement ?? current.getRootNode().host) {
    const tag = current.localName;
    if (current !== element && (current.id || landmarks.has(tag))) {
      ancestry.push(tag + "#" + current.id);
    }
    let index = 0;
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      index += sibling.localName === tag ? 1 : 0;
    }
    position.push(tag + ":" + index);
  }
  return {
    text: (element.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 200),
    labels: ["aria-label", "alt", "title", "value", "placeholder"].map((name) => element.getAttribute(name) ?? ""),
    ancestry: ancestry.join(">"),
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

function identityOf({ attributes, context }: ScannedElement): string {
  const { text, labels, ancestry, position } = context;
  const isAnonymous = !text && labels.every((label) => !label) && DISTINGUISHING_ATTRIBUTES.every((name) => !attributes[name]);
  const stable = [text, ...labels, ancestry].map((value) => value.replace(VOLATILE_VALUE, "#"));
  return createHash("sha256")
    .update(JSON.stringify([...stable, isAnonymous ? position : ""]))
    .digest("hex")
    .slice(0, 8);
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
    .map((element) => element.replace(/ @[0-9a-f]{8}$/, ""))
    .join(", ");
}
