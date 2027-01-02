import type { ScannedElement } from "./accessibilityTypes.js";

const MAX_ATTRIBUTE_LENGTH = 60;
const RELATIVE_URL_BASE = "http://relative.invalid";
export const IDENTIFYING_ATTRIBUTES = ["id", "name", "type", "src", "href"];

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

export function describeScannedElement({ tag, attributes }: ScannedElement): string {
  const identifying = IDENTIFYING_ATTRIBUTES.flatMap((name) => {
    const value = attributes[name];
    return value ? [describeAttribute(name, value)] : [];
  });
  return `${tag}${identifying.join("")}`;
}
