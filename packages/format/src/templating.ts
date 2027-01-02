import { visit } from "yaml";
import type { FormatError } from "./errors.js";
import { locationOfOffset, type SourceDocument } from "./sourceDocument.js";

export type EnvironmentVariables = Readonly<Record<string, string | undefined>>;

export interface TemplatingResult {
  errors: FormatError[];
  variableNames: string[];
}

export const PARAMETER_EXPRESSION = /\{\{\s*params\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
const SINGLE_PARAMETER_EXPRESSION = /^\{\{\s*params\.[A-Za-z_][A-Za-z0-9_-]*\s*\}\}$/;
const ANY_EXPRESSION = /\{\{[\s\S]*?\}\}/g;
const ENV_EXPRESSION = /\{\{\s*env\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const SINGLE_ENV_EXPRESSION = /^\{\{\s*env\.[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/;

function lookupVariable(environment: EnvironmentVariables, name: string): string | undefined {
  return Object.hasOwn(environment, name) ? environment[name] : undefined;
}

export function applyEnvironmentTemplating(source: SourceDocument, environment: EnvironmentVariables, allowParameters = false): TemplatingResult {
  const errors: FormatError[] = [];
  const variableNames = new Set<string>();

  visit(source.document, {
    Scalar(key, node) {
      if (key === "key" || typeof node.value !== "string" || !node.value.includes("{{")) {
        return;
      }
      const [start = 0, end = 0] = node.range ?? [];
      const rawText = source.text.slice(start, end);
      const report = (expression: string, message: string): void => {
        const offset = start + Math.max(rawText.indexOf(expression), 0);
        errors.push({ file: source.file, ...locationOfOffset(source, offset), message });
      };

      const expressions = [...node.value.matchAll(ANY_EXPRESSION)].map((match) => match[0]);
      for (const expression of expressions) {
        const supported = SINGLE_ENV_EXPRESSION.test(expression) || (allowParameters && SINGLE_PARAMETER_EXPRESSION.test(expression));
        if (!supported) {
          report(expression, `unsupported template expression ${expression}; only {{ env.NAME }} is supported`);
        }
      }
      if (node.value.split("{{").length - 1 > expressions.length) {
        report("{{", "unterminated template expression: a {{ has no closing }}");
      }

      node.value = node.value.replace(ENV_EXPRESSION, (expression, name: string) => {
        variableNames.add(name);
        const value = lookupVariable(environment, name);
        if (value === undefined) {
          report(expression, `environment variable ${name} is not set`);
          return "";
        }
        return value;
      });
    },
  });

  return { errors, variableNames: [...variableNames].sort() };
}
