const ICON_GLYPHS = /[\uE000-\uF8FF]/g;
const ICON_GLYPHS_OR_SPACE = "[\\uE000-\\uF8FF\\s]*";
const WORD_SEPARATOR = "[\\uE000-\\uF8FF\\s]+";

function escapeRegExpCharacters(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function namePattern(name: string): string {
  const words = name.replaceAll(ICON_GLYPHS, " ").trim().split(/\s+/);
  return words.map(escapeRegExpCharacters).join(WORD_SEPARATOR) || escapeRegExpCharacters(name);
}

export function exactName(name: string): RegExp {
  return new RegExp(`^${ICON_GLYPHS_OR_SPACE}${namePattern(name)}${ICON_GLYPHS_OR_SPACE}$`);
}

const RECORDED_PLACEHOLDERS: ReadonlyArray<readonly [string, string]> = [
  [escapeRegExpCharacters("[REDACTED]"), ".+?"],
  ["<ID>", "[\\w-]+"],
  ["<DATE>", ".+?"],
];

export function recordedName(name: string): RegExp {
  const source = RECORDED_PLACEHOLDERS.reduce(
    (pattern, [placeholder, wildcard]) => pattern.replaceAll(placeholder, wildcard),
    exactName(name).source,
  );
  return new RegExp(source);
}

export function hasRecordedPlaceholder(text: string): boolean {
  return /\[REDACTED\]|<ID>|<DATE>/.test(text);
}

export function looseName(name: string): RegExp {
  return new RegExp(namePattern(name), "i");
}
