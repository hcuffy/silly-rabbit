import { assertNotDestructive, DEFAULT_DESTRUCTIVE_PATTERNS, SafetyViolation } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import type { CharterStep } from "./types.js";

const MAX_MENTIONED_LINKS = 10;
const MIN_LINK_NAME_LENGTH = 3;

export interface MentionedLinkOptions {
  page: Page;
  charter: string;
  pendingSteps: readonly CharterStep[];
  options: { baseUrl: string; maxSteps?: number };
}

function isMentioned(charter: string, linkName: string): boolean {
  const escaped = linkName.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\p{L}\p{N}])${escaped}(?![\p{L}\p{N}])`, "iu").test(charter);
}

function isSafeLink(accessibleName: string): boolean {
  try {
    assertNotDestructive({ role: "link", accessibleName }, DEFAULT_DESTRUCTIVE_PATTERNS);
    return true;
  } catch (error) {
    if (error instanceof SafetyViolation) {
      return false;
    }
    throw error;
  }
}

export async function findMentionedLinkSteps(options: MentionedLinkOptions): Promise<CharterStep[]> {
  const { page, charter, pendingSteps } = options;
  const { baseUrl, maxSteps = Infinity } = options.options;
  const plannedPaths = new Set(pendingSteps.flatMap((step) => (step.kind === "navigate" ? [step.path] : [])));
  const linkLimit = Math.min(MAX_MENTIONED_LINKS, Math.max(0, maxSteps - plannedPaths.size));
  const root = new URL(baseUrl).href.replace(/\/$/, "");
  const links = await page.getByRole("link").evaluateAll((anchors) =>
    anchors.map((anchor) => ({
      name: (anchor.getAttribute("aria-label") ?? anchor.textContent ?? "").trim(),
      href: anchor instanceof HTMLAnchorElement ? anchor.href : "",
    })),
  );
  const paths = links
    .filter(({ name, href }) => name.length >= MIN_LINK_NAME_LENGTH && href.startsWith(`${root}/`) && isMentioned(charter, name) && isSafeLink(name))
    .map(({ href }) => href.slice(root.length))
    .filter((path) => path !== "/" && !plannedPaths.has(path));
  return [...new Set(paths)].slice(0, linkLimit).map((path) => ({ kind: "navigate", path }));
}
