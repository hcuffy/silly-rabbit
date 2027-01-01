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
  const dialogSelector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const sidePanelSelector = "aside, [role=complementary]";
  const panelIds = (globalThis[Symbol.for("silly-rabbit.sidePanelIds")] ??= new WeakMap());
  const texts = [];
  const lasting = [];
  const panels = [];
  const visit = (node, insideTransient, found) => {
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
      found.texts.push(ownText);
      if (!transient) {
        found.lasting.push(ownText);
      }
    }
    if (isElement && !transient && mediaAndControlTags.includes(node.tagName.toUpperCase())) {
      found.lasting.push("<" + node.tagName + " " + (node.getAttribute("src") ?? "") + ">");
    }
    if (node.shadowRoot) {
      visit(node.shadowRoot, transient, found);
    }
    for (const child of node.children) {
      visit(child, transient, found);
    }
  };
  const root = document.querySelector("main, [role=main]") ?? document.body;
  if (root) {
    visit(root, false, { texts, lasting });
    for (const dialog of document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
      if (!root.contains(dialog) && dialog.checkVisibility({ visibilityProperty: true })) {
        visit(dialog, false, { texts, lasting });
      }
    }
    for (const panel of document.querySelectorAll(sidePanelSelector)) {
      const countedElsewhere =
        root.contains(panel) || panel.contains(root) || panel.parentElement.closest(sidePanelSelector) || panel.closest(dialogSelector);
      if (countedElsewhere || !panel.checkVisibility({ visibilityProperty: true })) {
        continue;
      }
      const found = { texts: [], lasting: [] };
      visit(panel, false, found);
      if (found.lasting.length > 0) {
        if (!panelIds.has(panel)) {
          panelIds.set(panel, crypto.randomUUID?.() ?? String(Math.random()));
        }
        panels.push({ id: panelIds.get(panel), texts: found.texts, content: found.lasting.join("\\n") });
      }
    }
  }
  return { documentStartedAt: performance.timeOrigin, texts, lasting, panels };
})()`;

interface SidePanel {
  id: string;
  texts: string[];
  content: string;
}

interface ContentProbe {
  documentStartedAt: number;
  texts: string[];
  lasting: string[];
  panels: SidePanel[];
}

export interface RenderState {
  documentStartedAt: number;
  routeKey: string;
  content: string;
  isEmpty: boolean;
  isLoading: boolean;
  panels: SidePanel[];
  carriedPanels: SidePanel[];
  openedPanelCount: number;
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

function panelsCarriedIntoRoute(current: RenderState, previous: RenderState | undefined): SidePanel[] {
  if (!previous || previous.documentStartedAt !== current.documentStartedAt) {
    return current.panels;
  }
  return previous.routeKey === current.routeKey ? previous.carriedPanels : previous.panels;
}

function countOpenedPanels(panels: SidePanel[], carriedPanels: SidePanel[]): number {
  return panels.filter(
    (panel) => !hasLoadingText(panel.texts) && !carriedPanels.some((carried) => carried.id === panel.id || carried.content === panel.content),
  ).length;
}

async function readRenderState(page: Page): Promise<RenderState> {
  const routeKey = normalizeUrl(page.url(), NEVER_COLLAPSE_IDS);
  const { documentStartedAt, texts, lasting, panels } = await page.evaluate<ContentProbe>(CONTENT_PROBE);
  const busyCount = (await page.locator(BUSY_SELECTOR).filter({ visible: true }).count()) + (await countSkeletonPlaceholders(page));

  return {
    documentStartedAt,
    routeKey,
    content: lasting.join("\n"),
    isEmpty: texts.length === 0 && lasting.length === 0,
    isLoading: busyCount > 0 || hasLoadingText(texts),
    panels,
    carriedPanels: [],
    openedPanelCount: 0,
  };
}

function showsPreviousRoute(state: RenderState, previous: RenderState | undefined): boolean {
  return (
    previous !== undefined &&
    previous.documentStartedAt === state.documentStartedAt &&
    previous.routeKey !== state.routeKey &&
    previous.content === state.content &&
    state.openedPanelCount === 0
  );
}

export async function readRenderedState(page: Page): Promise<RenderState | undefined> {
  const current = await readRenderState(page).catch(() => undefined);
  if (!current || current.isEmpty || current.isLoading) {
    return undefined;
  }
  const previous = renderedByPage.get(page);
  const carriedPanels = panelsCarriedIntoRoute(current, previous);
  const state = { ...current, carriedPanels, openedPanelCount: countOpenedPanels(current.panels, carriedPanels) };
  return showsPreviousRoute(state, previous) ? undefined : state;
}

export function rememberRenderedState(page: Page, state: RenderState): void {
  renderedByPage.set(page, state);
}
