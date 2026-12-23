import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  deleteLoginState,
  filterStorageStateToDomains,
  loadLoginState,
  readLoginStateMetadata,
  resolveStorageStateDirectory,
  saveLoginState,
  storageStatePathForProfile,
  StoredLoginStateError,
  type BrowserStorageState,
} from "../storageStateStore.js";

const SECRET_COOKIE_VALUE = "secret-cookie-value-do-not-leak";
const SECRET_LOCAL_STORAGE_VALUE = "secret-local-storage-value-do-not-leak";

function buildStorageState(): BrowserStorageState {
  return {
    cookies: [
      {
        name: "session",
        value: SECRET_COOKIE_VALUE,
        domain: "app.example.com",
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
      {
        name: "csrf",
        value: "csrf-value",
        domain: ".example.com",
        path: "/",
        expires: 1_900_000_000,
        httpOnly: false,
        secure: true,
        sameSite: "None",
      },
    ],
    origins: [{ origin: "https://app.example.com", localStorage: [{ name: "token", value: SECRET_LOCAL_STORAGE_VALUE }] }],
  };
}

const saveInput = (): Parameters<typeof saveLoginState>[2] => ({
  targetOrigin: "https://app.example.com",
  capturedFromOrigin: "https://app.example.com",
  storageState: buildStorageState(),
});

describe("storageStateStore — per-profile login state on disk", () => {
  let directory: string;
  let profileId: string;

  beforeEach(async () => {
    directory = join(await mkdtemp(join(tmpdir(), "silly-rabbit-storage-state-")), "nested", "storage-states");
    profileId = randomUUID();
  });

  it("round-trips cookies and localStorage through save and load", async () => {
    await saveLoginState(directory, profileId, saveInput());

    const loaded = await loadLoginState(directory, profileId);

    expect(loaded?.storageState).toEqual(buildStorageState());
    expect(loaded?.profileId).toBe(profileId);
    expect(loaded?.targetOrigin).toBe("https://app.example.com");
    expect(loaded?.capturedAt).toBeInstanceOf(Date);
  });

  it("writes the file with 0600 permissions inside a 0700 directory", async () => {
    await saveLoginState(directory, profileId, saveInput());

    const fileMode = (await stat(storageStatePathForProfile(directory, profileId))).mode & 0o777;
    const directoryMode = (await stat(directory)).mode & 0o777;

    expect(fileMode).toBe(0o600);
    expect(directoryMode).toBe(0o700);
  });

  it("tightens an existing, more permissive directory to 0700", async () => {
    await mkdir(directory, { recursive: true });
    await chmod(directory, 0o755);

    await saveLoginState(directory, profileId, saveInput());

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
  });

  it("overwriting keeps 0600 and leaves no temporary files behind", async () => {
    await saveLoginState(directory, profileId, saveInput());
    await saveLoginState(directory, profileId, saveInput());

    const fileMode = (await stat(storageStatePathForProfile(directory, profileId))).mode & 0o777;

    expect(fileMode).toBe(0o600);
    expect(await readdir(directory)).toEqual([`${profileId}.json`]);
  });

  it("returns undefined, not an error, when no state exists for the profile", async () => {
    expect(await loadLoginState(directory, profileId)).toBeUndefined();
    expect(await readLoginStateMetadata(directory, profileId)).toBeUndefined();
  });

  it("metadata records capture time and origins but never a cookie or localStorage value", async () => {
    const saved = await saveLoginState(directory, profileId, saveInput());

    const metadata = await readLoginStateMetadata(directory, profileId);

    expect(metadata).toEqual(saved);
    expect(metadata).toMatchObject({
      profileId,
      targetOrigin: "https://app.example.com",
      capturedFromOrigin: "https://app.example.com",
      cookieCount: 2,
      cookieDomains: [".example.com", "app.example.com"],
      localStorageOrigins: ["https://app.example.com"],
    });
    expect(Date.parse(metadata?.capturedAt ?? "")).not.toBeNaN();
    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toContain(SECRET_COOKIE_VALUE);
    expect(serialized).not.toContain(SECRET_LOCAL_STORAGE_VALUE);
  });

  it("a corrupt file raises StoredLoginStateError instead of being silently ignored", async () => {
    await mkdir(directory, { recursive: true });
    await writeFile(storageStatePathForProfile(directory, profileId), "{ not json");

    await expect(loadLoginState(directory, profileId)).rejects.toBeInstanceOf(StoredLoginStateError);
  });

  it("a file whose profileId does not match its filename is rejected", async () => {
    await saveLoginState(directory, profileId, saveInput());
    const otherProfileId = randomUUID();
    await writeFile(storageStatePathForProfile(directory, otherProfileId), JSON.stringify({ ...(await readJson(directory, profileId)) }));

    await expect(loadLoginState(directory, otherProfileId)).rejects.toBeInstanceOf(StoredLoginStateError);
  });

  it("rejects a non-UUID profile id so a path can never escape the directory", async () => {
    await expect(saveLoginState(directory, "../../etc/passwd", saveInput())).rejects.toThrow();
    await expect(loadLoginState(directory, "../escape")).rejects.toThrow();
    expect(() => storageStatePathForProfile(directory, "a/b")).toThrow();
  });

  it("deleteLoginState removes the file and reports whether one existed", async () => {
    await saveLoginState(directory, profileId, saveInput());

    expect(await deleteLoginState(directory, profileId)).toBe(true);
    expect(await loadLoginState(directory, profileId)).toBeUndefined();
    expect(await deleteLoginState(directory, profileId)).toBe(false);
  });
});

async function readJson(directory: string, profileId: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(storageStatePathForProfile(directory, profileId), "utf8")) as Record<string, unknown>;
}

