import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AuthProfileTooLargeError, MAX_AUTH_PROFILE_FILE_BYTES, saveAuthProfileStorageState } from "../storageStateStore.js";

describe("saveAuthProfileStorageState size limit", () => {
  it("refuses a capture too large to restore and writes nothing", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-size-"));
    const localStorage = [{ name: "blob", value: "x".repeat(MAX_AUTH_PROFILE_FILE_BYTES) }];
    const state = { cookies: [], origins: [{ origin: "https://app.example", localStorage }] };

    await expect(saveAuthProfileStorageState(directory, "admin", state)).rejects.toThrow(AuthProfileTooLargeError);
    expect(await readdir(directory)).toEqual([]);
  });
});
