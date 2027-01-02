import dayjs from "dayjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatCliError, runCli } from "../cli.js";

describe("cli errors", () => {
  afterEach(() => {
    delete process.env.MONGO_URI;
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("prints one line without a stack, and the stack only when debugging", () => {
    const error = new Error("boom");

    expect(formatCliError(error, false)).toBe("Error: boom");
    expect(formatCliError(error, true)).toContain("\n    at ");
  });

  it("reports an unknown option with a usage hint and exit code 1", async () => {
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await runCli(["--nope"]);

    expect(process.exitCode).toBe(1);
    expect(printed.mock.calls[0]?.[0]).toMatch(/^Error: Unknown option.*\n?[\s\S]*Run with --help for usage\.$/);
  });

  it("fails fast with an actionable message when MongoDB is down", async () => {
    process.env.MONGO_URI = "mongodb://127.0.0.1:1/silly-rabbit";
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const startedAt = dayjs();

    await runCli(["--mode", "smoke", "--run", "no-mongo"]);

    expect(dayjs().diff(startedAt)).toBeLessThan(10_000);
    expect(process.exitCode).toBe(1);
    expect(printed.mock.calls[0]?.[0]).toMatch(/^Error: cannot reach MongoDB .*pnpm db:up/);
  }, 20_000);

  it("gives the same hint when exporting a stored run while MongoDB is down", async () => {
    process.env.MONGO_URI = "mongodb://127.0.0.1:1/silly-rabbit";
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await runCli(["--export-playwright", "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"]);

    expect(printed.mock.calls[0]?.[0]).toMatch(/^Error: cannot reach MongoDB .*pnpm db:up/);
  }, 20_000);
});
