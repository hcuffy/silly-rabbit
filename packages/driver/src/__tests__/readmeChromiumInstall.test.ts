import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

function freshShellEnvironment(): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith("npm_"));
  const path = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((entry) => !entry.startsWith(REPOSITORY_ROOT))
    .join(delimiter);
  return { ...Object.fromEntries(inherited), PATH: path };
}

describe("README Chromium install command", () => {
  it("runs from the repository root of a clone", async () => {
    const readme = await readFile(`${REPOSITORY_ROOT}README.md`, "utf8");
    const command = /^.*playwright install chromium$/m.exec(readme)?.[0] ?? "";
    const [executable = "", ...commandArguments] = command.split(" ");

    const { stdout } = await promisify(execFile)(executable, [...commandArguments, "--dry-run"], {
      cwd: REPOSITORY_ROOT,
      env: freshShellEnvironment(),
    });

    expect(stdout.toLowerCase()).toContain("chrom");
  }, 30_000);
});
