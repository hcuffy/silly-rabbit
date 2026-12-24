import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const OWNER_ONLY_FILE_MODE = 0o600;
const OWNER_ONLY_DIRECTORY_MODE = 0o700;
const GROUP_AND_OTHER_BITS = 0o077;

async function writeSecretFile(path: string, secret: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: OWNER_ONLY_DIRECTORY_MODE });
  const temporaryPath = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporaryPath, secret, { encoding: "utf8", mode: OWNER_ONLY_FILE_MODE, flag: "wx" });
    await chmod(temporaryPath, OWNER_ONLY_FILE_MODE);
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function restrictToOwner(path: string): Promise<void> {
  const { mode } = await stat(path);
  if ((mode & GROUP_AND_OTHER_BITS) !== 0) {
    await chmod(path, OWNER_ONLY_FILE_MODE);
  }
}

async function readSecretFile(path: string): Promise<string | undefined> {
  try {
    const existing = (await readFile(path, "utf8")).trim();
    return existing || undefined;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function resolvePersistedSecret(path: string, byteLength: number): Promise<string> {
  const existing = await readSecretFile(path);
  if (existing) {
    await restrictToOwner(path);
    return existing;
  }

  const generated = randomBytes(byteLength).toString("hex");
  await writeSecretFile(path, generated);
  return generated;
}
