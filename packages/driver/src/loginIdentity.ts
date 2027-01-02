import { createHash } from "node:crypto";

export interface LoginIdentitySources {
  loginCreds?: { email: string };
  hasStoredLogin?: boolean;
  profileId?: string;
  authProfile?: string;
}

function resolveAccountKey({ loginCreds, hasStoredLogin, profileId, authProfile }: LoginIdentitySources): string | undefined {
  if (loginCreds) {
    return `credentials:${loginCreds.email.trim().toLowerCase()}`;
  }
  return hasStoredLogin ? `stored:${authProfile ?? profileId ?? ""}` : undefined;
}

export function deriveLoginIdentity(sources: LoginIdentitySources): string | undefined {
  const accountKey = resolveAccountKey(sources);
  return accountKey === undefined ? undefined : createHash("sha256").update(accountKey).digest("hex");
}
