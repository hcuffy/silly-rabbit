import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptCredential, encryptCredential, resolveCredentialEncryptionKey } from "../credentialCrypto.js";

describe("resolveCredentialEncryptionKey (same auto-generation pattern as SESSION_SECRET)", () => {
  let directory: string;
  let keyPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-credential-key-"));
    keyPath = join(directory, "credential-encryption-key");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("an explicit CREDENTIAL_ENCRYPTION_KEY in the environment always wins, no file touched", async () => {
    const key = await resolveCredentialEncryptionKey({ CREDENTIAL_ENCRYPTION_KEY: "explicit-key" }, keyPath);

    expect(key).toBe("explicit-key");
    await expect(readFile(keyPath, "utf8")).rejects.toThrow();
  });

  it("no env var, no file yet: generates a real crypto-random 32-byte key and persists it", async () => {
    const key = await resolveCredentialEncryptionKey({}, keyPath);

    expect(key).toMatch(/^[0-9a-f]{64}$/); // 32 bytes hex — real entropy, not a placeholder
    expect(await readFile(keyPath, "utf8")).toBe(key);
  });

  it(
    "survives a simulated restart: a second process-like call with no env var reads back the SAME " + "persisted key instead of generating a new one",
    async () => {
      const firstBoot = await resolveCredentialEncryptionKey({}, keyPath);
      const secondBoot = await resolveCredentialEncryptionKey({}, keyPath); // simulates a fresh process, same file

      expect(secondBoot).toBe(firstBoot);
    },
  );

  it("creates the parent directory if it doesn't exist yet (fresh .silly-rabbit/-style setup)", async () => {
    const nestedPath = join(directory, "nested", "does", "not", "exist", "credential-encryption-key");

    const key = await resolveCredentialEncryptionKey({}, nestedPath);

    expect(await readFile(nestedPath, "utf8")).toBe(key);
  });
});

describe("encryptCredential/decryptCredential (AES-256-GCM via node:crypto)", () => {
  it("round-trips a plaintext credential exactly", async () => {
    const key = await resolveCredentialEncryptionKey({}, join(await mkdtemp(join(tmpdir(), "silly-rabbit-crypto-")), "key"));

    const encrypted = encryptCredential("hunter2", key);
    expect(decryptCredential(encrypted, key)).toBe("hunter2");
  });

  it("the encrypted form never contains the plaintext as a substring", () => {
    const key = "0".repeat(64);
    const encrypted = encryptCredential("hunter2", key);

    expect(encrypted).not.toContain("hunter2");
    expect(encrypted.split(":")).toHaveLength(3);
  });

  it("two encryptions of the same plaintext produce different ciphertext (random IV per write)", () => {
    const key = "1".repeat(64);
    const first = encryptCredential("hunter2", key);
    const second = encryptCredential("hunter2", key);

    expect(first).not.toBe(second);
    expect(decryptCredential(first, key)).toBe("hunter2");
    expect(decryptCredential(second, key)).toBe("hunter2");
  });

  it("decrypting with the wrong key fails outright, no partial recovery", () => {
    const encrypted = encryptCredential("hunter2", "2".repeat(64));

    expect(() => decryptCredential(encrypted, "3".repeat(64))).toThrow();
  });
});

describe("credential encryption key file permissions", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-secret-mode-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function readMode(path: string): Promise<number> {
    return (await stat(path)).mode & 0o777;
  }

  it("writes the file 0600 inside a 0700 directory and leaves no temporary file", async () => {
    const parent = join(directory, "state");

    await resolveCredentialEncryptionKey({}, join(parent, "secret"));

    expect(await readMode(join(parent, "secret"))).toBe(0o600);
    expect(await readMode(parent)).toBe(0o700);
    expect(await readdir(parent)).toEqual(["secret"]);
  });

  it("leaves the mode of an existing directory alone", async () => {
    await chmod(directory, 0o755);

    await resolveCredentialEncryptionKey({}, join(directory, "secret"));

    expect(await readMode(directory)).toBe(0o755);
  });

  it("rejects an unreadable key file instead of replacing it", async () => {
    const path = join(directory, "secret");
    await writeFile(path, "existing", "utf8");
    await chmod(path, 0o000);

    await expect(resolveCredentialEncryptionKey({}, path)).rejects.toThrow("EACCES");

    await chmod(path, 0o600);
    expect(await readFile(path, "utf8")).toBe("existing");
  });

  it("tightens a previously world-readable file", async () => {
    const path = join(directory, "secret");
    await writeFile(path, "existing", "utf8");
    await chmod(path, 0o644);

    expect(await resolveCredentialEncryptionKey({}, path)).toBe("existing");
    expect(await readMode(path)).toBe(0o600);
  });
});
