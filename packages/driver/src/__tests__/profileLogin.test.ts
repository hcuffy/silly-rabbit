import { mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadProfileLogin, resolveProfileLoginName } from "../profileLogin.js";
import { StoredLoginStateError } from "../storageStateStore.js";

const PROFILE_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

function temporaryDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "silly-rabbit-profile-login-"));
}

function cookie(domain: string) {
  return { name: "session", value: "secret", domain, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" };
}

describe("resolveProfileLoginName", () => {
  it.each([
    ["Staging Admin", "staging-admin"],
    ["../../etc/passwd", "etc-passwd"],
    ["..", "profile-0f8fad5b"],
    ["日本語", "profile-0f8fad5b"],
  ])("turns the profile name %s into the safe saved-login name %s", async (name, expected) => {
    expect(await resolveProfileLoginName(await temporaryDirectory(), { id: PROFILE_ID, name })).toBe(expected);
  });

  it("keeps the name a profile is already linked to", async () => {
    const owner = { id: PROFILE_ID, name: "Renamed", authProfile: "original" };

    expect(await resolveProfileLoginName(await temporaryDirectory(), owner)).toBe("original");
  });
});

describe("loadProfileLogin with a linked saved login", () => {
  it("restores only the cookies for the profile's allowed domains", async () => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, "work.json"), JSON.stringify({ cookies: [cookie("app.example.com"), cookie("other.test")], origins: [] }));

    const login = await loadProfileLogin(directory, { profileId: PROFILE_ID, authProfile: "work", allowedDomains: ["app.example.com"] });

    expect(login?.storageState.cookies.map((entry) => entry.domain)).toEqual(["app.example.com"]);
  });

  it("refuses a symlinked saved login", async () => {
    const directory = await temporaryDirectory();
    const outside = join(await temporaryDirectory(), "outside.json");
    await writeFile(outside, JSON.stringify({ cookies: [], origins: [] }));
    await symlink(outside, join(directory, "work.json"));

    await expect(loadProfileLogin(directory, { profileId: PROFILE_ID, authProfile: "work" })).rejects.toThrow(StoredLoginStateError);
  });
});
