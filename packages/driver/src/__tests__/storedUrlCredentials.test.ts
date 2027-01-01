import type { Finding } from "@silly-rabbit/shared";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveLocalStore } from "../localStore.js";
import { persistNetworkCaptures } from "../recordSession.js";
import { generateReproSpec } from "../reproSpec.js";

const nested = `https://outer.example.com/?redirect=${encodeURIComponent("https://fake-user:fake-pass@inner.example.com/")}`;

const finding: Finding = {
  id: "11111111-1111-1111-1111-111111111111",
  runId: "run-1",
  screenId: "screen-1",
  type: "CONSOLE_ERROR",
  evidence: { consoleMessages: [nested], ariaSnapshot: `- link "${nested}"` },
  dedupKey: "dedup-1",
  status: "NEW",
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("files written by the driver carry no URL credentials", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "url-credentials-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("redacts the local store", async () => {
    const path = join(directory, "state.json");

    await saveLocalStore(path, { baselines: [], findings: [finding] });

    const saved = await readFile(path, "utf8");
    expect(saved).not.toContain("fake-");
    expect(saved).toContain("inner.example.com");
  });

  it("redacts the repro spec", () => {
    expect(generateReproSpec({ finding, url: nested })).not.toContain("fake-");
  });

  it("redacts captured response bodies and their URLs stay valid JSON", async () => {
    const body = Buffer.from(JSON.stringify({ next: nested }));
    const raw = { url: nested, method: "GET", status: 200, body, timestampOffsetMs: 0 };

    const [capture] = await persistNetworkCaptures("session-1", [raw], { captureDirectory: directory, captureStorageCapBytes: 1_000_000 });

    const saved = await readFile(capture?.bodyPath ?? "", "utf8");
    expect(saved).not.toContain("fake-");
    expect(JSON.parse(saved)).toHaveProperty("next");
  });
});
