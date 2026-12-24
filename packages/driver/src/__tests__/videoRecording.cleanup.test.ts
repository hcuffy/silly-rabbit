import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { startVideoRecording } from "../videoRecording.js";

describe("video recording cleanup", () => {
  const originalTemporaryDirectory = process.env.TMPDIR;

  afterEach(() => {
    if (originalTemporaryDirectory === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = originalTemporaryDirectory;
    }
  });

  it("removes the staging directory when browser.newContext throws", async () => {
    const isolatedTemporaryDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-isolated-"));
    const destinationDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-destination-"));
    process.env.TMPDIR = isolatedTemporaryDirectory;
    const failingBrowser = { newContext: () => Promise.reject(new Error("context failed")) } as unknown as Browser;

    await expect(
      explore({
        charter: "smoke check",
        mode: "smoke",
        baseUrl: "http://127.0.0.1:1",
        browser: failingBrowser,
        recordVideo: { destinationPath: join(destinationDirectory, "never.webm") },
      }),
    ).rejects.toThrow("context failed");

    expect(await readdir(isolatedTemporaryDirectory)).toEqual([]);
    expect(await readdir(destinationDirectory)).toEqual([]);
  });

  it("unlinks the .partial file and removes staging when saveAs fails", async () => {
    const isolatedTemporaryDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-isolated-"));
    const destinationDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-destination-"));
    process.env.TMPDIR = isolatedTemporaryDirectory;
    const destinationPath = join(destinationDirectory, "run.webm");
    let onSavedCalls = 0;
    const recording = await startVideoRecording({
      destinationPath,
      onSaved: () => {
        onSavedCalls += 1;
      },
    });
    const failingPage = {
      video: () => ({
        saveAs: async (path: string) => {
          await writeFile(path, "half a video");
          throw new Error("saveAs failed");
        },
      }),
    } as unknown as Page;
    recording.trackPage(failingPage);

    expect(await recording.finalize()).toBe(false);

    expect(await readdir(destinationDirectory)).toEqual([]);
    expect(await readdir(isolatedTemporaryDirectory)).toEqual([]);
    expect(onSavedCalls).toBe(0);
  });
});
