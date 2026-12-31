import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { evaluateDocumentHeaders } from "../audit/securityRules.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation } from "../types.js";

const ORIGIN = "https://app.example.com";
const HARDENED_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "no-referrer",
};
const WITHOUT_REFERRER_POLICY = Object.fromEntries(Object.entries(HARDENED_HEADERS).filter(([name]) => name !== "referrer-policy"));

function visit(path: string, headers: Record<string, string>): CapturedObservation {
  const url = `${ORIGIN}${path}`;
  return {
    url,
    ariaSnapshot: `- heading "${path}" [level=1]`,
    auditSignals: evaluateDocumentHeaders({ url, headers }),
    headerCheckedRoutes: [url],
  };
}

const hardened = (path: string): CapturedObservation => visit(path, HARDENED_HEADERS);
const lacking = (path: string): CapturedObservation => visit(path, WITHOUT_REFERRER_POLICY);

async function run(runId: string, observations: CapturedObservation[], existingFindings: Finding[] = []): Promise<Finding[]> {
  const output = await runEngineLoop({
    runId,
    charter: "smoke check: example",
    mode: "smoke",
    observations,
    existingBaselines: [],
    existingFindings,
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("audit findings must never reach the judge");
          },
        },
      }),
    },
    audit: { securityEnabled: true, performanceEnabled: false },
  });
  return output.findings;
}

describe("runEngineLoop — security headers that differ between routes", () => {
  it("reports a header that only a later route is missing and names that route", async () => {
    const findings = await run("run-1", [hardened("/"), lacking("/billing")]);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.audit).toMatchObject({ rule: "referrer-policy-missing", routes: [`${ORIGIN}/billing`] });
    expect(findings[0]?.audit?.summary).toContain("differs between routes; affects /billing");
  });

  it("keeps one finding however many routes are affected and lists only a few of them", async () => {
    const paths = ["/a", "/b", "/c", "/d", "/e", "/f", "/g"];

    const findings = await run("run-1", [hardened("/"), ...paths.map(lacking)]);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.audit?.routes).toHaveLength(paths.length);
    expect(findings[0]?.audit?.summary).toContain("affects /a, /b, /c, /d, /e and 2 more");
  });

  it("keeps the plain summary when every checked route is missing the header", async () => {
    const findings = await run("run-1", [lacking("/"), lacking("/billing")]);

    expect(findings[0]?.audit?.summary).toBe(`Referrer-Policy header is missing on ${ORIGIN}`);
  });

  it("does not resolve while the affected route was not rechecked", async () => {
    const first = await run("run-1", [hardened("/"), lacking("/billing")]);

    const second = await run("run-2", [hardened("/")], first);

    expect(second).toEqual([]);
  });

  it("does not count a client-side visit without a document response as a recheck", async () => {
    const first = await run("run-1", [lacking("/billing")]);
    const clientSideVisit: CapturedObservation = { url: `${ORIGIN}/billing`, ariaSnapshot: '- heading "/billing" [level=1]' };

    const second = await run("run-2", [hardened("/"), clientSideVisit], first);

    expect(second).toEqual([]);
  });

  it("resolves once every affected route was rechecked and carries the header", async () => {
    const first = await run("run-1", [lacking("/billing"), lacking("/orders")]);

    const partial = await run("run-2", [hardened("/billing")], first);
    const complete = await run("run-3", [hardened("/billing"), hardened("/orders")], first);

    expect(partial).toEqual([]);
    expect(complete).toMatchObject([{ status: "RESOLVED" }]);
  });

  it("drops a fixed route from the list and keeps one that was not revisited", async () => {
    const first = await run("run-1", [lacking("/billing"), lacking("/orders"), lacking("/reports")]);

    const second = await run("run-2", [hardened("/billing"), lacking("/orders")], first);

    expect(second).toMatchObject([{ status: "RECURRING", audit: { routes: [`${ORIGIN}/orders`, `${ORIGIN}/reports`] } }]);
  });

  it("leaves a dismissed finding's routes as they were", async () => {
    const first = await run("run-1", [lacking("/billing")]);
    const dismissed = first.map((finding) => ({ ...finding, status: "DISMISSED" as const }));

    const second = await run("run-2", [lacking("/orders")], dismissed);

    expect(second[0]?.audit).toEqual(dismissed[0]?.audit);
  });
});
