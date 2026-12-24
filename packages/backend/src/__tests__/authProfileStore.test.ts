import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { AuthProfileError, listAuthProfileNames, readAuthProfileStorageState, resolveAuthProfilePath } from "../authProfileStore.js";

const VALID_STORAGE_STATE = JSON.stringify({
  cookies: [{ name: "session", value: "cookie-secret-value-123", domain: "app.example.com", path: "/" }],
  origins: [],
});

describe("auth profile store", () => {
  let directory: string;
  let outside: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-auth-profiles-"));
    outside = await mkdtemp(join(tmpdir(), "silly-rabbit-auth-outside-"));
    await writeFile(join(outside, "stolen.json"), VALID_STORAGE_STATE);
  });

  describe("listAuthProfileNames", () => {
    it("lists only valid profile names, sorted, without reading file contents", async () => {
      await writeFile(join(directory, "work-account.json"), VALID_STORAGE_STATE);
      await writeFile(join(directory, "alpha.v2.json"), "not even json");
      await writeFile(join(directory, "notes.txt"), "x");
      await writeFile(join(directory, "has space.json"), VALID_STORAGE_STATE);
      await writeFile(join(directory, "semi;colon.json"), VALID_STORAGE_STATE);
      await writeFile(join(directory, "6f1c2b9e-1111-4222-8333-444455556666.json"), VALID_STORAGE_STATE);
      await mkdir(join(directory, "folder.json"));

      const names = await listAuthProfileNames(directory);

      expect(names).toEqual(["alpha.v2", "work-account"]);
      expect(JSON.stringify(names)).not.toContain("cookie-secret-value-123");
    });

    it("omits symlinked entries", async () => {
      await symlink(join(outside, "stolen.json"), join(directory, "linked.json"));
      expect(await listAuthProfileNames(directory)).toEqual([]);
    });

    it("returns an empty list when the directory does not exist", async () => {
      expect(await listAuthProfileNames(join(directory, "missing"))).toEqual([]);
    });
  });

  describe("resolveAuthProfilePath", () => {
    it("resolves a valid profile to its real path inside the directory", async () => {
      await writeFile(join(directory, "work-account.json"), VALID_STORAGE_STATE);
      const resolved = await resolveAuthProfilePath(directory, "work-account");
      expect(resolved.endsWith("work-account.json")).toBe(true);
    });

    it.each(["../stolen", "..", ".", "a/b", "a\\b", "", "name with space", "name\u0000", "%2e%2e%2fstolen", "x".repeat(101)])(
      "rejects the invalid name %j",
      async (name) => {
        await expect(resolveAuthProfilePath(directory, name)).rejects.toBeInstanceOf(AuthProfileError);
      },
    );

    it("rejects internal per-target-profile login state ids", async () => {
      await writeFile(join(directory, "6f1c2b9e-1111-4222-8333-444455556666.json"), VALID_STORAGE_STATE);
      await expect(resolveAuthProfilePath(directory, "6f1c2b9e-1111-4222-8333-444455556666")).rejects.toBeInstanceOf(AuthProfileError);
    });

    it("rejects a profile file that is a symlink pointing outside the directory", async () => {
      await symlink(join(outside, "stolen.json"), join(directory, "linked.json"));
      await expect(resolveAuthProfilePath(directory, "linked")).rejects.toThrow("regular file");
    });

    it("rejects a profile whose directory entry is itself a directory", async () => {
      await mkdir(join(directory, "folder.json"));
      await expect(resolveAuthProfilePath(directory, "folder")).rejects.toBeInstanceOf(AuthProfileError);
    });

    it("rejects a missing profile and a missing directory with a generic message", async () => {
      await expect(resolveAuthProfilePath(directory, "absent")).rejects.toThrow("not found");
      await expect(resolveAuthProfilePath(join(directory, "missing"), "absent")).rejects.toThrow("not found");
    });
  });

  describe("readAuthProfileStorageState", () => {
    it("reads a Playwright storage state, filling cookie defaults", async () => {
      await writeFile(join(directory, "good.json"), VALID_STORAGE_STATE);
      const state = await readAuthProfileStorageState(join(directory, "good.json"));
      expect(state.cookies).toEqual([
        {
          name: "session",
          value: "cookie-secret-value-123",
          domain: "app.example.com",
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        },
      ]);
    });

    it("rejects other content without echoing it", async () => {
      await writeFile(join(directory, "bad.json"), JSON.stringify({ cookies: "cookie-secret-value-123" }));
      await writeFile(join(directory, "garbage.json"), "{ nope");

      for (const file of ["bad.json", "garbage.json", "absent.json"]) {
        const rejection = readAuthProfileStorageState(join(directory, file));
        await expect(rejection).rejects.toBeInstanceOf(AuthProfileError);
        await expect(rejection).rejects.not.toThrow(/cookie-secret-value-123/);
      }
    });

    it("refuses to follow a symlink swapped in after resolution", async () => {
      await symlink(join(outside, "stolen.json"), join(directory, "swapped.json"));
      await expect(readAuthProfileStorageState(join(directory, "swapped.json"))).rejects.toBeInstanceOf(AuthProfileError);
    });
  });
});
