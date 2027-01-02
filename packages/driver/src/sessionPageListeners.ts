import type { ElementDescriber } from "./sessionElementTypes.js";

export const installPageListeners = (bindingName: string): void => {
  const dom = (globalThis as unknown as { __sillyRabbitDom: ElementDescriber }).__sillyRabbitDom;

  const report = (event: Record<string, unknown>): void => {
    const frameSelectors = dom.frameSelectors();
    if (!frameSelectors) {
      return;
    }
    const binding = (window as unknown as Record<string, ((payload: unknown) => void) | undefined>)[bindingName];
    binding?.(frameSelectors.length > 0 ? { ...event, frameSelectors } : event);
  };

  const editingHostFor = (element: Element): HTMLElement | undefined => {
    if (!(element instanceof HTMLElement) || !element.isContentEditable) {
      return undefined;
    }
    let host = element;
    while (host.parentElement?.isContentEditable) {
      host = host.parentElement;
    }
    return host;
  };

  const isActivatedByClickOnEnter = (element: Element): boolean =>
    element.matches("button, a[href], summary") || (element instanceof HTMLInputElement && dom.roleByInputType[element.type] === "button");

  let isImplicitSubmissionPending = false;

  const shadowRoots = new Set<ShadowRoot>();

  const watchShadowRoot = (root: ShadowRoot): void => {
    if (!shadowRoots.has(root)) {
      shadowRoots.add(root);
      root.addEventListener("change", (domEvent) => reportChange(domEvent), true);
    }
  };

  const scanForPasswordFields = (domEvent: Event): void => {
    for (const node of domEvent.composedPath()) {
      if (node instanceof ShadowRoot) {
        watchShadowRoot(node);
      }
    }
    dom.rememberPasswordFields(document);
    for (const root of shadowRoots) {
      dom.rememberPasswordFields(root);
    }
  };

  for (const type of ["pointerdown", "mousedown", "keydown", "focusin", "click"]) {
    window.addEventListener(type, scanForPasswordFields, true);
  }

  window.addEventListener(
    "keydown",
    (domEvent) => {
      if ((domEvent.key !== "Enter" && domEvent.key !== "Escape") || domEvent.repeat || domEvent.isComposing || domEvent.shiftKey) {
        return;
      }
      const target = dom.interactiveTargetFor(domEvent);
      if (!target || (domEvent.key === "Enter" && isActivatedByClickOnEnter(target))) {
        return;
      }
      const selector = dom.describeSelector(target);
      if (domEvent.key === "Enter" && selector.selectorStrategy !== "role") {
        return;
      }
      if (domEvent.key === "Enter") {
        isImplicitSubmissionPending = true;
        setTimeout(() => {
          isImplicitSubmissionPending = false;
        });
      }
      report({ action: "press", ...selector, value: domEvent.key });
    },
    true,
  );

  window.addEventListener(
    "click",
    (domEvent) => {
      const target = dom.interactiveTargetFor(domEvent);
      const isImplicitSubmissionClick = isImplicitSubmissionPending && domEvent.detail === 0;
      if (!target || isImplicitSubmissionClick || dom.isChangeRecorded(target)) {
        return;
      }
      const selector = dom.describeSelector(target);
      if (selector.selectorStrategy === "css" && editingHostFor(target)) {
        return;
      }
      report({ action: "click", ...selector });
    },
    true,
  );

  window.addEventListener(
    "input",
    (domEvent) => {
      const target = dom.deepTarget(domEvent);
      if (!target) {
        return;
      }
      const editingHost = editingHostFor(target);
      if (editingHost) {
        const isBlankLineBreak = /^insert(Paragraph|LineBreak)$/.test(domEvent.inputType) && !editingHost.innerText.trim();
        if (isBlankLineBreak) {
          return;
        }
        report({ action: "fill", ...dom.describeSelector(editingHost), value: editingHost.innerText });
        return;
      }
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || dom.isToggle(target)) {
        return;
      }
      if (dom.inferRole(target) === "button" || target.type === "file") {
        return;
      }
      const isPassword = target instanceof HTMLInputElement && dom.isPasswordField(target);
      report({ action: "fill", ...dom.describeSelector(target), value: isPassword ? "[REDACTED]" : target.value });
    },
    true,
  );

  const reportChange = (domEvent: Event): void => {
    const target = dom.deepTarget(domEvent);
    if (target instanceof HTMLSelectElement) {
      const values = Array.from(target.selectedOptions, (option) => option.label);
      report({ action: "select", ...dom.describeSelector(target), values });
    } else if (target instanceof HTMLInputElement && target.type === "file") {
      const files = Array.from(target.files ?? []);
      report({
        action: "upload",
        selectorStrategy: "css",
        cssSelector: dom.cssSelectorFor(target),
        values: files.map((file) => file.name),
        mimeTypes: files.map((file) => file.type),
      });
    } else if (target && dom.isToggle(target)) {
      report({ action: "check", ...dom.describeSelector(target), value: String(target.checked) });
    }
  };

  window.addEventListener("change", reportChange, true);

  const attachShadow: (this: Element, init: ShadowRootInit) => ShadowRoot = Reflect.get(Element.prototype, "attachShadow");
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    const root = attachShadow.call(this, init);
    watchShadowRoot(root);
    return root;
  };
};
