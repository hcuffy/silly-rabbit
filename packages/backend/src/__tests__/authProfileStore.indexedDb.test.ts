import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readAuthProfileStorageState } from "../authProfileStore.js";

describe("auth profile IndexedDB", () => {
  it("keeps IndexedDB entries when restoring a saved login", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "silly-rabbit-idb-")), "admin.json");
    const indexedDB = [{ name: "firebaseLocalStorageDb", version: 1, stores: [] }];
    await writeFile(path, JSON.stringify({ cookies: [], origins: [{ origin: "https://app.example", localStorage: [], indexedDB }] }));

    const state = await readAuthProfileStorageState(path);

    expect(state.origins[0]).toMatchObject({ indexedDB });
  });
});
