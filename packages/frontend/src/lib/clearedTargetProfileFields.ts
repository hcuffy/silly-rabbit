import type { ClearedTargetProfileFields, SafeTargetProfile, TargetProfileWriteInput } from "./targetProfileApiClient.js";

const VISIBLE_OPTIONAL_FIELDS = [
  "loginUrl",
  "emailSelector",
  "passwordSelector",
  "submitSelector",
  "nextSelector",
  "timeoutMs",
  "locationsPath",
] as const;

interface ClearedFieldsInput {
  initial: SafeTargetProfile | undefined;
  payload: TargetProfileWriteInput;
  clearCredentials: boolean;
}

export function findClearedFields({ initial, payload, clearCredentials }: ClearedFieldsInput): ClearedTargetProfileFields {
  const cleared: ClearedTargetProfileFields = {};
  for (const field of VISIBLE_OPTIONAL_FIELDS) {
    if (initial?.[field] !== undefined && payload[field] === undefined) {
      cleared[field] = null;
    }
  }
  if (clearCredentials) {
    cleared.email = null;
    cleared.password = null;
  }
  return cleared;
}
