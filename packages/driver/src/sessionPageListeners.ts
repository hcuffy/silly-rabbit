/**
 * Runs inside the page (via addInitScript, re-injected on every navigation) — public Playwright
 * primitives only (exposeFunction/addInitScript), not codegen's internal recorder (session-replay-spec
 * §4.1: no exported API for that exists in the installed playwright-core, confirmed via audit).
 *
 * Written with `const` arrow-function bindings throughout, not function declarations — a named function
 * declaration here gets esbuild's `__name(fn, "name")` name-preservation wrapper under tsx/vitest's dev
 * transform, and that helper doesn't exist once this function's source is torn out by `.toString()` and
 * re-injected into the page in isolation (confirmed via a real `page.on("pageerror")` repro: "__name is
 * not defined", silently breaking every listener inside — arrow bindings don't trigger the wrapper).
 */
export const installPageListeners = (bindingName: string): void => {
  const INTERACTIVE_SELECTOR = [
    "button",
    "a[href]",
    "input",
    "select",
    "textarea",
    "summary",
    ...[
      "button",
      "link",
      "menuitem",
      "menuitemcheckbox",
      "menuitemradio",
      "tab",
      "checkbox",
      "radio",
      "switch",
      "option",
      "combobox",
      "treeitem",
    ].map((role) => `[role="${role}"]`),
  ].join(", ");

  const IMPLICIT_ROLE_BY_TAG: Record<string, string> = {
    BUTTON: "button",
    TEXTAREA: "textbox",
  };

  const ROLE_BY_INPUT_TYPE: Record<string, string> = {
    button: "button",
    submit: "button",
    reset: "button",
    image: "button",
    checkbox: "checkbox",
    radio: "radio",
    range: "slider",
    number: "spinbutton",
    search: "searchbox",
  };

  const DEFAULT_NAME_BY_INPUT_TYPE: Record<string, string> = { submit: "Submit", reset: "Reset" };

  const inferRole = (element: Element): string | undefined => {
    const explicit = element.getAttribute("role");
    if (explicit) {
      return explicit;
    }
    if (element.tagName === "A" && element.hasAttribute("href")) {
      return "link";
    }
    if (element instanceof HTMLInputElement) {
      if (element.list && ["text", "search", "email", "tel", "url"].includes(element.type)) {
        return "combobox";
      }
      return ROLE_BY_INPUT_TYPE[element.type] ?? "textbox";
    }
    if (element instanceof HTMLSelectElement) {
      return element.multiple || element.size > 1 ? "listbox" : "combobox";
    }
    return IMPLICIT_ROLE_BY_TAG[element.tagName];
  };

  const isToggle = (element: Element): element is HTMLInputElement =>
    element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio");

  const isChangeRecorded = (element: Element): boolean => {
    const control = element.closest("label")?.control ?? element.closest("select, input");
    return control !== null && (control instanceof HTMLSelectElement || isToggle(control));
  };

  const labelTextFor = (element: Element): string => {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement)) {
      return "";
    }
    const label = element.labels?.[0]?.cloneNode(true);
    if (!(label instanceof HTMLElement)) {
      return "";
    }
    label.querySelectorAll("input, select, textarea").forEach((control) => control.remove());
    return label.textContent?.trim() ?? "";
  };

  const collapseWhitespace = (text: string): string => text.replace(/\s+/g, " ").trim();

  const contentTextFor = (node: Node): string => {
    if (node instanceof Text) {
      return node.data;
    }
    if (!(node instanceof Element) || node.getAttribute("aria-hidden") === "true") {
      return "";
    }
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") {
      return "";
    }
    const ownName = node.getAttribute("aria-label") ?? (node instanceof HTMLImageElement ? node.alt : "");
    const text = ownName || Array.from(node.childNodes, contentTextFor).join("");
    return style.display === "inline" || style.display === "contents" ? text : ` ${text} `;
  };

  const labelledByTextFor = (element: Element): string => {
    const ids = element.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
    const root = element.getRootNode() as Document | ShadowRoot;
    return collapseWhitespace(ids.map((id) => root.getElementById(id)?.textContent ?? "").join(" "));
  };

  const ownTextFor = (element: Element): string => {
    if (element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
      return "";
    }
    if (element instanceof HTMLInputElement) {
      if (element.type === "image") {
        return element.alt;
      }
      return ROLE_BY_INPUT_TYPE[element.type] === "button" ? element.value || (DEFAULT_NAME_BY_INPUT_TYPE[element.type] ?? "") : "";
    }
    return Array.from(element.childNodes, contentTextFor).join("");
  };

  const accessibleNameFor = (element: Element): string => {
    const candidates = [
      () => labelledByTextFor(element),
      () => element.getAttribute("aria-label") ?? "",
      () => labelTextFor(element),
      () => ownTextFor(element),
      () => element.getAttribute("title") ?? "",
      () => element.getAttribute("alt") ?? "",
      () => element.getAttribute("placeholder") ?? "",
    ];
    for (const candidate of candidates) {
      const name = collapseWhitespace(candidate());
      if (name) {
        return name;
      }
    }
    return "";
  };

  const cssSelectorFor = (element: Element): string => {
    if (element.id) {
      return `#${CSS.escape(element.id)}`;
    }
    const parts: string[] = [];
    let current: Element | null = element;
    for (let depth = 0; current && depth < 4; depth++) {
      const tagName = current.tagName;
      let part = tagName.toLowerCase();
      const parent: Element | null = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((sibling) => sibling.tagName === tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(" > ");
  };

  const describeSelector = (
    element: Element,
  ): { selectorStrategy: "role"; role: string; accessibleName: string } | { selectorStrategy: "css"; cssSelector: string } => {
    const role = inferRole(element);
    const accessibleName = role ? accessibleNameFor(element) : "";
    if (role && accessibleName) {
      return { selectorStrategy: "role", role, accessibleName };
    }
    return { selectorStrategy: "css", cssSelector: cssSelectorFor(element) };
  };

  const report = (event: unknown): void => {
    (window as unknown as Record<string, ((payload: unknown) => void) | undefined>)[bindingName]?.(event);
  };

  const interactiveTargetFor = (domEvent: Event): Element | undefined => {
    const path = domEvent.composedPath().filter((node): node is Element => node instanceof Element);
    return path.find((element) => element.matches(INTERACTIVE_SELECTOR)) ?? path[0];
  };

  const isActivatedByClickOnEnter = (element: Element): boolean =>
    element.matches("button, a[href], summary") || (element instanceof HTMLInputElement && ROLE_BY_INPUT_TYPE[element.type] === "button");

  let isImplicitSubmissionPending = false;

  window.addEventListener(
    "keydown",
    (domEvent) => {
      if ((domEvent.key !== "Enter" && domEvent.key !== "Escape") || domEvent.repeat || domEvent.isComposing || domEvent.shiftKey) {
        return;
      }
      const target = interactiveTargetFor(domEvent);
      if (!target || (domEvent.key === "Enter" && isActivatedByClickOnEnter(target))) {
        return;
      }
      if (domEvent.key === "Enter") {
        isImplicitSubmissionPending = true;
        setTimeout(() => {
          isImplicitSubmissionPending = false;
        });
      }
      report({ action: "press", ...describeSelector(target), value: domEvent.key });
    },
    true,
  );

  window.addEventListener(
    "click",
    (domEvent) => {
      const target = interactiveTargetFor(domEvent);
      const isImplicitSubmissionClick = isImplicitSubmissionPending && domEvent.detail === 0;
      if (!target || isImplicitSubmissionClick || isChangeRecorded(target)) {
        return;
      }
      report({ action: "click", ...describeSelector(target) });
    },
    true,
  );

  window.addEventListener(
    "input",
    (domEvent) => {
      const target = domEvent.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || isToggle(target) || inferRole(target) === "button") {
        return;
      }
      // Never capture a real password value — redacted at the point of capture, in-browser, not after
      // (a recorded session may be against a real login form with a real credential).
      const isPassword = target instanceof HTMLInputElement && target.type === "password";
      report({ action: "fill", ...describeSelector(target), value: isPassword ? "[REDACTED]" : target.value });
    },
    true,
  );

  window.addEventListener(
    "change",
    (domEvent) => {
      const target = domEvent.target;
      if (target instanceof HTMLSelectElement) {
        const values = Array.from(target.selectedOptions, (option) => option.label);
        report({ action: "select", ...describeSelector(target), values });
      } else if (target instanceof Element && isToggle(target)) {
        report({ action: "check", ...describeSelector(target), value: String(target.checked) });
      }
    },
    true,
  );
};
