import { ProvidersStatusSchema, type ProvidersStatus } from "@silly-rabbit/shared";
import { request } from "./apiClient.js";

export async function getProvidersStatus(): Promise<ProvidersStatus> {
  const response = await request("/providers/status");
  return ProvidersStatusSchema.parse(await response.json());
}
