import { AllowedActionsSchema, describeAllowedActionsMisuse, RouteScopeSchema, RUN_MODES, RunBudgetSchema } from "@silly-rabbit/shared";
import { z } from "zod";
import { NonEmptyText } from "./stepSchemas.js";

export const RUN_FILE_TYPE = "silly-rabbit/run/v1";
export const MAX_CHARTERS_PER_RUN_FILE = 20;

const HttpUrl = z.url({ protocol: /^https?$/ });

export const RunFileSchema = z
  .strictObject({
    fileType: z.literal(RUN_FILE_TYPE),
    name: NonEmptyText,
    mode: z.enum(RUN_MODES),
    target: HttpUrl.optional(),
    profile: NonEmptyText.optional(),
    charters: z.array(NonEmptyText).min(1).max(MAX_CHARTERS_PER_RUN_FILE).optional(),
    routes: RouteScopeSchema.optional(),
    budget: RunBudgetSchema.optional(),
    recordVideo: z.boolean().optional(),
    allowedActions: AllowedActionsSchema.optional(),
  })
  .superRefine((run, context) => {
    if (run.mode !== "smoke" && run.charters === undefined) {
      context.addIssue({ code: "custom", path: ["charters"], message: `missing required field "charters" for mode ${run.mode}` });
    }
    const misuse = describeAllowedActionsMisuse(run.mode, run.allowedActions);
    if (misuse) {
      context.addIssue({ code: "custom", path: ["allowedActions"], message: misuse });
    }
    if (run.mode === "smoke" && run.charters !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["charters"],
        message: 'mode smoke does not take "charters"; use routes.include to widen the visit list',
      });
    }
  });

export type RabbitRun = z.infer<typeof RunFileSchema>;
