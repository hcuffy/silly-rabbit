import axe from "axe-core";
import type { CDPSession, Frame, Page } from "playwright";
import type { AccessibilityRule, AxeRuleElements, AxeViolations, CustomFindings, ScannedNode, ScannedRule } from "./accessibilityTypes.js";
import { describeScannedElement, IDENTIFYING_ATTRIBUTES } from "./elementDescription.js";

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

const MAX_ELEMENTS_PER_RULE = 50;
const MAX_FRAMES = 20;
const FRAME_TIMEOUT_MS = 10_000;

async function scanFrame(frame: Frame, ruleIds: string[]): Promise<ScannedRule[]> {
  const engine = await frame.evaluateHandle<typeof axe>(
    `(() => { const previous = window.axe; ${axe.source}\n; const injected = window.axe; window.axe = previous; return injected; })()`,
  );
  try {
    return await engine.evaluate(
      async (injected, options) => {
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
        return violations.map((violation) => ({
          id: violation.id,
          help: violation.help,
          tags: violation.tags.filter((tag) => tag.startsWith("wcag")),
          nodes: violation.nodes.map((node) => ({
            selectorPath: node.target.flat(),
            tag: node.element?.localName ?? "element",
            attributes: Object.fromEntries(options.attributes.map((name) => [name, node.element?.getAttribute(name) ?? ""])),
          })),
        }));
      },
      { ruleIds, attributes: IDENTIFYING_ATTRIBUTES },
    );
  } finally {
    await engine.dispose();
  }
}

async function withTimeout<Result>(work: Promise<Result>): Promise<Result> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("accessibility frame scan timed out")), FRAME_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function scanChildFrame(frame: Frame): Promise<ScannedRule[]> {
  const owner = await frame.frameElement();
  return (await owner.isVisible()) ? scanFrame(frame, FRAME_RULES) : [];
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

export async function collectAxeViolations(page: Page, session: CDPSession, custom: CustomFindings): Promise<AxeViolations> {
  const found = new Map<string, AxeRuleElements>();
  let isIncomplete = false;
  const childFrames = page.frames().filter((frame) => frame !== page.mainFrame());
  for (const frame of [page.mainFrame(), ...childFrames.slice(0, MAX_FRAMES)]) {
    const isMainFrame = frame === page.mainFrame();
    const rules = await withTimeout(isMainFrame ? scanFrame(frame, PAGE_RULES) : scanChildFrame(frame)).catch(() => {
      isIncomplete ||= !frame.isDetached();
      return [];
    });
    for (const { id, help, tags, nodes } of rules) {
      for (const node of nodes) {
        const entry = found.get(id) ?? { help, tags, elements: [] };
        if (entry.elements.length >= MAX_ELEMENTS_PER_RULE || (isMainFrame && (await isAlreadyReported(session, custom, { ruleId: id, node })))) {
          continue;
        }
        const description = describeScannedElement(node);
        found.set(id, { ...entry, elements: [...entry.elements, isMainFrame ? description : `iframe > ${description}`] });
      }
    }
  }
  return { violations: found, isIncomplete };
}
