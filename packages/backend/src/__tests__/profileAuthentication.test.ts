import { saveLoginState, type BrowserStorageState } from "@silly-rabbit/driver";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveLoginState } from "../profileAuthentication.js";

const STORAGE_STATE: BrowserStorageState = { cookies: [], origins: [] };

async function seedProfile(): Promise<{ directory: string; profileId: string }> {
  const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-profile-auth-"));
  const profileId = randomUUID();
  await saveLoginState(directory, profileId, {
    targetOrigin: "https://app.example.com",
    capturedFromOrigin: "https://app.example.com",
    storageState: STORAGE_STATE,
  });
  return { directory, profileId };
}

describe("resolveLoginState — which stored login a run gets", () => {
  it("returns undefined when nothing is configured (clean no-storageState path)", async () => {
    expect(await resolveLoginState({})).toBeUndefined();
  });

  it("returns undefined for a profile with no stored file, without throwing", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-profile-auth-empty-"));

    expect(await resolveLoginState({ profileId: randomUUID(), storageStateDirectory: directory })).toBeUndefined();
  });

  it("returns the profile's stored state with its capture time", async () => {
    const { directory, profileId } = await seedProfile();

    const resolved = await resolveLoginState({ profileId, storageStateDirectory: directory });

    expect(resolved?.storageState).toEqual(STORAGE_STATE);
    expect(resolved?.capturedAt).toBeInstanceOf(Date);
  });

  it("credentials take precedence: no stored state is attached when auto-login credentials are configured", async () => {
    const { directory, profileId } = await seedProfile();
    const loginCreds = {
      loginUrl: "https://app.example.com/login",
      email: "someone@example.com",
      password: "not-a-real-password",
      emailSelector: "#email",
      passwordSelector: "#password",
      submitSelector: "#submit",
    };

    expect(await resolveLoginState({ profileId, storageStateDirectory: directory, loginCreds })).toBeUndefined();
  });

  it("the per-profile state wins over the legacy STORAGE_STATE_PATH file", async () => {
    const { directory, profileId } = await seedProfile();
    const legacyPath = join(directory, "legacy.json");
    await writeFile(legacyPath, JSON.stringify(STORAGE_STATE));

    const resolved = await resolveLoginState({ profileId, storageStateDirectory: directory, storageState: legacyPath });

    expect(typeof resolved?.storageState).toBe("object");
  });

  it("falls back to the legacy STORAGE_STATE_PATH when the profile has none, and ignores a missing legacy file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-profile-auth-legacy-"));
    const legacyPath = join(directory, "legacy.json");
    await writeFile(legacyPath, JSON.stringify(STORAGE_STATE));

    expect((await resolveLoginState({ storageState: legacyPath }))?.storageState).toBe(legacyPath);
    expect(await resolveLoginState({ storageState: join(directory, "missing.json") })).toBeUndefined();
  });
});
