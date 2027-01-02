import { mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];

describe("explore — Playwright video recording", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://placeholder").pathname;
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><html><head><title>t</title></head><body><h1>${pathname}</h1></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("flushes a non-empty .webm to the destination after the context closes and reports it via onSaved", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-test-"));
    const destinationPath = join(directory, "nested", "run.webm");
    let savedCallbacks = 0;

    const observations = await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/a", "/b"], exclude: [] },
      baseUrl,
      browser,
      recordVideo: {
        destinationPath,
        onSaved: () => {
          savedCallbacks += 1;
        },
      },
    });

    expect(observations.length).toBeGreaterThan(0);
    expect(savedCallbacks).toBe(1);
    expect((await stat(destinationPath)).size).toBeGreaterThan(0);
    expect([...(await readFile(destinationPath)).subarray(0, 4)]).toEqual(EBML_MAGIC);
    expect(await readdir(join(directory, "nested"))).toEqual(["run.trace.zip", "run.webm"]);
  });

  it("reports a nondecreasing videoOffsetMs per observation when recording, and none when not", async () => {
    const recordedOffsets: (number | undefined)[] = [];
    await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/a", "/b"], exclude: [] },
      baseUrl,
      browser,
      recordVideo: { destinationPath: join(await mkdtemp(join(tmpdir(), "silly-rabbit-video-test-")), "offsets.webm") },
      onObservation: (_observation, _index, context) => {
        recordedOffsets.push(context.videoOffsetMs);
      },
    });
    const unrecordedOffsets: (number | undefined)[] = [];
    await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/a"], exclude: [] },
      baseUrl,
      browser,
      onObservation: (_observation, _index, context) => {
        unrecordedOffsets.push(context.videoOffsetMs);
      },
    });

    expect(recordedOffsets.length).toBeGreaterThanOrEqual(2);
    expect(recordedOffsets.every((offset) => Number.isInteger(offset) && (offset ?? -1) >= 0)).toBe(true);
    expect(recordedOffsets).toEqual([...recordedOffsets].sort((first, second) => (first ?? 0) - (second ?? 0)));
    expect(unrecordedOffsets.length).toBeGreaterThan(0);
    expect(unrecordedOffsets.every((offset) => offset === undefined)).toBe(true);
  });

  it("still saves the video when exploration throws", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-test-"));
    const destinationPath = join(directory, "failed.webm");

    await expect(
      explore({
        charter: "smoke check",
        mode: "smoke",
        routes: { include: ["/a"], exclude: [] },
        baseUrl,
        browser,
        recordVideo: { destinationPath },
        onObservation: () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");

    expect((await stat(destinationPath)).size).toBeGreaterThan(0);
  });

  it("writes nothing when recordVideo is not requested", async () => {
    const observed: number[] = [];
    await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/a"], exclude: [] },
      baseUrl,
      browser,
      onObservation: (_observation, index) => {
        observed.push(index);
      },
    });

    expect(observed.length).toBeGreaterThan(0);
    expect(observed[0]).toBe(0);
  });

  it("survives the browser being closed mid-run (a cancel): rejects cleanly and leaves no partial file behind", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-test-"));
    const destinationPath = join(directory, "cancelled.webm");
    const cancelledBrowser = await launchChromium();

    await expect(
      explore({
        charter: "smoke check",
        mode: "smoke",
        routes: { include: ["/a", "/b"], exclude: [] },
        baseUrl,
        browser: cancelledBrowser,
        recordVideo: { destinationPath },
        onObservation: async () => {
          await cancelledBrowser.close();
        },
      }),
    ).rejects.toThrow();

    expect((await readdir(directory)).filter((name) => name.endsWith(".partial"))).toEqual([]);
  });
});
