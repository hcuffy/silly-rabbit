import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";

const ENVIRONMENT_NAMES = ["MONGO_URI", "TARGET_BASE_URL", "ALLOWED_DOMAINS", "TARGET_EMAIL", "TARGET_LOGIN_URL", "TARGET_PASSWORD"];

describe("cli against a real target that needs no login", () => {
  let mongod: MongoMemoryServer;
  let server: Server;
  let requestCount = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    server = createServer((_request, response) => {
      requestCount += 1;
      response
        .writeHead(200, { "content-type": "text/html" })
        .end('<!doctype html><html lang="en"><head><title>Open</title></head><body><main><h1>Open app</h1></main></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    ENVIRONMENT_NAMES.forEach((name) => delete process.env[name]);
    process.env.MONGO_URI = mongod.getUri();
    process.env.TARGET_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.ALLOWED_DOMAINS = new URL(process.env.TARGET_BASE_URL).host;
  });

  afterAll(async () => {
    ENVIRONMENT_NAMES.forEach((name) => delete process.env[name]);
    process.exitCode = undefined;
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongod.stop();
  });

  async function smokeRun() {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-open-"));
    await main(["--mode", "smoke", "--run", randomUUID(), "--no-video", "--state", join(directory, "state.json"), "--out", directory]);
  }

  it("runs without the login variables", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await smokeRun();

    expect(requestCount).toBeGreaterThan(0);
  });

  it("names the missing variables once a login is requested", async () => {
    process.env.TARGET_EMAIL = "someone@app.test";

    await expect(smokeRun()).rejects.toThrow(/missing required env var\(s\): TARGET_LOGIN_URL, TARGET_PASSWORD/);
  });
});
