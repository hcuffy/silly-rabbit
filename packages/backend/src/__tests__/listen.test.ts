import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listenOnConfiguredHost, resolveBindHost } from "../listen.js";

describe("backend bind host", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app?.close();
  });

  it("listens on loopback only by default", async () => {
    vi.stubEnv("HOST", "");
    app = Fastify();
    await listenOnConfiguredHost(app, 0);
    expect(app.server.address()).toMatchObject({ address: "127.0.0.1" });
  });

  it("honours an explicit HOST", () => {
    expect(resolveBindHost({ HOST: "0.0.0.0" })).toBe("0.0.0.0");
  });
});
