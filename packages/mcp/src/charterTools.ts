import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { errorResult, jsonResult } from "./result.js";
import {
  BUSY_MESSAGE,
  type CharterJobInput,
  type CharterJobResult,
  type RunJobRegistry,
} from "./runJobs.js";

export interface CharterToolDeps {
  jobs: RunJobRegistry;
  executeCharter: (input: CharterJobInput) => Promise<CharterJobResult>;
}

async function settleJob(deps: CharterToolDeps, input: CharterJobInput): Promise<void> {
  try {
    const result = await deps.executeCharter(input);
    deps.jobs.complete(input.runId, result);
  } catch (error) {
    deps.jobs.fail(input.runId, error);
  }
}

export function registerCharterTools(server: McpServer, deps: CharterToolDeps): void {
  server.registerTool(
    "trigger_charter_run",
    {
      title: "Trigger charter-scripted run",
      description:
        "Start a charter-scripted check. Returns immediately; poll get_charter_run with the " +
        "returned runId. Omit targetBaseUrl to drive the bundled mock demo target.",
      inputSchema: {
        charter: z.string(),
        targetBaseUrl: z.string().url().optional(),
      },
    },
    (arguments_) => {
      if (deps.jobs.hasRunningJob()) {
        return errorResult(BUSY_MESSAGE);
      }
      const runId = randomUUID();
      deps.jobs.start(runId);
      void settleJob(deps, {
        charter: arguments_.charter,
        runId,
        targetBaseUrl: arguments_.targetBaseUrl,
      });
      return jsonResult({ runId, status: "RUNNING" });
    },
  );

  server.registerTool(
    "get_charter_run",
    {
      title: "Get charter run result",
      description: "Fetch a charter-scripted run's current status and findings by runId.",
      inputSchema: { runId: z.string() },
    },
    ({ runId }) => {
      const job = deps.jobs.get(runId);
      if (!job) {
        return errorResult("run not found");
      }
      return jsonResult(job);
    },
  );
}
