export const SIDE_PANEL_SCRIPT = `
  const dialogSelector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const sidePanelSelector = "aside, [role=complementary]";
  const store = (globalThis[Symbol.for("silly-rabbit.sidePanels")] ??= { ids: new WeakMap(), idsByUrl: new Map(), nextId: 0 });
  const visiblePanels = () => {
    const root = document.querySelector("main, [role=main]") ?? document.body;
    if (!root) {
      return [];
    }
    return Array.from(document.querySelectorAll(sidePanelSelector)).filter(
      (panel) =>
        !root.contains(panel) &&
        !panel.contains(root) &&
        !panel.parentElement.closest(sidePanelSelector) &&
        !panel.closest(dialogSelector) &&
        panel.checkVisibility({ visibilityProperty: true }),
    );
  };
  const panelId = (panel) => {
    if (!store.ids.has(panel)) {
      store.nextId += 1;
      store.ids.set(panel, store.nextId);
    }
    return store.ids.get(panel);
  };
  const recordPanels = () => store.idsByUrl.set(location.href, visiblePanels().map(panelId));
  if (!store.observer) {
    store.observer = new MutationObserver(recordPanels);
    store.observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }
  recordPanels();
`;

export interface SidePanel {
  id: number;
  texts: string[];
  content: string;
}

export function findOpenedPanelIds(panels: SidePanel[], baselineIds: number[], isLoading: (texts: string[]) => boolean): number[] {
  if (panels.length <= baselineIds.length) {
    return [];
  }
  return panels.filter((panel) => !baselineIds.includes(panel.id) && panel.content !== "" && !isLoading(panel.texts)).map((panel) => panel.id);
}

export function hasClosedPanel(panels: SidePanel[], baselineIds: number[], openedIds: number[]): boolean {
  return panels.length < baselineIds.length && openedIds.some((id) => !panels.some((panel) => panel.id === id));
}
