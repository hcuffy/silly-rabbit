import { describe, expect, it } from "vitest";
import { redactSensitiveQueryValues } from "../../audit/urlRedaction.js";

describe("redactSensitiveQueryValues — userinfo", () => {
  it("strips user:password@ and still redacts sensitive query values", () => {
    const redacted = redactSensitiveQueryValues("https://admin:hunter2@staging.example.com/path?token=secret&page=2");
    expect(redacted).not.toMatch(/admin|hunter2|secret/);
    expect(redacted).toContain("staging.example.com/path");
    expect(redacted).toContain("page=2");
  });

  it("strips a username-only userinfo and leaves clean urls untouched", () => {
    expect(redactSensitiveQueryValues("https://deploy-bot@host.example.com/")).toBe("https://host.example.com/");
    expect(redactSensitiveQueryValues("https://host.example.com/a?b=1")).toBe("https://host.example.com/a?b=1");
  });
});
