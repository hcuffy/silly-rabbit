import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InvalidRunVideoIdError, resolveConfinedRunVideo, runVideoPath } from "../runVideoStore.js";

describe("runVideoPath", () => {
  it.each(["../escape", "..", "a/b", "not-a-uuid", "", "%2e%2e%2f", `${randomUUID()}/../x`])("rejects %j", (runId) => {
    expect(() => runVideoPath("/videos", runId)).toThrow(InvalidRunVideoIdError);
  });

  it("builds <directory>/<lowercase uuid>.webm", () => {
    const runId = randomUUID();
    expect(runVideoPath("/videos", runId.toUpperCase())).toBe(join("/videos", `${runId}.webm`));
  });
});

describe("resolveConfinedRunVideo", () => {
  it("resolves a real, non-empty video inside the directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-store-"));
    const runId = randomUUID();
    await writeFile(join(directory, `${runId}.webm`), "webm-bytes");

    const video = await resolveConfinedRunVideo(directory, runId);

    expect(video?.sizeBytes).toBe(10);
  });

  it("returns undefined for a missing, empty, or directory-valued file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-store-"));
    const emptyId = randomUUID();
    const directoryId = randomUUID();
    await writeFile(join(directory, `${emptyId}.webm`), "");
    await mkdir(join(directory, `${directoryId}.webm`));

    expect(await resolveConfinedRunVideo(directory, randomUUID())).toBeUndefined();
    expect(await resolveConfinedRunVideo(directory, emptyId)).toBeUndefined();
    expect(await resolveConfinedRunVideo(directory, directoryId)).toBeUndefined();
    expect(await resolveConfinedRunVideo(join(directory, "does-not-exist"), randomUUID())).toBeUndefined();
  });

  it("refuses a symlink that resolves outside the video directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-store-"));
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-video-outside-"));
    const secret = join(outside, "secret.txt");
    await writeFile(secret, "top secret");
    const runId = randomUUID();
    await symlink(secret, join(directory, `${runId}.webm`));

    expect(await resolveConfinedRunVideo(directory, runId)).toBeUndefined();
  });
});
