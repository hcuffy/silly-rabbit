import { MAX_AUTH_PROFILE_FILE_BYTES, type BrowserStorageState } from "@silly-rabbit/driver";
import { AUTH_PROFILE_NAME_PATTERN, AuthProfileNameSchema, INTERNAL_AUTH_PROFILE_NAME_PATTERN } from "@silly-rabbit/shared";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, rm } from "node:fs/promises";
import { join, sep } from "node:path";
import { z } from "zod";

const PROFILE_FILE_SUFFIX = ".json";

const DEFAULT_COOKIE_EXPIRES = -1;

const BrowserStorageStateFileSchema = z.object({
  cookies: z.array(
    z.object({
      name: z.string(),
      value: z.string(),
      domain: z.string(),
      path: z.string(),
      expires: z.number().default(DEFAULT_COOKIE_EXPIRES),
      httpOnly: z.boolean().default(false),
      secure: z.boolean().default(false),
      sameSite: z.enum(["Strict", "Lax", "None"]).default("Lax"),
    }),
  ),
  origins: z.array(
    z.object({
      origin: z.string(),
      localStorage: z.array(z.object({ name: z.string(), value: z.string() })),
      indexedDB: z.array(z.unknown()).optional(),
    }),
  ),
});

export class AuthProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthProfileError";
  }
}

function profileNameFromFileName(fileName: string): string | undefined {
  if (!fileName.endsWith(PROFILE_FILE_SUFFIX)) {
    return undefined;
  }
  const name = fileName.slice(0, -PROFILE_FILE_SUFFIX.length);
  const parsed = AuthProfileNameSchema.safeParse(name);
  if (!parsed.success || INTERNAL_AUTH_PROFILE_NAME_PATTERN.test(name)) {
    return undefined;
  }
  return parsed.data;
}

async function realDirectoryOrUndefined(directory: string): Promise<string | undefined> {
  try {
    return await realpath(directory);
  } catch {
    return undefined;
  }
}

export async function listAuthProfileNames(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isFile()).flatMap((entry) => profileNameFromFileName(entry.name) ?? []);
  return names.toSorted((left, right) => left.localeCompare(right));
}

async function resolveAuthProfileFile(directory: string, requestedName: string): Promise<{ path: string; size: number }> {
  const parsedName = AuthProfileNameSchema.safeParse(requestedName);
  if (!parsedName.success || !AUTH_PROFILE_NAME_PATTERN.test(requestedName) || INTERNAL_AUTH_PROFILE_NAME_PATTERN.test(requestedName)) {
    throw new AuthProfileError("auth profile name is not valid");
  }
  const realDirectory = await realDirectoryOrUndefined(directory);
  if (!realDirectory) {
    throw new AuthProfileError("auth profile not found");
  }
  const candidate = join(realDirectory, `${parsedName.data}${PROFILE_FILE_SUFFIX}`);
  const candidateStats = await lstat(candidate).catch(() => undefined);
  if (!candidateStats) {
    throw new AuthProfileError("auth profile not found");
  }
  if (!candidateStats.isFile()) {
    throw new AuthProfileError("auth profile must be a regular file");
  }
  const realCandidate = await realpath(candidate);
  if (!realCandidate.startsWith(`${realDirectory}${sep}`)) {
    throw new AuthProfileError("auth profile must live inside the configured storage state directory");
  }
  return { path: realCandidate, size: candidateStats.size };
}

export async function resolveAuthProfilePath(directory: string, requestedName: string): Promise<string> {
  const { path, size } = await resolveAuthProfileFile(directory, requestedName);
  if (size > MAX_AUTH_PROFILE_FILE_BYTES) {
    throw new AuthProfileError("auth profile file is too large");
  }
  return path;
}

export async function deleteAuthProfile(directory: string, name: string): Promise<void> {
  const { path } = await resolveAuthProfileFile(directory, name);
  await rm(path, { force: true });
}

export async function readAuthProfileStorageState(path: string): Promise<BrowserStorageState> {
  let parsed: unknown;
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.size > MAX_AUTH_PROFILE_FILE_BYTES) {
        throw new AuthProfileError("auth profile must be a regular file within the size limit");
      }
      parsed = JSON.parse(await handle.readFile("utf8"));
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof AuthProfileError) {
      throw error;
    }
    parsed = undefined;
  }
  const result = BrowserStorageStateFileSchema.safeParse(parsed);
  if (!result.success) {
    throw new AuthProfileError("auth profile is not a valid browser storage state file");
  }
  return result.data;
}
