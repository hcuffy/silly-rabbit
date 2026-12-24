import { StorageStateMetadataSchema, TargetProfileSchema } from "@silly-rabbit/shared";
import { z } from "zod";
import { request, reviveDates } from "./apiClient.js";

const SafeTargetProfileSchema = TargetProfileSchema.omit({ email: true, password: true });
export type SafeTargetProfile = z.infer<typeof SafeTargetProfileSchema>;

const TARGET_PROFILE_DATE_KEYS = ["createdAt", "updatedAt"] as const;

function parseSafeTargetProfile(raw: unknown): SafeTargetProfile {
  return SafeTargetProfileSchema.parse(reviveDates(raw as Record<string, unknown>, TARGET_PROFILE_DATE_KEYS));
}

export const TargetProfileWriteInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required."),
  baseUrl: z.string().trim().url("Base URL must be a valid URL."),
  loginUrl: z.string().trim().url("Login URL must be a valid URL.").optional(),
  email: z.string().optional(),
  password: z.string().optional(),
  emailSelector: z.string().optional(),
  passwordSelector: z.string().optional(),
  submitSelector: z.string().optional(),
  nextSelector: z.string().optional(),
  timeoutMs: z.number().optional(),
  locationsPath: z.string().optional(),
  allowedDomains: z.array(z.string()).min(1, "At least one allowed domain is required."),
});
export type TargetProfileWriteInput = z.infer<typeof TargetProfileWriteInputSchema>;

const CLEARABLE_FIELDS = TargetProfileWriteInputSchema.omit({ name: true, baseUrl: true, allowedDomains: true }).shape;

export type ClearedTargetProfileFields = Partial<Record<keyof typeof CLEARABLE_FIELDS, null>>;

export const TargetProfilePatchInputSchema = TargetProfileWriteInputSchema.partial().extend({
  loginUrl: CLEARABLE_FIELDS.loginUrl.nullable(),
  email: CLEARABLE_FIELDS.email.nullable(),
  password: CLEARABLE_FIELDS.password.nullable(),
  emailSelector: CLEARABLE_FIELDS.emailSelector.nullable(),
  passwordSelector: CLEARABLE_FIELDS.passwordSelector.nullable(),
  submitSelector: CLEARABLE_FIELDS.submitSelector.nullable(),
  nextSelector: CLEARABLE_FIELDS.nextSelector.nullable(),
  timeoutMs: CLEARABLE_FIELDS.timeoutMs.nullable(),
  locationsPath: CLEARABLE_FIELDS.locationsPath.nullable(),
});
export type TargetProfilePatchInput = z.infer<typeof TargetProfilePatchInputSchema>;

export async function listTargetProfiles(): Promise<SafeTargetProfile[]> {
  const response = await request("/target-profiles");
  const body = (await response.json()) as unknown[];
  return body.map(parseSafeTargetProfile);
}

export async function getActiveTargetProfileId(): Promise<string | null> {
  const response = await request("/target-profiles/active");
  const body = (await response.json()) as { profileId: string | null };
  return body.profileId;
}

export async function createTargetProfile(input: TargetProfileWriteInput): Promise<SafeTargetProfile> {
  const parsedInput = TargetProfileWriteInputSchema.parse(input);
  const response = await request("/target-profiles", { method: "POST", body: JSON.stringify(parsedInput) });
  return parseSafeTargetProfile(await response.json());
}

export async function updateTargetProfile(id: string, patch: TargetProfilePatchInput): Promise<SafeTargetProfile> {
  const parsedPatch = TargetProfilePatchInputSchema.parse(patch);
  const response = await request(`/target-profiles/${id}`, { method: "PUT", body: JSON.stringify(parsedPatch) });
  return parseSafeTargetProfile(await response.json());
}

export async function deleteTargetProfile(id: string): Promise<void> {
  await request(`/target-profiles/${id}`, { method: "DELETE" });
}

export async function activateTargetProfile(id: string): Promise<void> {
  await request(`/target-profiles/${id}/activate`, { method: "POST" });
}

export async function deactivateTargetProfile(): Promise<void> {
  await request("/target-profiles/active", { method: "DELETE" });
}

const LoginStateResponseSchema = z.object({
  configured: z.boolean(),
  metadata: StorageStateMetadataSchema.nullable(),
});
export type LoginState = z.infer<typeof LoginStateResponseSchema>;

const LoginCaptureStatusSchema = z.enum(["AWAITING_LOGIN", "SAVING", "SAVED", "CANCELLED", "CLOSED", "TIMED_OUT", "FAILED"]);
export type LoginCaptureStatus = z.infer<typeof LoginCaptureStatusSchema>;

const LoginCaptureSchema = z.object({
  captureId: z.string(),
  profileId: z.string(),
  status: LoginCaptureStatusSchema,
  loginUrl: z.string(),
  warning: z.string().optional(),
});
export type LoginCapture = z.infer<typeof LoginCaptureSchema>;

export async function getLoginState(profileId: string): Promise<LoginState> {
  const response = await request(`/target-profiles/${profileId}/login-state`);
  return LoginStateResponseSchema.parse(await response.json());
}

export async function startLoginCapture(profileId: string): Promise<LoginCapture> {
  const response = await request(`/target-profiles/${profileId}/login-state/capture`, { method: "POST" });
  return LoginCaptureSchema.parse(await response.json());
}

export async function getLoginCapture(profileId: string, captureId: string): Promise<LoginCapture> {
  const response = await request(`/target-profiles/${profileId}/login-state/capture/${captureId}`);
  return LoginCaptureSchema.parse(await response.json());
}

export async function confirmLoginCapture(profileId: string, captureId: string): Promise<LoginCapture> {
  const response = await request(`/target-profiles/${profileId}/login-state/capture/${captureId}/confirm`, { method: "POST" });
  return LoginCaptureSchema.parse(await response.json());
}

export async function cancelLoginCapture(profileId: string, captureId: string): Promise<void> {
  await request(`/target-profiles/${profileId}/login-state/capture/${captureId}`, { method: "DELETE" });
}
