import { z } from "zod";
import { HttpUrlSchema } from "../quickLaunch.js";
import { AuthProfileNameSchema } from "./authProfileName.js";

export const AuthProfileCaptureRequestSchema = z.object({
  name: AuthProfileNameSchema,
  targetUrl: HttpUrlSchema,
  overwrite: z.boolean().optional(),
});

export const AuthProfileCaptureStatusSchema = z.enum(["AWAITING_LOGIN", "SAVING", "SAVED", "CANCELLED", "CLOSED", "TIMED_OUT", "FAILED"]);

export const AuthProfileCaptureViewSchema = z.object({
  captureId: z.string(),
  name: AuthProfileNameSchema,
  status: AuthProfileCaptureStatusSchema,
  loginUrl: z.string(),
  warning: z.string().optional(),
});

export type AuthProfileCaptureRequest = z.infer<typeof AuthProfileCaptureRequestSchema>;
export type AuthProfileCaptureStatus = z.infer<typeof AuthProfileCaptureStatusSchema>;
export type AuthProfileCaptureView = z.infer<typeof AuthProfileCaptureViewSchema>;
