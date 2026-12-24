import { describe, expect, it } from "vitest";
import { parseByteRange } from "../byteRange.js";

describe("parseByteRange", () => {
  it("returns the full body when no Range header is sent", () => {
    expect(parseByteRange(undefined, 1000)).toEqual({ kind: "full" });
  });

  it.each([
    ["bytes=0-99", { start: 0, end: 99 }],
    ["bytes=500-", { start: 500, end: 999 }],
    ["bytes=-100", { start: 900, end: 999 }],
    ["bytes=900-5000", { start: 900, end: 999 }],
    ["bytes=-5000", { start: 0, end: 999 }],
  ])("parses %s", (header, range) => {
    expect(parseByteRange(header, 1000)).toEqual({ kind: "partial", range });
  });

  it.each(["bytes=1000-", "bytes=5-2", "bytes=-0", "bytes=-", "bytes=0-1,5-9", "items=0-1", "bytes=a-b", ""])("rejects %s", (header) => {
    expect(parseByteRange(header, 1000)).toEqual({ kind: "unsatisfiable" });
  });
});
