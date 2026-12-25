import type { TargetProfile } from "./schemas/targetProfile.js";

export interface TargetProfileLoginCreds {
  loginUrl: string;
  email: string;
  password: string;
  emailSelector: string;
  passwordSelector: string;
  submitSelector: string;
  nextSelector?: string;
  timeoutMs?: number;
  loginReadyTimeoutMs?: number;
}

export interface TargetProfileOverrides {
  profileId: string;
  authProfile?: string;
  baseUrl: string;
  loginUrl?: string;
  loginCreds?: TargetProfileLoginCreds;
  allowedDomains: string[];
  charterNav: { locationsPath?: string };
}

function buildLoginCreds(profile: TargetProfile): TargetProfileLoginCreds | undefined {
  const { loginUrl, email, password, emailSelector, passwordSelector, submitSelector } = profile;
  if (!loginUrl || !email || !password || !emailSelector || !passwordSelector || !submitSelector) {
    return undefined;
  }

  return {
    loginUrl,
    email,
    password,
    emailSelector,
    passwordSelector,
    submitSelector,
    nextSelector: profile.nextSelector,
    timeoutMs: profile.timeoutMs,
    loginReadyTimeoutMs: profile.loginReadyTimeoutMs,
  };
}

export function buildTargetProfileOverrides(profile: TargetProfile): TargetProfileOverrides {
  return {
    profileId: profile.id,
    authProfile: profile.authProfile,
    baseUrl: profile.baseUrl,
    loginUrl: profile.loginUrl,
    loginCreds: buildLoginCreds(profile),
    allowedDomains: profile.allowedDomains,
    charterNav: { locationsPath: profile.locationsPath },
  };
}
