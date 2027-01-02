import { spawn } from "node:child_process";
import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";

export interface PlaywrightOutcome {
  exitCode: number | null;
  output: string;
}

export async function createSpecWorkspace(): Promise<string> {
  const workspace = await mkdtemp(join(tmpdir(), "silly-rabbit-export-"));
  const playwrightTest = dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json"));
  await mkdir(join(workspace, "node_modules/@playwright"), { recursive: true });
  await symlink(playwrightTest, join(workspace, "node_modules/@playwright/test"), "dir");
  return workspace;
}

export function runPlaywright(workspace: string, variables: Record<string, string>): Promise<PlaywrightOutcome> {
  const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--reporter=line", "--timeout=20000"], {
    cwd: workspace,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...variables },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  return new Promise((resolve) => child.on("close", (exitCode) => resolve({ exitCode, output: stripVTControlCharacters(output) })));
}
