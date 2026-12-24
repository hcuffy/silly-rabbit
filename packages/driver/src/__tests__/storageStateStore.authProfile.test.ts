import { mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { saveAuthProfileStorageState, storageStatePathForAuthProfile, type BrowserStorageState } from "../storageStateStore.js";

const SECRET_COOKIE_VALUE = "secret-cookie-value-do-not-leak";

const STORAGE_STATE: BrowserStorageState = {
  cookies: [
    { name: "session", value: SECRET_COOKIE_VALUE, domain: "app.example.com", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" },
  ],
  origins: [],
};

describe("named auth profile storage state", () => {
  let directory: string;

  beforeEach(async () => {
    directory = join(await mkdtemp(join(tmpdir(), "silly-rabbit-auth-profile-save-")), "storage-states");
  });

  it("writes the raw storage state to <name>.json with owner-only permissions", async () => {
    await saveAuthProfileStorageState(directory, "work-login", STORAGE_STATE);

    const path = storageStatePathForAuthProfile(directory, "work-login");
    expect(path).toBe(join(directory, "work-login.json"));
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(STORAGE_STATE);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
  });

  it("overwrites an existing profile and leaves no temporary files behind", async () => {
    await saveAuthProfileStorageState(directory, "work-login", STORAGE_STATE);
    await saveAuthProfileStorageState(directory, "work-login", { cookies: [], origins: [] });

    expect(JSON.parse(await readFile(join(directory, "work-login.json"), "utf8"))).toEqual({ cookies: [], origins: [] });
    expect(await readdir(directory)).toEqual(["work-login.json"]);
  });

  it.each(["../stolen", "a/b", "..", ".", "", "a\\b", "6f1c2b9e-1111-4222-8333-444455556666"])("refuses unsafe name %j", async (name) => {
    expect(() => storageStatePathForAuthProfile(directory, name)).toThrow();
    await expect(saveAuthProfileStorageState(directory, name, STORAGE_STATE)).rejects.toThrow();
  });
});
