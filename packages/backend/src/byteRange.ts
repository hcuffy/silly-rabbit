export interface ByteRange {
  start: number;
  end: number;
}

export type ByteRangeResult = { kind: "full" } | { kind: "partial"; range: ByteRange } | { kind: "unsatisfiable" };

const SINGLE_RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

export function parseByteRange(header: string | undefined, sizeBytes: number): ByteRangeResult {
  if (header === undefined) {
    return { kind: "full" };
  }
  const match = SINGLE_RANGE_PATTERN.exec(header.trim());
  if (!match) {
    return { kind: "unsatisfiable" };
  }
  const [, rawStart = "", rawEnd = ""] = match;
  if (rawStart === "" && rawEnd === "") {
    return { kind: "unsatisfiable" };
  }

  if (rawStart === "") {
    const suffixLength = Number(rawEnd);
    if (suffixLength === 0) {
      return { kind: "unsatisfiable" };
    }
    return { kind: "partial", range: { start: Math.max(sizeBytes - suffixLength, 0), end: sizeBytes - 1 } };
  }

  const start = Number(rawStart);
  const end = rawEnd === "" ? sizeBytes - 1 : Math.min(Number(rawEnd), sizeBytes - 1);
  if (start >= sizeBytes || start > end) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "partial", range: { start, end } };
}
