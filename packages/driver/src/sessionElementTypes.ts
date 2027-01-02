export type ElementSelector = { selectorStrategy: "role"; role: string; accessibleName: string } | { selectorStrategy: "css"; cssSelector: string };

export interface ElementDescriber {
  accessibleNameFor: (element: Element) => string;
  cssSelectorFor: (element: Element) => string;
  deepTarget: (domEvent: Event) => Element | undefined;
  describeSelector: (element: Element) => ElementSelector;
  frameSelectors: () => string[] | undefined;
  inferRole: (element: Element) => string | undefined;
  interactiveTargetFor: (domEvent: Event) => Element | undefined;
  isChangeRecorded: (element: Element) => boolean;
  isPasswordField: (element: HTMLInputElement) => boolean;
  isToggle: (element: Element) => element is HTMLInputElement;
  rememberPasswordFields: (root: Document | ShadowRoot) => void;
  roleByInputType: Record<string, string>;
}
