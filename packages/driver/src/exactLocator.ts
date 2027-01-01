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

export function looseName(name: string): RegExp {
  return new RegExp(namePattern(name), "i");
}
