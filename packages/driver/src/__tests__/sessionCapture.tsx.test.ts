import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const runProcess = promisify(execFile);

describe("attachSessionCapture under tsx, the record-session runtime", () => {
  it("captures a click", async () => {
    const probe = fileURLToPath(new URL("./tsxRecordingProbe.ts", import.meta.url));

    const { stdout } = await runProcess(process.execPath, ["--import", "tsx", probe], { cwd: fileURLToPath(new URL("../..", import.meta.url)) });

    expect(JSON.parse(stdout)).toMatchObject([{ action: "click", role: "button", accessibleName: "Save" }]);
  }, 30_000);
});
