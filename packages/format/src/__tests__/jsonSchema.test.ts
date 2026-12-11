import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildJsonSchemas } from "../jsonSchema.js";

describe("generated JSON Schema files", () => {
  const schemaDirectory = fileURLToPath(new URL("../../schema/", import.meta.url));

  it.each(Object.entries(buildJsonSchemas()))(
    "%s is checked in and up to date (run `pnpm --filter @silly-rabbit/format build`)",
    (fileName, expected) => {
      expect(readFileSync(`${schemaDirectory}${fileName}`, "utf8")).toBe(expected);
    },
  );

  it("is deterministic", () => {
    expect(buildJsonSchemas()).toEqual(buildJsonSchemas());
  });
});
