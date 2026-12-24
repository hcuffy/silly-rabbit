import type { Run } from "@silly-rabbit/shared";
import { access, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RunRepo } from "../repos/runRepo.js";
import { buildRunVideoRequest } from "../runRecording.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

async function saveVideo(videoStorageCapBytes: number) {
  const videoDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-cap-"));
  const olderVideo = join(videoDirectory, "older.webm");
  await writeFile(olderVideo, Buffer.alloc(100));
  const anHourAgo = new Date(Date.now() - 3_600_000);
  await utimes(olderVideo, anHourAgo, anHourAgo);
  const updateStatus = vi.fn(() => Promise.resolve());
  const request = buildRunVideoRequest(
    { id: RUN_ID } as Run,
    { runRepo: { updateStatus } as unknown as RunRepo, videoDirectory, videoStorageCapBytes },
    true,
  );
  await writeFile(request?.destinationPath ?? "", Buffer.alloc(100));
  await request?.onSaved?.();
  return { olderVideo, updateStatus };
}

describe("run video retention cap", () => {
  it("purges the oldest video once the cap is exceeded", async () => {
    const { olderVideo, updateStatus } = await saveVideo(150);

    await expect(access(olderVideo)).rejects.toThrow();
    expect(updateStatus).toHaveBeenCalledWith(RUN_ID, { hasVideo: true });
  });

  it("does not advertise a video that was purged for exceeding the cap on its own", async () => {
    const { updateStatus } = await saveVideo(50);

    expect(updateStatus).not.toHaveBeenCalled();
  });
});
