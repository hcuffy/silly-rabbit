import { normalizeUrl } from "@silly-rabbit/engine";
import type { CDPSession, Page } from "playwright";
import type { AccessibilityInspection, AccessibilityRule, CustomFindings, Violation } from "./accessibilityTypes.js";
import { collectAxeViolations } from "./axeScan.js";
import { describeScannedElement } from "./elementDescription.js";

interface AccessibilityNode {
  ignored: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  backendDOMNodeId?: number;
}

interface UnnamedElement {
  rule: AccessibilityRule;
  role: string;
  backendNodeId: number;
}

export interface AccessibilityObserver {
  inspect(): Promise<AccessibilityInspection>;
}

const MAX_EXAMPLES = 3;
const MAX_ELEMENTS_PER_RULE = 50;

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
  return describeScannedElement({ tag, attributes: Object.fromEntries(attributes) });
}

async function readUnnamed(session: CDPSession) {
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  const descriptions = new Map<AccessibilityRule, string[]>();
  const reportedNodes = new Map<AccessibilityRule, Set<number>>();
  for (const element of findUnnamed(nodes)) {
    const found = descriptions.get(element.rule) ?? [];
    const reported = reportedNodes.get(element.rule) ?? new Set<number>();
    if (found.length >= MAX_ELEMENTS_PER_RULE) {
      reported.add(element.backendNodeId);
      continue;
    }
    const description = await describeElement(session, element).catch(() => undefined);
    if (description) {
      descriptions.set(element.rule, [...found, description]);
      reportedNodes.set(element.rule, reported.add(element.backendNodeId));
    }
  }
  return { descriptions, reportedNodes };
}

async function collectCustomViolations(page: Page, session: CDPSession): Promise<CustomFindings> {
  const violations = new Map<string, Violation>();
  const { descriptions, reportedNodes } = await readUnnamed(session);
  for (const [rule, elements] of descriptions) {
    const subject = RULE_SUBJECTS[rule as keyof typeof RULE_SUBJECTS];
    violations.set(rule, { summary: `${elements.length} ${subject}: ${elements.slice(0, MAX_EXAMPLES).join(", ")}`, elements });
  }
  const language = await page.evaluate(() => document.documentElement.lang || document.documentElement.getAttribute("xml:lang") || "");
  if (language.trim().length === 0) {
    violations.set("document-language-missing", { summary: "The page does not declare a document language" });
  }
  return { violations, reportedNodes };
}

async function collectViolations(page: Page): Promise<{ violations: Map<string, Violation>; isIncomplete: boolean }> {
  const session = await page.context().newCDPSession(page);
  try {
    const custom = await collectCustomViolations(page, session);
    const violations = new Map(custom.violations);
    const scan = await collectAxeViolations(page, session, custom);
    for (const [rule, { help, tags, elements }] of scan.violations) {
      const criteria = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      violations.set(rule, { summary: `${elements.length} element(s): ${help}${criteria}: ${elements.slice(0, MAX_EXAMPLES).join(", ")}`, elements });
    }
    return { violations, isIncomplete: scan.isIncomplete };
  } finally {
    await session.detach();
  }
}

export function attachAccessibilityObserver(page: Page): AccessibilityObserver {
  return {
    async inspect() {
      const url = page.url();
      if (!/^https?:/.test(url)) {
        return { signals: [], isIncomplete: false };
      }
      const { violations, isIncomplete } = await collectViolations(page).catch(() => ({
        violations: new Map<string, Violation>(),
        isIncomplete: true,
      }));
      if (page.url() !== url) {
        return { signals: [], isIncomplete: true };
      }
      if (isIncomplete) {
        console.warn(`Accessibility scan incomplete for ${normalizeUrl(url)}; earlier accessibility findings stay open`);
      }
      const { origin } = new URL(url);
      const signals = [...violations].map(([rule, violation]) => {
        const signature = `${rule} ${normalizeUrl(url)}`;
        return { category: "ACCESSIBILITY" as const, rule, origin, severity: "LOW" as const, signature, ...violation };
      });
      return { signals, isIncomplete };
    },
  };
}