describe("resolveStorageStateDirectory", () => {
  it("defaults to a directory under the home directory, outside any repository", () => {
    expect(resolveStorageStateDirectory({}, "/home/someone")).toBe("/home/someone/.silly-rabbit/storage-states");
  });

  it("STORAGE_STATE_DIR overrides the default", () => {
    expect(resolveStorageStateDirectory({ STORAGE_STATE_DIR: "/data/login-state" }, "/home/someone")).toBe("/data/login-state");
  });

  it("an empty STORAGE_STATE_DIR falls back to the default", () => {
    expect(resolveStorageStateDirectory({ STORAGE_STATE_DIR: "" }, "/home/someone")).toBe("/home/someone/.silly-rabbit/storage-states");
  });
});

describe("filterStorageStateToDomains — third-party identity-provider state is never persisted", () => {
  const cookie = (domain: string): BrowserStorageState["cookies"][number] => ({
    name: "c",
    value: "v",
    domain,
    path: "/",
    expires: -1,
    httpOnly: false,
    secure: true,
    sameSite: "Lax",
  });

  it("keeps cookies for allowed hosts and their parent domains, drops IdP cookies", () => {
    const filtered = filterStorageStateToDomains(
      {
        cookies: [
          cookie("app.example.com"),
          cookie(".example.com"),
          cookie("accounts.google.com"),
          cookie("login.okta.com"),
          cookie("other.example.com"),
        ],
        origins: [],
      },
      ["app.example.com"],
    );

    expect(filtered.cookies.map((entry) => entry.domain)).toEqual(["app.example.com", ".example.com"]);
  });

  it("keeps only origins whose host (with port) is allowed", () => {
    const origin = (value: string): BrowserStorageState["origins"][number] => ({ origin: value, localStorage: [] });
    const filtered = filterStorageStateToDomains(
      {
        cookies: [],
        origins: [
          origin("https://app.example.com"),
          origin("https://accounts.google.com"),
          origin("http://127.0.0.1:4000"),
          origin("http://127.0.0.1:5000"),
        ],
      },
      ["app.example.com", "127.0.0.1:4000"],
    );

    expect(filtered.origins.map((entry) => entry.origin)).toEqual(["https://app.example.com", "http://127.0.0.1:4000"]);
  });

  it("matches the port-less hostname for cookies when the allowed entry has a port", () => {
    const filtered = filterStorageStateToDomains({ cookies: [cookie("127.0.0.1")], origins: [] }, ["127.0.0.1:4000"]);

    expect(filtered.cookies).toHaveLength(1);
  });
});
