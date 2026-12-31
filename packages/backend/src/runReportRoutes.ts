import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { generateRunReport, REPORT_FORMATS, REPORT_FORMAT_DETAILS, renderRunReport, type RunReportDeps } from "./runReportExport.js";

const SAFE_ID_PATTERN = /[^a-zA-Z0-9-]/g;

const ReportQuerySchema = z.object({ format: z.enum(REPORT_FORMATS).default("markdown") });

export function registerRunReportRoutes(app: FastifyInstance, deps: RunReportDeps): void {
  app.get<{ Params: { id: string }; Querystring: { format?: string } }>("/runs/:id/report", async (request, reply) => {
    const query = ReportQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "format must be markdown, json, html or junit" });
    }
    const report = await generateRunReport(request.params.id, deps, query.data.format);
    if (!report) {
      return reply.status(404).send({ error: "run not found" });
    }
    const { extension, contentType, contentSecurityPolicy } = REPORT_FORMAT_DETAILS[query.data.format];
    const safeId = report.run.id.replaceAll(SAFE_ID_PATTERN, "");
    if (contentSecurityPolicy) {
      reply.header("content-security-policy", contentSecurityPolicy);
    }
    return reply
      .header("content-type", contentType)
      .header("content-disposition", `attachment; filename="silly-rabbit-run-${safeId}.${extension}"`)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "no-store")
      .send(renderRunReport(report, query.data.format));
  });
}
