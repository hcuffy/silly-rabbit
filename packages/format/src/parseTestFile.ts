import { failure, type ParseResult } from "./errors.js";
import { ModuleFileSchema, ModuleFileShapeSchema, TestFileSchema, TestFileShapeSchema, type RabbitModule, type RabbitTest } from "./fileSchemas.js";
import { runPipeline, type ParseFileInput } from "./parseFile.js";
import { BEFORE_STEP_SHAPES, TEST_STEP_SHAPES } from "./stepSchemas.js";

export interface ParsedRabbitTest {
  test: RabbitTest;
  variableNames: string[];
}

export interface ParsedRabbitModule {
  module: RabbitModule;
  variableNames: string[];
}

export function parseRabbitTest(input: ParseFileInput): ParseResult<ParsedRabbitTest> {
  const result = runPipeline(input, {
    shapeSchema: TestFileShapeSchema,
    fullSchema: TestFileSchema,
    stepSections: [
      { key: "before", shapes: BEFORE_STEP_SHAPES },
      { key: "steps", shapes: TEST_STEP_SHAPES },
    ],
  });
  return result.ok ? { ok: true, value: { test: result.value.value, variableNames: result.value.variableNames } } : failure(result.errors);
}

export function parseRabbitModule(input: ParseFileInput): ParseResult<ParsedRabbitModule> {
  const result = runPipeline(input, {
    shapeSchema: ModuleFileShapeSchema,
    fullSchema: ModuleFileSchema,
    stepSections: [{ key: "steps", shapes: TEST_STEP_SHAPES }],
    allowParameters: true,
  });
  return result.ok ? { ok: true, value: { module: result.value.value, variableNames: result.value.variableNames } } : failure(result.errors);
}
