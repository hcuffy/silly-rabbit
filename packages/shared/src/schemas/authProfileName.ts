import { z } from "zod";

export const AUTH_PROFILE_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

const MAX_AUTH_PROFILE_NAME_LENGTH = 100;
const DOT_ONLY_PATTERN = /^\.+$/;

export const INTERNAL_AUTH_PROFILE_NAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AuthProfileNameSchema = z
  .string()
  .min(1)
  .max(MAX_AUTH_PROFILE_NAME_LENGTH)
  .regex(AUTH_PROFILE_NAME_PATTERN, "Auth profile names may only contain letters, digits, dots, underscores and hyphens.")
  .refine((name) => !DOT_ONLY_PATTERN.test(name), "Auth profile name is not allowed.")
  .refine((name) => !INTERNAL_AUTH_PROFILE_NAME_PATTERN.test(name), "Auth profile name is not allowed.");

export const AuthProfileListSchema = z.object({ names: z.array(AuthProfileNameSchema) });

export type AuthProfileName = z.infer<typeof AuthProfileNameSchema>;
export type AuthProfileList = z.infer<typeof AuthProfileListSchema>;
