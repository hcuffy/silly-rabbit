import type { AuditSignal } from "@silly-rabbit/engine";

export type AccessibilityRule = "image-alt-missing" | "control-name-missing" | "button-link-name-missing" | "document-language-missing";

export interface Violation {
  summary: string;
  elements?: string[];
}

export interface CustomFindings {
  violations: Map<string, Violation>;
  reportedNodes: Map<AccessibilityRule, Set<number>>;
}

export interface ScannedElement {
  tag: string;
  attributes: Record<string, string>;
}

export interface ScannedNode extends ScannedElement {
  selectorPath: string[];
}

export interface ScannedRule {
  id: string;
  help: string;
  tags: string[];
  nodes: ScannedNode[];
}

export interface AxeViolations {
  violations: Map<string, AxeRuleElements>;
  isIncomplete: boolean;
}

export interface AccessibilityInspection {
  signals: AuditSignal[];
  isIncomplete: boolean;
}

export interface AxeRuleElements {
  help: string;
  tags: string[];
  elements: string[];
}
