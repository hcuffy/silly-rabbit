import type { ElementDescriber } from "./sessionElementTypes.js";

export const installOutcomeListeners = (bindingName: string): void => {
  const dom = (globalThis as unknown as { __sillyRabbitDom: ElementDescriber }).__sillyRabbitDom;
  const SETTLE_DELAY_MS = 400;
  const MAXIMUM_ENTRIES = 5;
  const IGNORED_CONTAINERS = "nav, header, footer, aside, select, option, script, style, noscript, textarea, [aria-hidden='true'], [contenteditable]";

  const VOLATILE_TEXT = new RegExp(
    ["\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}", "\\b\\d{1,2}:\\d{2}(:\\d{2})?\\b", "\\b\\d+ (seconds?|minutes?|hours?) ago\\b"].join("|"),
    "i",
  );
  const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?";
  const DATE_TEXT = new RegExp(
    [
      "\\b\\d{4}-\\d{2}-\\d{2}\\b",
      "\\b\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}\\b",
      `\\b${MONTH} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}\\b`,
      `\\b\\d{1,2}\\.? ${MONTH},? \\d{4}\\b`,
    ].join("|"),
    "g",
  );
  const GENERATED_ID = new RegExp(
    [
      "\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b",
      "(?<=#)\\d{3,}\\b",
      "(?<![$€£¥.,\\d])\\b\\d{6,}\\b(?![.,]\\d| ?[$€£¥])",
    ].join("|"),
    "gi",
  );
  const maskGenerated = (text: string): string => text.replace(GENERATED_ID, "<ID>").replace(DATE_TEXT, "<DATE>");

  const isVisible = (element: Element): boolean =>
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.getClientRects().length > 0;

  const stableTexts = (selector: string, accept: (element: Element) => boolean, read: (element: Element) => string): string[] => {
    const texts = Array.from(document.querySelectorAll(selector))
      .filter((element) => accept(element) && isVisible(element))
      .map((element) => maskGenerated(read(element).replace(/\s+/g, " ").trim()))
      .filter((text) => (text.length >= 3 || /\d/.test(text)) && text.length <= 80 && !VOLATILE_TEXT.test(text));
    return [...new Set(texts)];
  };

  const headingsNow = (): string[] =>
    stableTexts("h1, h2, h3, h4, h5, h6, [role='heading']", (element) => !element.closest("[aria-hidden='true']"), dom.accessibleNameFor);

  const textsNow = (): string[] =>
    stableTexts(
      "body *",
      (element) => element.children.length === 0 && !element.closest(IGNORED_CONTAINERS) && !element.closest("button, a, label"),
      (element) => element.textContent ?? "",
    );

  let textsBeforeAction = new Set<string>();
  let pending: ReturnType<typeof setTimeout> | undefined;

  const report = (): void => {
    clearTimeout(pending);
    pending = undefined;
    const frameSelectors = dom.frameSelectors();
    if (!frameSelectors || !document.body) {
      return;
    }
    const headings = headingsNow().slice(0, MAXIMUM_ENTRIES);
    const texts = textsNow()
      .filter((text) => !textsBeforeAction.has(text) && !headings.includes(text))
      .slice(0, MAXIMUM_ENTRIES);
    const hasAlert = Array.from(document.querySelectorAll("[role='alert']")).some(
      (alert) => isVisible(alert) && (alert.textContent ?? "").trim() !== "",
    );
    const binding = (window as unknown as Record<string, ((payload: unknown) => void) | undefined>)[bindingName];
    binding?.({ action: "outcome", headings, texts, hasAlert, ...(frameSelectors.length > 0 ? { frameSelectors } : {}) });
  };

  const flush = (): void => {
    if (pending !== undefined) {
      report();
    }
  };

  const schedule = (): void => {
    clearTimeout(pending);
    pending = setTimeout(report, SETTLE_DELAY_MS);
  };

  const beforeAction = (domEvent: Event): void => {
    if (domEvent instanceof KeyboardEvent && domEvent.key !== "Enter" && domEvent.key !== "Escape") {
      return;
    }
    flush();
    textsBeforeAction = new Set(textsNow());
    schedule();
  };

  for (const type of ["click", "keydown", "input", "change"]) {
    window.addEventListener(type, beforeAction, true);
  }

  const watchDocument = (): void => {
    new MutationObserver(schedule).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    schedule();
  };

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", watchDocument);
  } else {
    watchDocument();
  }

  (globalThis as unknown as { __sillyRabbitFlushOutcome: () => void }).__sillyRabbitFlushOutcome = flush;
};
