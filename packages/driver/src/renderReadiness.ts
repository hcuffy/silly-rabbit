import { normalizeUrl } from "@silly-rabbit/engine";
import type { Page } from "playwright";

const NEVER_COLLAPSE_IDS = /(?!)/;
const ELLIPSIS_LOADING_TEXT = /^(?:loading|please wait|bitte warten|wird geladen|lädt)\b.{0,40}?(?:…|\.{3})$/i;
const BARE_LOADING_TEXT = /^(?:loading|please wait|bitte warten|wird geladen|lädt)\.?$/i;
const BUSY_SELECTOR = '[aria-busy="true"], [role="progressbar"]:not([aria-valuenow]), progress:not([value])';
const SKELETON_CANDIDATE_SELECTOR = '[class*="skeleton" i]';

const CONTENT_PROBE = `(() => {
  const ignoredTags = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"];
  const mediaAndControlTags = ["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "INPUT", "SELECT", "TEXTAREA", "BUTTON"];
  const transientRoles = ["alert", "status", "progressbar"];
  const texts = [];
  const lasting = [];
  const visit = (node, insideTransient) => {
    const isElement = node.nodeType === Node.ELEMENT_NODE;
    if (isElement && (ignoredTags.includes(node.tagName) || getComputedStyle(node).display === "none")) {
      return;
    }
    const transient = insideTransient || (isElement && transientRoles.includes(node.getAttribute("role")));
    const ownText = Array.from(node.childNodes)
      .filter((child) => child.nodeType === Node.TEXT_NODE)
      .map((child) => child.textContent)
      .join("")
      .replace(/\\s+/g, " ")
      .trim();
    if (ownText && getComputedStyle(isElement ? node : node.host).visibility === "visible") {
      texts.push(ownText);
      if (!transient) {
        lasting.push(ownText);
      }
    }
    if (isElement && !transient && mediaAndControlTags.includes(node.tagName.toUpperCase())) {
      lasting.push("<" + node.tagName + " " + (node.getAttribute("src") ?? "") + ">");
    }
    if (node.shadowRoot) {
      visit(node.shadowRoot, transient);
    }
    for (const child of node.children) {
      visit(child, transient);
    }
  };
  const root = document.querySelector("main, [role=main]") ?? document.body;
  if (root) {
    visit(root, false);
    for (const dialog of document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
      if (!root.contains(dialog) && dialog.checkVisibility({ visibilityProperty: true })) {
        visit(dialog, false);
      }
    }
  }
  return { documentStartedAt: performance.timeOrigin, texts, lasting };
})()`;

interface ContentProbe {
  documentStartedAt: number;
  texts: string[];
  lasting: string[];
}

export interface RenderState {
  documentStartedAt: number;
  routeKey: string;
  content: string;
  isEmpty: boolean;
  isLoading: boolean;
}

const renderedByPage = new WeakMap<Page, RenderState>();

function hasLoadingText(texts: string[]): boolean {
  const [onlyText = ""] = texts;
  return texts.some((text) => ELLIPSIS_LOADING_TEXT.test(text)) || (texts.length === 1 && BARE_LOADING_TEXT.test(onlyText));
}

async function countSkeletonPlaceholders(page: Page): Promise<number> {
  return page
    .locator(SKELETON_CANDIDATE_SELECTOR)
    .filter({ visible: true })
    .evaluateAll(
      (elements) =>
        elements.filter((element) => {
          const visibleText = element instanceof HTMLElement ? element.innerText : (element.textContent ?? "");
          return (
            visibleText.trim() === "" &&
            Array.from(element.classList).some(
              (name) => /(?:^|[-_]|[a-z](?=S))[Ss]keleton(?![a-z])/.test(name) && !/^(?:no|non|not|without)[-_]/i.test(name),
            )
          );
        }).length,
    );
}

async function readRenderState(page: Page): Promise<RenderState> {
  const routeKey = normalizeUrl(page.url(), NEVER_COLLAPSE_IDS);
  const { documentStartedAt, texts, lasting } = await page.evaluate<ContentProbe>(CONTENT_PROBE);
  const busyCount = (await page.locator(BUSY_SELECTOR).filter({ visible: true }).count()) + (await countSkeletonPlaceholders(page));

  return {
    documentStartedAt,
    routeKey,
    content: lasting.join("\n"),
    isEmpty: texts.length === 0 && lasting.length === 0,
    isLoading: busyCount > 0 || hasLoadingText(texts),
  };
}

function showsPreviousRoute(state: RenderState, previous: RenderState | undefined): boolean {
  return (
    previous !== undefined &&
    previous.documentStartedAt === state.documentStartedAt &&
    previous.routeKey !== state.routeKey &&
    previous.content === state.content
  );
}

export async function readRenderedState(page: Page): Promise<RenderState | undefined> {
  const state = await readRenderState(page).catch(() => undefined);
  if (!state || state.isEmpty || state.isLoading || showsPreviousRoute(state, renderedByPage.get(page))) {
    return undefined;
  }
  return state;
}

export function rememberRenderedState(page: Page, state: RenderState): void {
  renderedByPage.set(page, state);
}
