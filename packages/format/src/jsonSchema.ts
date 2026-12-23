import { z } from "zod";
import { ConfigSchema } from "./configSchema.js";
import { ModuleFileSchema, TestFileSchema } from "./fileSchemas.js";
import { RunFileSchema } from "./runFileSchema.js";

export const JSON_SCHEMA_FILES = {
  "rabbit-test.schema.json": { title: "silly-rabbit test file", schema: TestFileSchema },
  "rabbit-module.schema.json": { title: "silly-rabbit module file", schema: ModuleFileSchema },
  "rabbit-run.schema.json": { title: "silly-rabbit run file", schema: RunFileSchema },
  "rabbit-config.schema.json": { title: "silly-rabbit config file", schema: ConfigSchema },
};

export function buildJsonSchemas(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [fileName, { title, schema }] of Object.entries(JSON_SCHEMA_FILES)) {
    files[fileName] = `${JSON.stringify({ title, ...z.toJSONSchema(schema, { target: "draft-7" }) }, null, 2)}\n`;
  }
  return files;
}
