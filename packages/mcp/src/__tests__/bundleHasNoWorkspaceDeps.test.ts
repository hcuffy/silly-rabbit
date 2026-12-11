import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDirectory = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("published @silly-rabbit/mcp surface (mcp-ephemeral-mode-spec §6)", () => {
  it("package.json dependencies contain zero @silly-rabbit/* entries", async () => {
    const raw = await readFile(join(packageDirectory, "package.json"), "utf8");
    const manifest = JSON.parse(raw) as { dependencies?: Record<string, string> };
    const names = Object.keys(manifest.dependencies ?? {});
    expect(names.filter((name) => name.startsWith("@silly-rabbit/"))).toEqual([]);
  });

  it("tsup dist has no leftover workspace package imports", async () => {
    const bundled = await readFile(join(packageDirectory, "dist/index.js"), "utf8");
    const withoutTemplates = bundled.replaceAll(/`(?:\\`|[^`])*`/gs, "");
    expect(withoutTemplates).not.toMatch(/from ["']@silly-rabbit\//);
    expect(withoutTemplates).not.toMatch(/require\(["']@silly-rabbit\//);
  });
});
