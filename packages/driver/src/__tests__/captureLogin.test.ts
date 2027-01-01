import { randomUUID } from "node:crypto";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { captureLoginForProfile, type CaptureLoginProfile } from "../captureLogin.js";
import { main } from "../captureLoginCli.js";
import { loadProfileLogin } from "../profileLogin.js";
import { loadLoginState, storageStatePathForAuthProfile } from "../storageStateStore.js";
import { startAuthTargetServer, type AuthTargetServer } from "./authTargetServer.js";

describe("capture-login CLI core", () => {
  let target: AuthTargetServer;

  beforeAll(async () => {
    target = await startAuthTargetServer();
  });

  afterAll(async () => {
    await target.close();
  });

  function profileFor(loginPath: string): CaptureLoginProfile {
    return {
      id: randomUUID(),
      name: "Staging Admin",
      baseUrl: `${target.baseUrl}/dashboard`,
      loginUrl: `${target.baseUrl}${loginPath}`,
      allowedDomains: [new URL(target.baseUrl).host],
    };
  }

  it("saves a named saved login (0600) once the user confirms, links it, and returns metadata only", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-capture-cli-"));
    const profile = profileFor("/sso");

    const linked: string[] = [];

    const metadata = await captureLoginForProfile({
      profile,
      linkProfile: (authProfile) => {
        linked.push(authProfile);
        return Promise.resolve();
      },
      storageStateDirectory: directory,
      headless: true,
      waitForConfirmation: () => Promise.resolve("confirmed"),
    });

    expect(metadata).toMatchObject({ profileId: profile.id, cookieCount: 1, targetOrigin: target.baseUrl });
    expect(linked).toEqual(["staging-admin"]);
    expect((await stat(storageStatePathForAuthProfile(directory, "staging-admin"))).mode & 0o777).toBe(0o600);
    expect((await loadProfileLogin(directory, { profileId: profile.id, authProfile: "staging-admin" }))?.storageState.cookies).toHaveLength(1);
    expect(await loadLoginState(directory, profile.id)).toBeUndefined();
  });

  it("saves nothing when the window is closed before confirming", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-capture-cli-closed-"));
    const profile = profileFor("/sso");

    await expect(
      captureLoginForProfile({ profile, storageStateDirectory: directory, headless: true, waitForConfirmation: () => Promise.resolve("closed") }),
    ).rejects.toThrow(/nothing was saved/);

    expect(await loadLoginState(directory, profile.id)).toBeUndefined();
  });

  it("refuses to open a login URL outside the profile's allowed domains, before launching any browser", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-capture-cli-guard-"));
    const profile: CaptureLoginProfile = { ...profileFor("/sso"), loginUrl: "https://idp.example.com/login" };

    await expect(
      captureLoginForProfile({ profile, storageStateDirectory: directory, headless: true, waitForConfirmation: () => Promise.resolve("confirmed") }),
    ).rejects.toThrow(/allowlist/);
  });

  it("refuses a production-looking login URL", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-capture-cli-prod-"));
    const profile = profileFor("/sso");

    await expect(
      captureLoginForProfile({
        profile,
        storageStateDirectory: directory,
        headless: true,
        productionUrlPatterns: [/127\.0\.0\.1/],
        waitForConfirmation: () => Promise.resolve("confirmed"),
      }),
    ).rejects.toThrow(/production/);
  });

  it("the CLI entry point demands --profile", async () => {
    await expect(main([])).rejects.toThrow(/usage: capture-login/);
  });
});
