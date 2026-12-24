import { describe, expect, it } from "vitest";
import { AuthProfileCaptureRequestSchema, AuthProfileCaptureViewSchema } from "../authProfileCapture.js";
import { AuthProfileNameSchema } from "../authProfileName.js";

describe("AuthProfileCaptureRequestSchema", () => {
  it("accepts a safe name with an http(s) target url", () => {
    const parsed = AuthProfileCaptureRequestSchema.parse({ name: "staging.example-com_v2", targetUrl: " https://staging.example.com/app " });
    expect(parsed).toEqual({ name: "staging.example-com_v2", targetUrl: "https://staging.example.com/app" });
  });

  it.each(["../stolen", "a/b", "a\\b", "..", ".", "...", "has space", "semi;colon", "", "a".repeat(101), "name\u0000", "%2e%2e%2fx"])(
    "rejects unsafe name %j",
    (name) => {
      expect(AuthProfileCaptureRequestSchema.safeParse({ name, targetUrl: "https://app.example.com" }).success).toBe(false);
    },
  );

  it("rejects a name that collides with an internal target-profile file", () => {
    expect(AuthProfileNameSchema.safeParse("6f1c2b9e-1111-4222-8333-444455556666").success).toBe(false);
  });

  it.each(["", "not a url", "ftp://app.example.com", "file:///etc/passwd", "javascript:alert(1)"])("rejects target url %j", (targetUrl) => {
    expect(AuthProfileCaptureRequestSchema.safeParse({ name: "work", targetUrl }).success).toBe(false);
  });

  it("requires both fields", () => {
    expect(AuthProfileCaptureRequestSchema.safeParse({ name: "work" }).success).toBe(false);
    expect(AuthProfileCaptureRequestSchema.safeParse({ targetUrl: "https://app.example.com" }).success).toBe(false);
  });
});

describe("AuthProfileCaptureViewSchema", () => {
  it("parses a view and strips any storage state smuggled alongside it", () => {
    const parsed = AuthProfileCaptureViewSchema.parse({
      captureId: "capture-1",
      name: "work",
      status: "AWAITING_LOGIN",
      loginUrl: "https://app.example.com",
      cookies: [{ name: "session", value: "secret" }],
    });
    expect(parsed).toEqual({ captureId: "capture-1", name: "work", status: "AWAITING_LOGIN", loginUrl: "https://app.example.com" });
  });

  it("rejects an unknown status", () => {
    expect(
      AuthProfileCaptureViewSchema.safeParse({ captureId: "c", name: "work", status: "PENDING", loginUrl: "https://app.example.com" }).success,
    ).toBe(false);
  });
});
