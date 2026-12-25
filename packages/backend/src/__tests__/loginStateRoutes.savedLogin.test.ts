import { saveLoginState } from "@silly-rabbit/driver";
import type { AuthOutcome } from "@silly-rabbit/shared";
import { access, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeAllLoginCaptures } from "../loginCaptureRegistry.js";
import { linkProfileLogin } from "../profileLoginRemoval.js";
import { startLoginStateHarness, type LoginStateHarness, type CaptureResponseBody } from "./loginStateHarness.js";

describe("login-state routes — the linked saved login", () => {
  let harness: LoginStateHarness;
  let target: LoginStateHarness["target"];
  let storageStateDirectory: string;
  let injectAuthed: LoginStateHarness["injectAuthed"];
  let createProfile: LoginStateHarness["createProfile"];
  let captureAndConfirm: LoginStateHarness["captureAndConfirm"];

  async function linkedLoginPath(profileId: string): Promise<string> {
    const profile = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}` });
    return join(storageStateDirectory, `${profile.json<{ authProfile: string }>().authProfile}.json`);
  }

  async function saveLegacyLogin(profileId: string): Promise<void> {
    const storageState = { cookies: [], origins: [] };
    await saveLoginState(storageStateDirectory, profileId, { targetOrigin: target.baseUrl, capturedFromOrigin: target.baseUrl, storageState });
  }

  beforeAll(async () => {
    harness = await startLoginStateHarness();
    ({ target, storageStateDirectory, injectAuthed, createProfile, captureAndConfirm } = harness);
  }, 30_000);

  afterEach(async () => {
    await closeAllLoginCaptures();
  });

  afterAll(async () => {
    await harness.close();
  });

  it("DELETE removes the saved login and unlinks it from the profile", async () => {
    const profileId = await createProfile();
    await captureAndConfirm(profileId);
    const filePath = await linkedLoginPath(profileId);

    const response = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}/login-state` });

    expect(response.statusCode).toBe(204);
    await expect(access(filePath)).rejects.toThrow();
    const state = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(state.json()).toEqual({ configured: false, metadata: null });
    expect((await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}` })).json()).not.toHaveProperty("authProfile");
  }, 30_000);

  it("deleting the target profile also deletes its saved login", async () => {
    const profileId = await createProfile();
    await captureAndConfirm(profileId);
    const filePath = await linkedLoginPath(profileId);
    await expect(access(filePath)).resolves.toBeUndefined();

    const response = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}` });

    expect(response.statusCode).toBe(204);
    await expect(access(filePath)).rejects.toThrow();
  }, 30_000);

  it("keeps a saved login that another target profile still references", async () => {
    const first = await createProfile();
    const second = await createProfile();
    for (const profileId of [first, second]) {
      const started = await injectAuthed({
        method: "POST",
        url: `/target-profiles/${profileId}/login-state/capture`,
        payload: { authProfileName: "shared-login", overwrite: true },
      });
      const { captureId } = started.json<CaptureResponseBody>();
      await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
    }

    await injectAuthed({ method: "DELETE", url: `/target-profiles/${first}` });

    await expect(access(join(storageStateDirectory, "shared-login.json"))).resolves.toBeUndefined();
  }, 60_000);

  it("never overwrites an existing saved login that shares the profile's name", async () => {
    const existingPath = join(storageStateDirectory, "taken-name.json");
    await writeFile(existingPath, JSON.stringify({ cookies: [], origins: [] }));
    const profileId = await createProfile({ name: "Taken Name" });

    await captureAndConfirm(profileId);

    expect(await linkedLoginPath(profileId)).toBe(join(storageStateDirectory, `taken-name-${profileId.slice(0, 8)}.json`));
    expect(await readFile(existingPath, "utf8")).toBe(JSON.stringify({ cookies: [], origins: [] }));
  }, 30_000);

  it("still reads a profile-bound login file from before unification, and replaces it on the next capture", async () => {
    const profileId = await createProfile();
    await saveLegacyLogin(profileId);

    const legacy = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(legacy.json()).toMatchObject({ configured: true, metadata: { targetOrigin: target.baseUrl } });

    await captureAndConfirm(profileId);

    await expect(access(join(storageStateDirectory, `${profileId}.json`))).rejects.toThrow();
    const verified = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(verified.json<AuthOutcome>()).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  }, 60_000);

  it("reports not configured after the linked saved login is deleted from the saved-login list", async () => {
    const profileId = await createProfile();
    await captureAndConfirm(profileId);
    const profile = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}` });

    await injectAuthed({ method: "DELETE", url: `/auth-profiles/${profile.json<{ authProfile: string }>().authProfile}` });

    const state = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(state.json()).toEqual({ configured: false, metadata: null });
  }, 30_000);

  async function captureQuickLaunchLogin(name: string): Promise<string> {
    const payload = { name, targetUrl: `${target.baseUrl}/sso` };
    const started = await injectAuthed({ method: "POST", url: "/auth-profiles/capture", payload });
    const { captureId } = started.json<CaptureResponseBody>();
    await injectAuthed({ method: "POST", url: `/auth-profiles/${name}/capture/${captureId}/confirm` });
    const path = join(storageStateDirectory, `${name}.json`);
    await writeFile(path, JSON.stringify({ cookies: [], origins: [] }));
    return path;
  }

  it.each([
    ["through the saved-login list", "staging", (name: string) => injectAuthed({ method: "DELETE", url: `/auth-profiles/${name}` })],
    ["by hand", "staging-by-hand", (name: string) => rm(join(storageStateDirectory, `${name}.json`))],
  ])(
    "a login removed %s and reused by Quick Launch is neither overwritten nor deleted by the profile",
    async (_label, name, remove) => {
      const profileId = await createProfile({ name });
      await captureAndConfirm(profileId);
      await remove(name);
      const quickLaunchPath = await captureQuickLaunchLogin(name);
      const contents = await readFile(quickLaunchPath, "utf8");

      expect((await captureAndConfirm(profileId)).statusCode).toBe(200);
      expect(await readFile(quickLaunchPath, "utf8")).toBe(contents);
      await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}` });

      expect(await readFile(quickLaunchPath, "utf8")).toBe(contents);
    },
    60_000,
  );

  it("cancels an active capture when its target profile is deleted, leaving no session file", async () => {
    const profileId = await createProfile({ name: "deleted-mid-capture" });
    const started = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    const { captureId } = started.json<CaptureResponseBody>();

    expect((await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}` })).statusCode).toBe(204);
    const confirmed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });

    expect(confirmed.statusCode).toBe(409);
    await expect(access(join(storageStateDirectory, "deleted-mid-capture.json"))).rejects.toThrow();
  }, 30_000);

  it("rolls back the saved file when the profile is gone by the time the capture links it", async () => {
    const path = join(storageStateDirectory, "orphaned.json");
    await writeFile(path, JSON.stringify({ cookies: [], origins: [] }));

    const linking = linkProfileLogin(crypto.randomUUID(), "orphaned", { targetProfileRepo: harness.targetProfileRepo, storageStateDirectory });

    await expect(linking).rejects.toThrow(/deleted while its login was being captured/);
    await expect(access(path)).rejects.toThrow();
  });

  it("treats linked names differing only in case as the same saved login", async () => {
    const first = await createProfile();
    const second = await createProfile();
    for (const [profileId, authProfileName] of [
      [first, "Cased-Login"],
      [second, "cased-login"],
    ]) {
      const url = `/target-profiles/${profileId}/login-state/capture`;
      const started = await injectAuthed({ method: "POST", url, payload: { authProfileName, overwrite: true } });
      const { captureId } = started.json<CaptureResponseBody>();
      await injectAuthed({ method: "POST", url: `${url}/${captureId}/confirm` });
    }

    await injectAuthed({ method: "DELETE", url: `/target-profiles/${first}` });

    await expect(access(join(storageStateDirectory, "Cased-Login.json"))).resolves.toBeUndefined();
  }, 60_000);
});
