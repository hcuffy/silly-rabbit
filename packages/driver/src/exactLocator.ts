const ICON_GLYPHS = /[\uE000-\uF8FF]/g;
const ICON_GLYPHS_OR_SPACE = "[\\uE000-\\uF8FF\\s]*";

function escapeRegExpCharacters(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

export function exactName(name: string): RegExp {
  const words = name.replaceAll(ICON_GLYPHS, " ").trim().split(/\s+/);
  const body = words.map(escapeRegExpCharacters).join("\\s+") || escapeRegExpCharacters(name);
  return new RegExp(`^${ICON_GLYPHS_OR_SPACE}${body}${ICON_GLYPHS_OR_SPACE}$`);
}
