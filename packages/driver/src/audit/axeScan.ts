import axe from "axe-core";
import dayjs, { type Dayjs } from "dayjs";
import type { CDPSession, Frame, Page } from "playwright";
import type {
  AccessibilityRule,
  AxeRuleElements,
  AxeViolations,
  CustomFindings,
  ElementContext,
  ScannedNode,
  ScannedRule,
} from "./accessibilityTypes.js";
import { canScanFrame } from "./frameScannability.js";
import { describeScannedElement, ELEMENT_CONTEXT_READER, IDENTIFYING_ATTRIBUTES } from "./elementDescription.js";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const LANDMARK_RULES = [
  "landmark-banner-is-top-level",
  "landmark-complementary-is-top-level",
  "landmark-contentinfo-is-top-level",
  "landmark-main-is-top-level",
  "landmark-no-duplicate-banner",
  "landmark-no-duplicate-contentinfo",
  "landmark-no-duplicate-main",
  "landmark-one-main",
  "landmark-unique",
  "region",
];
const DOCUMENT_ONLY_RULES = ["aria-hidden-body", "document-title", "html-has-lang", "meta-viewport"];
const WCAG_RULES = axe
  .getRules(WCAG_TAGS)
  .filter((rule) => !rule.tags.includes("experimental"))
  .map((rule) => rule.ruleId);
const FRAME_RULES = WCAG_RULES.filter((ruleId) => !DOCUMENT_ONLY_RULES.includes(ruleId));
const PAGE_RULES = [...WCAG_RULES, ...LANDMARK_RULES];

const CUSTOM_RULE_BY_AXE_RULE: Record<string, AccessibilityRule> = {
  "image-alt": "image-alt-missing",
  "role-img-alt": "image-alt-missing",
  "svg-img-alt": "image-alt-missing",
  label: "control-name-missing",
  "select-name": "control-name-missing",
  "aria-input-field-name": "control-name-missing",
  "aria-toggle-field-name": "control-name-missing",
  "button-name": "button-link-name-missing",
  "link-name": "button-link-name-missing",
  "input-button-name": "button-link-name-missing",
  "input-image-alt": "button-link-name-missing",
  "aria-command-name": "button-link-name-missing",
};

const SEVERITY_BY_IMPACT: Record<string, AxeRuleElements["severity"]> = {
  critical: "CRITICAL",
  serious: "HIGH",
  moderate: "MEDIUM",
  minor: "LOW",
};
const MAX_FRAMES = 20;
const UNDECIDED_CONTRAST = {
  sourceRule: "color-contrast",
  id: "color-contrast-undecided",
  help: "Colour contrast could not be decided automatically, check manually",
};
const MAIN_FRAME_TIMEOUT_MS = 10_000;
const CHILD_FRAMES_BUDGET_MS = 10_000;

interface InjectedScanner {
  axe: typeof axe;
  readContext: (element: Element) => ElementContext;
}

async function scanFrame(frame: Frame, ruleIds: string[]): Promise<ScannedRule[]> {
  const scanner = await frame.evaluateHandle<InjectedScanner>(
    `(() => { const previous = window.axe; ${axe.source}\n; const injected = window.axe; window.axe = previous;
      return { axe: injected, readContext: ${ELEMENT_CONTEXT_READER} }; })()`,
  );
  try {
    return await scanner.evaluate(
      async ({ axe: injected, readContext }, options) => {
        const { violations, incomplete } = await injected.run(document, {
          runOnly: { type: "rule", values: options.ruleIds },
          iframes: false,
          elementRef: true,
          preload: false,
          resultTypes: ["violations", "incomplete"],
        });
        if (incomplete.some((rule) => "error" in rule)) {
          throw new Error("accessibility rule failed to run");
        }
        const { sourceRule, id, help } = options.undecidedContrast;
        const undecided = incomplete.filter((rule) => rule.id === sourceRule).map((rule) => ({ ...rule, id, help, impact: "minor" as const }));
        return [...violations, ...undecided].map((violation) => ({
          id: violation.id,
          help: violation.help,
          impact: violation.impact ?? "",
          tags: violation.tags.filter((tag) => tag.startsWith("wcag")),
          nodes: violation.nodes.map((node) => ({
            selectorPath: node.target.flat(),
            tag: node.element?.localName ?? "element",
            attributes: Object.fromEntries(options.attributes.map((name) => [name, node.element?.getAttribute(name) ?? ""])),
            context: node.element ? readContext(node.element) : { text: "", labels: [], anchor: "", position: node.target.join(">") },
          })),
        }));
      },
      { ruleIds, attributes: IDENTIFYING_ATTRIBUTES, undecidedContrast: UNDECIDED_CONTRAST },
    );
  } finally {
    await scanner.dispose();
  }
}

