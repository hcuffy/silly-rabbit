import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyQuickLaunchOptions, type QuickLaunchDeps } from "../quickLaunchResolution.js";

const IN_SCOPE_SECRET = "in-scope-cookie-value";
const SSO_SECRET = "third-party-sso-cookie-value";

function cookie(domain: string, value: string) {
  return { name: "sid", value, domain, path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" };
}

describe("applyQuickLaunchOptions — saved login scoping", () => {
  it("strips cookies and origins outside the allowed domains before the run launches", async () => {
    const storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-scoped-login-"));
    await writeFile(
      join(storageStateDirectory, "work.json"),
      JSON.stringify({
        cookies: [cookie("app.example.com", IN_SCOPE_SECRET), cookie(".example.com", IN_SCOPE_SECRET), cookie("login.sso-provider.com", SSO_SECRET)],
        origins: [
          { origin: "https://app.example.com", localStorage: [{ name: "a", value: IN_SCOPE_SECRET }] },
          { origin: "https://login.sso-provider.com", localStorage: [{ name: "b", value: SSO_SECRET }] },
        ],
      }),
    );
    const deps: QuickLaunchDeps = {
      allowedDomains: ["app.example.com"],
      productionUrlPatterns: [],
      storageStateDirectory,
      profileId: "stale-profile",
      storageState: "/some/other/path.json",
    };

    const effective = await applyQuickLaunchOptions(deps, { targetBaseUrl: "https://app.example.com", authProfile: "work" });

    const state = effective.authProfileStorageState;
    expect(state?.cookies.map((entry) => entry.domain)).toEqual(["app.example.com", ".example.com"]);
    expect(state?.origins.map((origin) => origin.origin)).toEqual(["https://app.example.com"]);
    expect(JSON.stringify(state)).not.toContain(SSO_SECRET);
    expect(effective.profileId).toBeUndefined();
    expect(effective.storageState).toBeUndefined();
  });
});
