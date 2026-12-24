import { describe, expect, it } from "vitest";
import { hostnameOf } from "../hostnameOf.js";

describe("hostnameOf", () => {
  it("returns the hostname without scheme, port or path", () => {
    expect(hostnameOf("https://dev.example:8443/app/locations?x=1")).toBe("dev.example");
  });

  it("falls back to the raw text when the value is not a URL", () => {
    expect(hostnameOf("not a url")).toBe("not a url");
  });
});
