import { z } from "zod";
import { AuthProfileNameSchema } from "./authProfileName.js";

export const LoginStatusSchema = z.enum(["authenticated", "expired", "unauthenticated", "not_configured"]);

export const AuthMethodSchema = z.enum(["credentials", "storage_state", "none"]);

export const AuthOutcomeSchema = z.object({
  loginStatus: LoginStatusSchema,
  method: AuthMethodSchema,
  checkedAt: z.date(),
  storageStateCapturedAt: z.date().optional(),
  detail: z.string().optional(),
});

export const StorageStateMetadataSchema = z.object({
  profileId: z.string().uuid(),
  authProfile: AuthProfileNameSchema.optional(),
  capturedAt: z.string().datetime(),
  targetOrigin: z.string().optional(),
  capturedFromOrigin: z.string().optional(),
  cookieCount: z.number().int().min(0),
  cookieDomains: z.array(z.string()),
  localStorageOrigins: z.array(z.string()),
});

export type LoginStatus = z.infer<typeof LoginStatusSchema>;
export type AuthMethod = z.infer<typeof AuthMethodSchema>;
export type AuthOutcome = z.infer<typeof AuthOutcomeSchema>;
export type StorageStateMetadata = z.infer<typeof StorageStateMetadataSchema>;
