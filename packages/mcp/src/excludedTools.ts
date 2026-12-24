import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResult } from "./result.js";
import { FULL_INSTALL_MESSAGE } from "./runJobs.js";

export const EXCLUDED_TOOL_NAMES = [
  "trigger_explorer_run",
  "get_explorer_run",
  "list_explorer_runs",
  "trigger_session_replay_run",
  "get_session_replay_run",
  "list_session_replay_runs",
  "list_session_recordings",
  "get_finding",
  "submit_finding_feedback",
  "cancel_run",
  "cancel_explorer_run",
  "cancel_session_replay_run",
  "delete_run",
  "delete_explorer_run",
  "delete_session_replay_run",
  "delete_session_recording",
  "delete_finding",
  "crawl_nav_map",
  "get_nav_map",
  "delete_nav_map",
  "export_run_report",
] as const;

export function registerExcludedTools(server: McpServer): void {
  for (const name of EXCLUDED_TOOL_NAMES) {
    server.registerTool(
      name,
      {
        title: name,
        description: FULL_INSTALL_MESSAGE,
        inputSchema: {},
      },
      () => errorResult(FULL_INSTALL_MESSAGE),
    );
  }
}
