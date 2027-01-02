import { describe, expect, it } from "vitest";
import { redactReadableSnapshot } from "../redactReadableSnapshot.js";

describe("redactReadableSnapshot", () => {
  it("keeps readable messages, alerts and test markers while dropping box annotations", () => {
    const snapshot = '- alert [box=1,2,3,4]: Payment failed\n- cell "silly-rabbit-test-0a1b2c3d": Order 42';
    expect(redactReadableSnapshot(snapshot)).toBe('- alert: Payment failed\n- cell "silly-rabbit-test-0a1b2c3d": Order 42');
  });

  it.each([
    ['- textbox "Password": hunter2', "hunter2"],
    ['- textbox "API key": abc123', "abc123"],
    ["- text: password=hunter2", "hunter2"],
    ["- text: Authorization: Bearer abcdefgh12345678", "abcdefgh12345678"],
    ["- text: sam@example.com", "sam@example.com"],
    ["- text: 4111 1111 1111 1111", "4111 1111 1111 1111"],
    ["- text: eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl", "eyJhbGciOi"],
    ["- text: sk-live-abcdefgh12345678", "abcdefgh12345678"],
    ["- text: aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF", "aB3dE6gH9jK2"],
  ])("redacts the secret in %s", (line, secret) => {
    expect(redactReadableSnapshot(line)).not.toContain(secret);
  });

  it.each(["P.ssw0rd?", "a+b(c)*", "$ecret^[1]"])("redacts the known secret %s, regex characters and all", (secret) => {
    expect(redactReadableSnapshot(`- paragraph: Value ${secret} stored`, [secret])).toBe("- paragraph: Value [redacted] stored");
  });
});
