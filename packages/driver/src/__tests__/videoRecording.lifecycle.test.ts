import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { launchChromium } from "../launchChromium.js";
import { closeContextAndFinalizeVideo, startVideoRecording } from "../videoRecording.js";

describe("video recording lifecycle", () => {
  const originalTemporaryDirectory = process.env.TMPDIR;
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let stagingParent: string;
  let destinationDirectory: string;
  let savedCalls: number;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><h1>Recorded</h1>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    stagingParent = await mkdtemp(join(tmpdir(), "silly-rabbit-video-staging-"));
    destinationDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-destination-"));
    process.env.TMPDIR = stagingParent;
    savedCalls = 0;
  });

  afterEach(() => {
    if (originalTemporaryDirectory === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = originalTemporaryDirectory;
    }
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function startRecording() {
    return startVideoRecording({
      destinationPath: join(destinationDirectory, "run.webm"),
      onSaved: () => {
        savedCalls += 1;
      },
    });
  }

  async function expectNothingLeft(): Promise<void> {
    expect(await readdir(destinationDirectory)).toEqual([]);
    expect(await readdir(stagingParent)).toEqual([]);
    expect(savedCalls).toBe(0);
  }

  it("saves nothing when the run stops before a page was opened", async () => {
    const recording = await startRecording();

    expect(await recording.finalize()).toBe(false);
    await expectNothingLeft();
  });

  it("saves nothing for a page without a video", async () => {
    const recording = await startRecording();
    recording.trackPage({ video: () => null } as unknown as Page);

    expect(await recording.finalize()).toBe(false);
    await expectNothingLeft();
  });

  it("discards an empty recording instead of advertising it", async () => {
    const recording = await startRecording();
    recording.trackPage({ video: () => ({ saveAs: (path: string) => writeFile(path, "") }) } as unknown as Page);

    expect(await recording.finalize()).toBe(false);
    await expectNothingLeft();
  });

  it("keeps a whole file and no temporary files when the context is closed under a running recording", async () => {
    const recording = await startRecording();
    const context = await browser.newContext(recording.contextOptions);
    const page = await context.newPage();
    recording.trackPage(page);
    await page.goto(baseUrl);
    await context.close();

    await closeContextAndFinalizeVideo(context, recording);

    expect(await readdir(destinationDirectory)).toEqual(["run.webm"]);
    expect(await readdir(stagingParent)).toEqual([]);
    expect(savedCalls).toBe(1);
  });

  it("leaves nothing behind when the browser dies before the video can be saved", async () => {
    const dyingBrowser = await launchChromium();
    const recording = await startRecording();
    const context = await dyingBrowser.newContext(recording.contextOptions);
    const page = await context.newPage();
    recording.trackPage(page);
    await page.goto(baseUrl);
    await dyingBrowser.close();

    await closeContextAndFinalizeVideo(context, recording);

    const saved = await readdir(destinationDirectory);
    expect(saved.filter((name) => name.endsWith(".partial"))).toEqual([]);
    expect(await readdir(stagingParent)).toEqual([]);
    expect(savedCalls).toBe(saved.length);
  });
});
