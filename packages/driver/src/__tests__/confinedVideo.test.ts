import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadJudgeVideoAttachment, resolveConfinedVideoFile } from "../confinedVideo.js";

describe("confined judge video loading", () => {
  let root: string;
  let directory: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "silly-rabbit-confined-video-"));
    directory = join(root, "videos");
    await mkdir(directory);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  describe("resolveConfinedVideoFile", () => {
    it("resolves a regular non-empty file inside the directory", async () => {
      const file = join(directory, "run.webm");
      await writeFile(file, "video-bytes");
      const resolved = await resolveConfinedVideoFile(directory, file);
      expect(resolved?.sizeBytes).toBe(11);
      expect(resolved?.path.endsWith("run.webm")).toBe(true);
    });

    it("refuses a symlink that escapes the directory", async () => {
      const secret = join(root, "secret.webm");
      await writeFile(secret, "outside");
      const link = join(directory, "link.webm");
      await symlink(secret, link);
      await expect(resolveConfinedVideoFile(directory, link)).resolves.toBeUndefined();
    });

    it("refuses a path that traverses out of the directory", async () => {
      await writeFile(join(root, "outside.webm"), "outside");
      await expect(resolveConfinedVideoFile(directory, join(directory, "..", "outside.webm"))).resolves.toBeUndefined();
    });

    it("refuses a sibling directory that merely shares the prefix", async () => {
      const sibling = join(root, "videos-evil");
      await mkdir(sibling);
      await writeFile(join(sibling, "run.webm"), "x");
      await expect(resolveConfinedVideoFile(directory, join(sibling, "run.webm"))).resolves.toBeUndefined();
    });

    it("refuses a missing file, an empty file and a directory", async () => {
      await writeFile(join(directory, "empty.webm"), "");
      await mkdir(join(directory, "folder"));
      await expect(resolveConfinedVideoFile(directory, join(directory, "missing.webm"))).resolves.toBeUndefined();
      await expect(resolveConfinedVideoFile(directory, join(directory, "empty.webm"))).resolves.toBeUndefined();
      await expect(resolveConfinedVideoFile(directory, join(directory, "folder"))).resolves.toBeUndefined();
    });

    it("refuses when the confinement directory itself does not exist", async () => {
      await expect(resolveConfinedVideoFile(join(root, "nope"), join(directory, "run.webm"))).resolves.toBeUndefined();
    });
  });

  describe("loadJudgeVideoAttachment", () => {
    it("returns the base64 contents with the webm media type and byte size", async () => {
      const file = join(directory, "run.webm");
      await writeFile(file, Buffer.from([1, 2, 3, 4]));
      const attachment = await loadJudgeVideoAttachment({ directory, candidatePath: file, maxBytes: 100 });
      expect(attachment).toEqual({ kind: "available", video: { mediaType: "video/webm", base64Data: "AQIDBA==", sizeBytes: 4 } });
    });

    it("accepts a file exactly at the cap and rejects one byte over it, without reading the contents", async () => {
      const file = join(directory, "run.webm");
      await writeFile(file, Buffer.alloc(10));
      expect((await loadJudgeVideoAttachment({ directory, candidatePath: file, maxBytes: 10 })).kind).toBe("available");
      await expect(loadJudgeVideoAttachment({ directory, candidatePath: file, maxBytes: 9 })).resolves.toEqual({
        kind: "unavailable",
        reason: "video_over_cap",
      });
    });

    it("reports no_video for a missing, escaping or empty recording", async () => {
      const secret = join(root, "secret.webm");
      await writeFile(secret, "outside");
      await symlink(secret, join(directory, "link.webm"));
      await writeFile(join(directory, "empty.webm"), "");
      for (const name of ["missing.webm", "link.webm", "empty.webm"]) {
        await expect(loadJudgeVideoAttachment({ directory, candidatePath: join(directory, name), maxBytes: 100 })).resolves.toEqual({
          kind: "unavailable",
          reason: "no_video",
        });
      }
    });
  });
});
