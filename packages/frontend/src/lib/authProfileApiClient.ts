import {
  AuthProfileCaptureRequestSchema,
  AuthProfileCaptureViewSchema,
  AuthProfileListSchema,
  type AuthProfileCaptureRequest,
  type AuthProfileCaptureView,
  type AuthProfileList,
} from "@silly-rabbit/shared";
import { request } from "./apiClient.js";

export async function listAuthProfiles(): Promise<AuthProfileList> {
  const response = await request("/auth-profiles");
  return AuthProfileListSchema.parse(await response.json());
}

function capturePath(name: string, captureId: string): string {
  return `/auth-profiles/${encodeURIComponent(name)}/capture/${encodeURIComponent(captureId)}`;
}

export async function startAuthProfileCapture(input: AuthProfileCaptureRequest): Promise<AuthProfileCaptureView> {
  const response = await request("/auth-profiles/capture", { method: "POST", body: JSON.stringify(AuthProfileCaptureRequestSchema.parse(input)) });
  return AuthProfileCaptureViewSchema.parse(await response.json());
}

export async function getAuthProfileCapture(name: string, captureId: string): Promise<AuthProfileCaptureView> {
  const response = await request(capturePath(name, captureId));
  return AuthProfileCaptureViewSchema.parse(await response.json());
}

export async function confirmAuthProfileCapture(name: string, captureId: string): Promise<AuthProfileCaptureView> {
  const response = await request(`${capturePath(name, captureId)}/confirm`, { method: "POST" });
  return AuthProfileCaptureViewSchema.parse(await response.json());
}

export async function cancelAuthProfileCapture(name: string, captureId: string): Promise<void> {
  await request(capturePath(name, captureId), { method: "DELETE" });
}

export async function deleteAuthProfile(name: string): Promise<void> {
  await request(`/auth-profiles/${encodeURIComponent(name)}`, { method: "DELETE" });
}
