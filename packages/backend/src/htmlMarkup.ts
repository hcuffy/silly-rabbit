export interface SafeMarkup {
  readonly markup: string;
}

export type MarkupValue = SafeMarkup | string | number | false | undefined | readonly MarkupValue[];

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const LINKABLE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

export function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/g, (character) => HTML_ENTITIES[character] ?? character);
}

function isMarkupList(value: MarkupValue): value is readonly MarkupValue[] {
  return Array.isArray(value);
}

function serialize(value: MarkupValue): string {
  if (value === undefined || value === false) {
    return "";
  }
  if (isMarkupList(value)) {
    return value.map(serialize).join("");
  }
  return typeof value === "object" ? value.markup : escapeHtml(String(value));
}

export function markup(strings: TemplateStringsArray, ...values: MarkupValue[]): SafeMarkup {
  return { markup: strings.reduce((result, part, position) => `${result}${serialize(values[position - 1])}${part}`) };
}

export function isLinkableUrl(candidate: string): boolean {
  return URL.canParse(candidate) && LINKABLE_PROTOCOLS.has(new URL(candidate).protocol);
}

export function linkOrText(candidate: string): SafeMarkup {
  return isLinkableUrl(candidate) ? markup`<a href="${candidate}" rel="noopener noreferrer">${candidate}</a>` : markup`${candidate}`;
}
