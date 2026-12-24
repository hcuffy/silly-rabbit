import type { Finding } from "@silly-rabbit/shared";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachReproSpecs, type ScreenInfo } from "../runArtifacts.js";

const SECRET = "repro-secret-value-123";

function regression(): Finding {
  return {
    id: "8d6b5d1a-5c3e-4f3a-9d57-2f7a1c4b9e10",
    runId: "run-1",
    screenId: "screen-1",
    type: "STATE_DIVERGENCE",
    verdict: "REGRESSION",
    evidence: { ariaSnapshot: '- heading "Orders"' },
    dedupKey: "dedup-1",
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

describe("attachReproSpecs URL redaction", () => {
  it("never writes sensitive query or fragment values into a generated repro spec", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-repro-redaction-"));
    const screens: ScreenInfo[] = [
      {
        screenId: "screen-1",
        normalizedUrl: "https://dev.example/orders",
        headingAnchor: "Orders",
        observation: { url: `https://dev.example/orders?token=${SECRET}&page=2#access_token=${SECRET}`, ariaSnapshot: '- heading "Orders"' },
      },
    ];

    const [withRepro] = await attachReproSpecs([regression()], screens, directory);
    const spec = await readFile(withRepro?.reproSpecPath ?? "", "utf8");

    expect(spec).not.toContain(SECRET);
    expect(spec).toContain("page=2");
  });
});