async function withTimeout<Result>(work: Promise<Result>, timeoutMs: number): Promise<Result> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("accessibility frame scan timed out")), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function scanChildFrame(frame: Frame, deadline: Dayjs): Promise<ScannedRule[]> {
  const remainingMs = deadline.diff(dayjs());
  if (remainingMs <= 0) {
    throw new Error("accessibility child frame budget exhausted");
  }
  return withTimeout(scanFrame(frame, FRAME_RULES), remainingMs);
}

async function backendNodeIdOf(session: CDPSession, selectorPath: string[]): Promise<number | undefined> {
  const expression = `${JSON.stringify(selectorPath)}.reduce((found, selector) => (found?.shadowRoot ?? found)?.querySelector(selector), document)`;
  const { result } = await session.send("Runtime.evaluate", { expression });
  if (!result.objectId) {
    return undefined;
  }
  const { node } = await session.send("DOM.describeNode", { objectId: result.objectId });
  return node.backendNodeId;
}

async function isAlreadyReported(session: CDPSession, custom: CustomFindings, match: { ruleId: string; node: ScannedNode }): Promise<boolean> {
  if (match.ruleId === "html-has-lang") {
    return custom.violations.has("document-language-missing");
  }
  const customRule = CUSTOM_RULE_BY_AXE_RULE[match.ruleId];
  const reported = customRule ? custom.reportedNodes.get(customRule) : undefined;
  if (!reported) {
    return false;
  }
  const backendNodeId = await backendNodeIdOf(session, match.node.selectorPath).catch(() => undefined);
  return backendNodeId !== undefined && reported.has(backendNodeId);
}

async function selectScannableFrames(page: Page): Promise<Frame[]> {
  const childFrames = page.frames().filter((frame) => frame !== page.mainFrame());
  const scannable = await Promise.all(childFrames.map((frame) => canScanFrame(frame).catch(() => !frame.isDetached())));
  return childFrames.filter((_frame, index) => scannable[index]);
}

export async function collectAxeViolations(page: Page, session: CDPSession, custom: CustomFindings): Promise<AxeViolations> {
  const found = new Map<string, AxeRuleElements>();
  const childFrames = await selectScannableFrames(page);
  let isIncomplete = childFrames.length > MAX_FRAMES;
  if (isIncomplete) {
    console.warn(`Accessibility checks cover the first ${MAX_FRAMES} of ${childFrames.length} iframes on this page; the rest were not checked`);
  }
  let childFramesDeadline: Dayjs | undefined;
  for (const frame of [page.mainFrame(), ...childFrames.slice(0, MAX_FRAMES)]) {
    const isMainFrame = frame === page.mainFrame();
    childFramesDeadline ??= isMainFrame ? undefined : dayjs().add(CHILD_FRAMES_BUDGET_MS, "millisecond");
    const scan = childFramesDeadline ? scanChildFrame(frame, childFramesDeadline) : withTimeout(scanFrame(frame, PAGE_RULES), MAIN_FRAME_TIMEOUT_MS);
    const rules = await scan.catch(() => {
      isIncomplete ||= !frame.isDetached();
      return [];
    });
    for (const { id, help, impact, tags, nodes } of rules) {
      const severity = SEVERITY_BY_IMPACT[impact] ?? "MEDIUM";
      for (const node of nodes) {
        const entry = found.get(id) ?? { help, severity, tags, elements: [] };
        if (isMainFrame && (await isAlreadyReported(session, custom, { ruleId: id, node }))) {
          continue;
        }
        const description = describeScannedElement(node);
        found.set(id, { ...entry, elements: [...entry.elements, isMainFrame ? description : `iframe > ${description}`] });
      }
    }
  }
  return { violations: found, isIncomplete };
}
