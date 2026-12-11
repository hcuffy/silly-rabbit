import { visit } from "yaml";
import type { FormatError } from "./errors.js";
import { locationOfOffset, type SourceDocument } from "./sourceDocument.js";

const KEY_PREFIX_PATTERNS = [
  /(?<![A-Za-z0-9/._-])sk-[A-Za-z0-9_-]{20,}/,
  /AIza[0-9A-Za-z_-]{30,}/,
  /(?<![A-Za-z0-9/._-])(?:gsk|xai|pplx)[-_][A-Za-z0-9]{20,}/,
];
const LONG_TOKEN = /^[A-Za-z0-9]{32,}$/;

export function looksLikeApiKey(value: string): boolean {
  if (KEY_PREFIX_PATTERNS.some((pattern) => pattern.test(value))) {
    return true;
  }
  return LONG_TOKEN.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
}

export function findApiKeyLikeValues(source: SourceDocument): FormatError[] {
  const errors: FormatError[] = [];
  visit(source.document, {
    Scalar(_key, node) {
      if (typeof node.value !== "string" || !looksLikeApiKey(node.value)) {
        return;
      }
      const { line, column } = locationOfOffset(source, node.range?.[0] ?? 0);
      errors.push({
        file: source.file,
        line,
        column,
        message:
          "this value looks like an API key. Config files never hold keys: set the key in an environment variable and give its name as apiKeyEnv",
      });
    },
  });
  return errors;
}
