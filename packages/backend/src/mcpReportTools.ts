import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { errorResult, type McpToolDeps } from "./mcpProfileResolution.js";
import { generateRunReport, REPORT_FORMATS, renderRunReport } from "./runReportExport.js";

export function registerMcpReportTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "export_run_report",
    {
      title: "Export a run's audit report",
      description:
        "Read-only. Render a clean, self-contained audit report for a run (completed or in progress) " +
        "as Markdown, JSON, standalone HTML or JUnit XML: " +
        "run metadata, performance summary, active findings grouped by category and severity, and resolved/dismissed counts. " +
        "URLs are redacted of sensitive query values; no cookies, headers or environment values are ever included. format defaults to markdown.",
      inputSchema: { runId: z.string(), format: z.enum(REPORT_FORMATS).optional() },
    },
    async ({ runId, format }) => {
      const chosen = format ?? "markdown";
      const report = await generateRunReport(runId, deps, chosen);
      if (!report) {
        return errorResult("run not found");
      }
      return { content: [{ type: "text", text: renderRunReport(report, chosen) }] };
    },
  );
}
