import { z } from "zod";
import { ActionStepSchema, ModuleStepSchema, NonEmptyText, StepSchema } from "./stepSchemas.js";

export const TEST_FILE_TYPE = "silly-rabbit/test/v1";
export const MODULE_FILE_TYPE = "silly-rabbit/module/v1";

const UrlOrPath = z.string().regex(/^(https?:\/\/|\/(?!\/)|\{\{)/, { error: "expected an http(s) URL or a path starting with /" });

function createTestFileSchema<Step extends z.ZodType, BeforeStep extends z.ZodType>(step: Step, beforeStep: BeforeStep) {
  return z.strictObject({
    fileType: z.literal(TEST_FILE_TYPE),
    name: NonEmptyText,
    url: UrlOrPath.optional(),
    before: z.array(beforeStep).optional(),
    steps: z.array(step).min(1),
  });
}

function createModuleFileSchema<Step extends z.ZodType>(step: Step) {
  return z.strictObject({
    fileType: z.literal(MODULE_FILE_TYPE),
    name: NonEmptyText,
    steps: z.array(step).min(1),
  });
}

export const TestFileSchema = createTestFileSchema(StepSchema, ModuleStepSchema);
export const TestFileShapeSchema = createTestFileSchema(z.unknown(), z.unknown());
export const ModuleFileSchema = createModuleFileSchema(ActionStepSchema);
export const ModuleFileShapeSchema = createModuleFileSchema(z.unknown());

export type RabbitTest = z.infer<typeof TestFileSchema>;
export type RabbitModule = z.infer<typeof ModuleFileSchema>;
