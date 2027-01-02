export const installElementDescriber = (sensitiveFieldPattern: string): void => {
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
    return control !== null && (control instanceof HTMLSelectElement || isToggle(control) || (control as HTMLInputElement).type === "file");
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
    if (node instanceof HTMLBRElement) {
      return " ";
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

  const containerLabelFor = (element: Element): string | undefined => {
    const container = element.closest("li, tr, article, fieldset, section, [role='listitem'], [role='row'], [data-testid]");
    const leaves = Array.from(container?.querySelectorAll("*") ?? []).filter(
      (node) => node.children.length === 0 && !node.closest(INTERACTIVE_SELECTOR) && collapseWhitespace(node.textContent ?? "") !== "",
    );
    const label = leaves.find((node) => node.matches("h1, h2, h3, h4, h5, h6, legend, [role='heading']")) ?? leaves[0];
    return label ? collapseWhitespace(label.textContent ?? "") : undefined;
  };

  const repetitionContextFor = (element: Element, role: string, accessibleName: string) => {
    const root = element.getRootNode() as Document | ShadowRoot;
    const peers = Array.from(root.querySelectorAll(INTERACTIVE_SELECTOR)).filter(
      (peer) => peer.checkVisibility({ checkVisibilityCSS: true }) && inferRole(peer) === role && accessibleNameFor(peer) === accessibleName,
    );
    const matchIndex = peers.indexOf(element);
    if (peers.length < 2 || matchIndex < 0) {
      return {};
    }
    const testId = element.closest("[data-testid]")?.getAttribute("data-testid") ?? undefined;
    const containerLabel = containerLabelFor(element);
    return { matchIndex, matchCount: peers.length, ...(testId ? { testId } : {}), ...(containerLabel ? { containerLabel } : {}) };
  };

  const describeTarget = (
    element: Element,
  ): { selectorStrategy: "role"; role: string; accessibleName: string } | { selectorStrategy: "css"; cssSelector: string } => {
    const role = inferRole(element);
    const accessibleName = role ? accessibleNameFor(element) : "";
    if (role && accessibleName) {
      return { selectorStrategy: "role", role, accessibleName };
    }
    return { selectorStrategy: "css", cssSelector: cssSelectorFor(element) };
  };

  const describeSelector = (element: Element) => {
    const target = describeTarget(element);
    return target.selectorStrategy === "role" ? { ...target, ...repetitionContextFor(element, target.role, target.accessibleName) } : target;
  };

  const sensitivePattern = new RegExp(sensitiveFieldPattern, "i");
  const seenPasswordSelectors = new Set<string>();
  const seenPasswordElements = new WeakSet<Element>();

  const deepTarget = (domEvent: Event): Element | undefined => domEvent.composedPath().find((node): node is Element => node instanceof Element);

  const interactiveTargetFor = (domEvent: Event): Element | undefined => {
    const path = domEvent.composedPath().filter((node): node is Element => node instanceof Element);
    return path.find((element) => element.matches(INTERACTIVE_SELECTOR)) ?? path[0];
  };

  const rememberPasswordField = (element: Element): void => {
    seenPasswordElements.add(element);
    seenPasswordSelectors.add(JSON.stringify(describeTarget(element)));
  };

  const rememberPasswordFields = (root: Document | ShadowRoot): void => {
    root.querySelectorAll('input[type="password"]').forEach(rememberPasswordField);
  };

  const isPasswordField = (element: HTMLInputElement): boolean => {
    if (element.type === "password") {
      rememberPasswordField(element);
      return true;
    }
    const hints = [element.name, element.id, element.getAttribute("autocomplete"), element.getAttribute("aria-label"), element.placeholder];
    return (
      seenPasswordElements.has(element) ||
      seenPasswordSelectors.has(JSON.stringify(describeTarget(element))) ||
      [...hints, labelTextFor(element)].some((hint) => sensitivePattern.test(hint ?? ""))
    );
  };

  const frameSelectors = (): string[] | undefined => {
    const selectors: string[] = [];
    let current: Window = window;
    while (current !== current.top) {
      const frame = current.frameElement;
      if (!frame) {
        return undefined;
      }
      const attribute = ["id", "name", "title"].find((name) => frame.getAttribute(name));
      selectors.unshift(attribute ? `iframe[${attribute}="${CSS.escape(frame.getAttribute(attribute) ?? "")}"]` : cssSelectorFor(frame));
      current = current.parent;
    }
    return selectors;
  };

  (globalThis as unknown as { __sillyRabbitDom: unknown }).__sillyRabbitDom = {
    accessibleNameFor,
    cssSelectorFor,
    deepTarget,
    describeSelector,
    frameSelectors,
    inferRole,
    interactiveTargetFor,
    isChangeRecorded,
    isPasswordField,
    isToggle,
    rememberPasswordFields,
    roleByInputType: ROLE_BY_INPUT_TYPE,
  };
};
