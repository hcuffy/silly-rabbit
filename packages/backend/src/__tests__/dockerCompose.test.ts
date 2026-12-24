import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("docker-compose MongoDB exposure", () => {
  it("publishes the unauthenticated database on loopback only", async () => {
    const compose = await readFile(new URL("../../../../docker-compose.yml", import.meta.url), "utf8");
    const publishedPorts = [...compose.matchAll(/^\s*-\s*"([\d.:]*27017)"\s*$/gm)].map((match) => match[1]);

    expect(publishedPorts).toEqual(["127.0.0.1:27017:27017"]);
  });
});
