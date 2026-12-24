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

  it("keeps the allowedActions at-least-one constraints in the run file schema", () => {
    const schema = JSON.parse(buildJsonSchemas()["rabbit-run.schema.json"] ?? "{}") as {
      properties: { allowedActions: { anyOf: unknown; properties: { targets: { items: { anyOf: unknown } } } } };
    };
    expect(schema.properties.allowedActions.anyOf).toEqual([{ required: ["kinds"] }, { required: ["targets"] }]);
    expect(schema.properties.allowedActions.properties.targets.items.anyOf).toEqual([{ required: ["role"] }, { required: ["name"] }]);
  });
});
