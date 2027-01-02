import type { AnthropicLike } from "@silly-rabbit/engine";
import type { Run } from "@silly-rabbit/shared";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";

const PLAIN = "<h1>Locations</h1><p>All locations are listed</p>";
const DIALOG = `${PLAIN}<div role="dialog" aria-label="Session expired"><p>Please sign in again</p></div>`;

function unavailableJudge(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge unavailable");
      },
    },
  };
}

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 600; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not reach a terminal state in time`);
}

describe("orchestrator — page baselines and login identity", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let deps: OrchestratorDeps;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    deps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-scope-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-scope-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: unavailableJudge,
      allowedDomains: ["dialog.local", "transient.local", "identity.local"],
      productionUrlPatterns: [],
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  async function runAgainst(host: string, nextBody: () => string, overrides: Partial<OrchestratorDeps> = {}) {
    const started = await startRun(
      { charter: "test the locations flow", targetBaseUrl: `http://${host}` },
      {
        ...deps,
        ...overrides,
        installRoutes: async (context) => {
          await context.route(`http://${host}/**`, (route) =>
            route.fulfill({ contentType: "text/html; charset=utf-8", body: `<html><body>${nextBody()}</body></html>` }),
          );
        },
      },
    );
    expect(await waitForTerminal(deps.runRepo, started.id)).toMatchObject({ status: "COMPLETED" });
    return {
      findings: await deps.findingRepo.listByRun(started.id),
      learned: await connection.db.collection("baselines").countDocuments({ runId: started.id }),
    };
  }

  it("flags a dialog that appears on an already baselined page", async () => {
    await runAgainst("dialog.local", () => PLAIN);

    const second = await runAgainst("dialog.local", () => DIALOG);

    expect(second.learned).toBe(0);
    expect(second.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toHaveLength(1);
  });

  it("drops a dialog that is gone on the confirming reload", async () => {
    await runAgainst("transient.local", () => PLAIN);
    let requests = 0;

    const second = await runAgainst("transient.local", () => (requests++ === 0 ? DIALOG : PLAIN));

    expect(second.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toEqual([]);
  });

  it("keeps two login identities separate", async () => {
    const storageState = { cookies: [], origins: [] };
    await runAgainst("identity.local", () => PLAIN, { authProfile: "admin", authProfileStorageState: storageState });

    const other = await runAgainst("identity.local", () => `${PLAIN}<button>Manage users</button>`, {
      authProfile: "basic",
      authProfileStorageState: storageState,
    });

    expect(other.learned).toBe(1);
    expect(other.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toEqual([]);
  });
});
