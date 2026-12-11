import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildJsonSchemas } from "./jsonSchema.js";

const outputDirectory = fileURLToPath(new URL("../schema/", import.meta.url));
mkdirSync(outputDirectory, { recursive: true });
for (const [fileName, contents] of Object.entries(buildJsonSchemas())) {
  writeFileSync(`${outputDirectory}${fileName}`, contents);
}
