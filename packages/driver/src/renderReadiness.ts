import { normalizeUrl } from "@silly-rabbit/engine";
import type { Page } from "playwright";
import { findOpenedPanelIds, hasClosedPanel, SIDE_PANEL_SCRIPT, type SidePanel } from "./sidePanels.js";

const NEVER_COLLAPSE_IDS = /(?!)/;
const ELLIPSIS_LOADING_TEXT = /^(?:loading|please wait|bitte warten|wird geladen|lädt)\b.{0,40}?(?:…|\.{3})$/i;
const BARE_LOADING_TEXT = /^(?:loading|please wait|bitte warten|wird geladen|lädt)\.?$/i;
const BUSY_SELECTOR = '[aria-busy="true"], [role="progressbar"]:not([aria-valuenow]), progress:not([value])';
const SKELETON_CANDIDATE_SELECTOR = '[class*="skeleton" i]';

const CONTENT_PROBE = `(() => {
  const ignoredTags = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"];
  const mediaAndControlTags = ["IMG", "SVG", "CANVAS", "VIDEO", "IFRAME", "INPUT", "SELECT", "TEXTAREA", "BUTTON"];
  const transientRoles = ["alert", "status", "progressbar"];
  ${SIDE_PANEL_SCRIPT}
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
    for (const panel of visiblePanels()) {
      const found = { texts: [], lasting: [] };
      visit(panel, false, found);
      panels.push({ id: panelId(panel), texts: found.texts, content: found.lasting.join("\\n") });
    }
  }
  const panelIdsByUrl = Object.fromEntries(store.idsByUrl);
  return { documentStartedAt: performance.timeOrigin, url: location.href, texts, lasting, panels, panelIdsByUrl };
})()`;

interface ContentProbe {
  documentStartedAt: number;
  url: string;
  texts: string[];
  lasting: string[];
  panels: SidePanel[];
  panelIdsByUrl: Record<string, number[]>;
}

interface OpenedPanels {
  originRouteKey: string;
  ids: number[];
}

export interface RenderState {
  documentStartedAt: number;
  url: string;
  routeKey: string;
  content: string;
  isEmpty: boolean;
  isLoading: boolean;
  panels: SidePanel[];
  panelIdsByUrl: Record<string, number[]>;
  openedPanels?: OpenedPanels;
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
  const { documentStartedAt, url, texts, lasting, panels, panelIdsByUrl } = await page.evaluate<ContentProbe>(CONTENT_PROBE);
  const busyCount = (await page.locator(BUSY_SELECTOR).filter({ visible: true }).count()) + (await countSkeletonPlaceholders(page));

  return {
    documentStartedAt,
    url,
    routeKey,
    content: lasting.join("\n"),
    isEmpty: texts.length === 0 && lasting.length === 0,
    isLoading: busyCount > 0 || hasLoadingText(texts),
    panels,
    panelIdsByUrl,
  };
}

function openPanelsFromOrigin(current: RenderState, previous: RenderState, openedIds: number[]): OpenedPanels | undefined {
  const stillOpen = previous.openedPanels?.ids.filter((id) => current.panels.some((panel) => panel.id === id)) ?? [];
  const originRouteKey = stillOpen.length > 0 ? previous.openedPanels?.originRouteKey : previous.routeKey;
  const ids = [...stillOpen, ...openedIds];
  return ids.length > 0 && originRouteKey !== undefined ? { originRouteKey, ids } : undefined;
}

function closesPanelByReturning(current: RenderState, previous: RenderState, baselineIds: number[]): boolean {
  const opened = previous.openedPanels;
  return opened?.originRouteKey === current.routeKey && hasClosedPanel(current.panels, baselineIds, opened.ids);
}

function compareWithPreviousRoute(current: RenderState, previous: RenderState | undefined): RenderState | undefined {
  if (!previous || previous.documentStartedAt !== current.documentStartedAt) {
    return current;
  }
  if (previous.routeKey === current.routeKey) {
    return { ...current, openedPanels: previous.openedPanels };
  }
  if (previous.content !== current.content) {
    return current;
  }
  if (
    closesPanelByReturning(
      current,
      previous,
      previous.panels.map((panel) => panel.id),
    )
  ) {
    return current;
  }
  const baselineIds = current.panelIdsByUrl[previous.url] ?? previous.panels.map((panel) => panel.id);
  const openedIds = findOpenedPanelIds(current.panels, baselineIds, hasLoadingText);
  return openedIds.length > 0 ? { ...current, openedPanels: openPanelsFromOrigin(current, previous, openedIds) } : undefined;
}

export async function readRenderedState(page: Page): Promise<RenderState | undefined> {
  const current = await readRenderState(page).catch(() => undefined);
  if (!current || current.isEmpty || current.isLoading) {
    return undefined;
  }
  return compareWithPreviousRoute(current, renderedByPage.get(page));
}

export function rememberRenderedState(page: Page, state: RenderState): void {
  renderedByPage.set(page, state);
}
