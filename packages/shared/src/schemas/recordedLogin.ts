import { z } from "zod";

export const RecordedLoginSchema = z.object({
  login: z
    .object({
      loginUrl: z.string(),
      emailSelector: z.string(),
      passwordSelector: z.string(),
      submitSelector: z.string(),
      nextSelector: z.string().optional(),
    })
    .optional(),
  usesStoredLogin: z.boolean().optional(),
});

export type RecordedLogin = z.infer<typeof RecordedLoginSchema>;
