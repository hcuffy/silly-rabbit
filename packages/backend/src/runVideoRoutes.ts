import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import type { AppDeps } from "./app.js";
import { parseByteRange } from "./byteRange.js";
import { InvalidRunVideoIdError, resolveConfinedRunTrace, resolveConfinedRunVideo } from "./runVideoStore.js";

const VIDEO_CONTENT_TYPE = "video/webm";

async function isKnownRun(runId: string, deps: AppDeps): Promise<boolean> {
  return Boolean((await deps.runRepo.get(runId)) ?? (await deps.sessionReplayRunRepo.get(runId)));
}

export function registerRunVideoRoutes(app: FastifyInstance, deps: AppDeps & { videoDirectory: string }): void {
  app.get<{ Params: { id: string } }>("/runs/:id/trace", async (request, reply) => {
    const isKnown = await isKnownRun(request.params.id, deps);
    const trace = isKnown ? await resolveConfinedRunTrace(deps.videoDirectory, request.params.id) : undefined;
    if (!trace) {
      return reply.status(404).send({ error: "no trace for this run" });
    }
    return reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", 'attachment; filename="trace.zip"')
      .header("Content-Length", trace.sizeBytes)
      .send(createReadStream(trace.path));
  });

  app.get<{ Params: { id: string } }>("/runs/:id/video", async (request, reply) => {
    const video = await resolveConfinedRunVideo(deps.videoDirectory, request.params.id).catch((error: unknown) => {
      if (error instanceof InvalidRunVideoIdError) {
        return error;
      }
      throw error;
    });
    if (video instanceof InvalidRunVideoIdError) {
      return reply.status(400).send({ error: video.message });
    }
    if (!video || !(await isKnownRun(request.params.id, deps))) {
      return reply.status(404).send({ error: "no video for this run" });
    }

    const byteRange = parseByteRange(request.headers.range, video.sizeBytes);
    reply.header("Accept-Ranges", "bytes");
    if (byteRange.kind === "unsatisfiable") {
      return reply.status(416).header("Content-Range", `bytes */${video.sizeBytes}`).send({ error: "range not satisfiable" });
    }
    reply.header("Content-Type", VIDEO_CONTENT_TYPE).header("Cache-Control", "private, max-age=3600");
    if (byteRange.kind === "full") {
      return reply.status(200).header("Content-Length", video.sizeBytes).send(createReadStream(video.path));
    }

    const { start, end } = byteRange.range;
    return reply
      .status(206)
      .header("Content-Range", `bytes ${start}-${end}/${video.sizeBytes}`)
      .header("Content-Length", end - start + 1)
      .send(createReadStream(video.path, { start, end }));
  });
}
