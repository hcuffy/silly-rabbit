import { AuthProfileListSchema, type AuthProfileList } from "@silly-rabbit/shared";
import { request } from "./apiClient.js";

export async function listAuthProfiles(): Promise<AuthProfileList> {
  const response = await request("/auth-profiles");
  return AuthProfileListSchema.parse(await response.json());
}
