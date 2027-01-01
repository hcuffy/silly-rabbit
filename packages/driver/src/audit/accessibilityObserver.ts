import { normalizeUrl, type AuditSignal } from "@silly-rabbit/engine";
import type { CDPSession, Page } from "playwright";

type AccessibilityRule = "image-alt-missing" | "control-name-missing" | "button-link-name-missing" | "document-language-missing";

interface AccessibilityNode {
  ignored: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  backendDOMNodeId?: number;
}

interface Violation {
  summary: string;
  elements?: string[];
}

interface UnnamedElement {
  rule: AccessibilityRule;
  role: string;
  backendNodeId: number;
}

export interface AccessibilityObserver {
  inspect(): Promise<AuditSignal[]>;
}

const MAX_EXAMPLES = 3;
const MAX_ELEMENTS_PER_RULE = 50;
const MAX_ATTRIBUTE_LENGTH = 60;
const RELATIVE_URL_BASE = "http://relative.invalid";

const RULE_BY_ROLE: Record<string, AccessibilityRule> = {
  image: "image-alt-missing",
  img: "image-alt-missing",
  textbox: "control-name-missing",
  searchbox: "control-name-missing",
  combobox: "control-name-missing",
  listbox: "control-name-missing",
  checkbox: "control-name-missing",
  radio: "control-name-missing",
  slider: "control-name-missing",
  spinbutton: "control-name-missing",
  switch: "control-name-missing",
  button: "button-link-name-missing",
  link: "button-link-name-missing",
};

const RULE_SUBJECTS: Record<Exclude<AccessibilityRule, "document-language-missing">, string> = {
  "image-alt-missing": "image(s) without alternative text",
  "control-name-missing": "form control(s) without an accessible name",
  "button-link-name-missing": "button(s) or link(s) without an accessible name",
};

function textOf(property: AccessibilityNode["name"]): string {
  return typeof property?.value === "string" ? property.value : "";
}

function findUnnamed(nodes: readonly AccessibilityNode[]): UnnamedElement[] {
  return nodes.flatMap((node) => {
    const role = textOf(node.role);
    const rule = Object.hasOwn(RULE_BY_ROLE, role) ? RULE_BY_ROLE[role] : undefined;
    const named = textOf(node.name).trim().length > 0;
    return rule && !node.ignored && !named && node.backendDOMNodeId !== undefined ? [{ rule, role, backendNodeId: node.backendDOMNodeId }] : [];
  });
}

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

async function describeElement(session: CDPSession, element: UnnamedElement): Promise<string | undefined> {
  const { node } = await session.send("DOM.describeNode", { backendNodeId: element.backendNodeId });
  const tag = node.nodeName.toLowerCase();
  const attributes = new Map<string, string>();
  for (let index = 0; index < (node.attributes?.length ?? 0); index += 2) {
    attributes.set(node.attributes?.[index] ?? "", node.attributes?.[index + 1] ?? "");
  }
  const isImageRule = element.rule === "image-alt-missing";
  if (isImageRule && tag !== "img" && !["img", "image"].includes(attributes.get("role") ?? "")) {
    return undefined;
  }
  const identifying = ["id", "name", "type", "src", "href"].flatMap((name) => {
    const value = attributes.get(name);
    return value ? [describeAttribute(name, value)] : [];
  });
  return `${tag}${identifying.join("")}`;
}

async function readUnnamedByRule(session: CDPSession): Promise<Map<AccessibilityRule, string[]>> {
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  const descriptions = new Map<AccessibilityRule, string[]>();
  for (const element of findUnnamed(nodes)) {
    const found = descriptions.get(element.rule) ?? [];
    if (found.length >= MAX_ELEMENTS_PER_RULE) {
      continue;
    }
    const description = await describeElement(session, element).catch(() => undefined);
    if (description) {
      descriptions.set(element.rule, [...found, description]);
    }
  }
  return descriptions;
}

async function collectViolations(page: Page): Promise<Map<AccessibilityRule, Violation>> {
  const session = await page.context().newCDPSession(page);
  try {
    const violations = new Map<AccessibilityRule, Violation>();
    for (const [rule, elements] of await readUnnamedByRule(session)) {
      const subject = RULE_SUBJECTS[rule as keyof typeof RULE_SUBJECTS];
      violations.set(rule, { summary: `${elements.length} ${subject}: ${elements.slice(0, MAX_EXAMPLES).join(", ")}`, elements });
    }
    const language = await page.evaluate(() => document.documentElement.lang || document.documentElement.getAttribute("xml:lang") || "");
    if (language.trim().length === 0) {
      violations.set("document-language-missing", { summary: "The page does not declare a document language" });
    }
    return violations;
  } finally {
    await session.detach();
  }
}

export function attachAccessibilityObserver(page: Page): AccessibilityObserver {
  return {
    async inspect() {
      const url = page.url();
      if (!/^https?:/.test(url)) {
        return [];
      }
      const violations = await collectViolations(page).catch(() => new Map<AccessibilityRule, Violation>());
      if (page.url() !== url) {
        return [];
      }
      const { origin } = new URL(url);
      return [...violations].map(([rule, violation]) => {
        const signature = `${rule} ${normalizeUrl(url)}`;
        return { category: "ACCESSIBILITY" as const, rule, origin, severity: "LOW" as const, signature, ...violation };
      });
    },
  };
}
