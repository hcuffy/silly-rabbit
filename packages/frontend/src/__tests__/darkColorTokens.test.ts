import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf-8");

function declarations(pattern: RegExp): Map<string, string> {
  const body = css.match(pattern)?.[1] ?? "";
  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? "", match[2] ?? ""]));
}

const light = declarations(/^:root \{([^}]*)\}/m);
const explicitDark = declarations(/^:root\[data-theme="dark"\] \{([^}]*)\}/m);
const systemDark = declarations(/:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/);

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const values = [foreground, background].map((token) => luminance(explicitDark.get(token) ?? ""));
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

const SURFACES = ["bg", "surface", "surface-alt"];
const TINTS = ["critical", "pass", "warning", "neutral"];

const TEXT_PAIRS: [string, string][] = [
  ...["text", "text-muted", "accent", "accent-hover", ...TINTS.map((tint) => `tint-${tint}-text`)].flatMap((foreground) =>
    SURFACES.map((surface): [string, string] => [foreground, surface]),
  ),
  ...TINTS.flatMap((tint): [string, string][] => [
    [`tint-${tint}-text`, `tint-${tint}-bg`],
    ["text", `tint-${tint}-bg`],
    ["text-muted", `tint-${tint}-bg`],
  ]),
  ["tint-critical-text", "tint-critical-bg-hover"],
  ["on-accent", "accent"],
  ["on-accent", "accent-hover"],
];

const NON_TEXT_PAIRS: [string, string][] = SURFACES.flatMap((surface): [string, string][] => [
  ["control-border", surface],
  ["accent", surface],
]);

describe("dark-theme tokens", () => {
  it("keeps the OS-preference block identical to the explicit dark block", () => {
    expect([...systemDark]).toEqual([...explicitDark]);
  });

  it("overrides every color token the light theme defines", () => {
    const lightColors = [...light].filter(([, value]) => value.startsWith("#") || value.startsWith("rgba")).map(([name]) => name);
    expect([...explicitDark.keys()].sort()).toEqual(lightColors.sort());
  });

  it.each(TEXT_PAIRS)("--%s on --%s clears 4.5:1", (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT_PAIRS)("--%s against --%s clears 3:1", (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3);
  });

  it("colors placeholders with --text-muted at full opacity, which clears 4.5:1 on inputs", () => {
    const placeholder = css.match(/^::placeholder \{([^}]*)\}/m)?.[1];

    expect(placeholder).toContain("color: var(--text-muted);");
    expect(placeholder).toContain("opacity: 1;");
    expect(contrast("text-muted", "surface")).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves no literal color outside the token blocks except the video letterbox", () => {
    const rules = css.replace(/^:root[^{]*\{[^}]*\}/gm, "").replace(/:root:not\([^{]*\{[^}]*\}/g, "");
    expect(rules.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)).toEqual(["#000"]);
  });
});
