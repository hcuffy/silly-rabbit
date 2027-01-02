import type { AuditSeverity, AuditSignal } from "@silly-rabbit/engine";

export type AccessibilityRule = "image-alt-missing" | "control-name-missing" | "button-link-name-missing" | "document-language-missing";

export interface Violation {
  summary: string;
  severity: AuditSeverity;
  elements?: string[];
}

export interface CustomFindings {
  violations: Map<string, Violation>;
  reportedNodes: Map<AccessibilityRule, Set<number>>;
}

export interface ElementContext {
  text: string;
  labels: string[];
  ancestry: string;
  position: string;
}

export interface ScannedElement {
  tag: string;
  attributes: Record<string, string>;
  context: ElementContext;
}

export interface ScannedNode extends ScannedElement {
  selectorPath: string[];
}

export interface ScannedRule {
  id: string;
  help: string;
  impact: string;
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
  severity: AuditSeverity;
  tags: string[];
  elements: string[];
}
