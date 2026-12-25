import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { z } from "zod";
import { MAX_AUTH_PROFILE_FILE_BYTES, type BrowserStorageState } from "./storageStateStore.js";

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

export class AuthProfileFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthProfileFileError";
  }
}

export async function readAuthProfileFile(path: string): Promise<BrowserStorageState> {
  let parsed: unknown;
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.size > MAX_AUTH_PROFILE_FILE_BYTES) {
        throw new AuthProfileFileError("auth profile must be a regular file within the size limit");
      }
      parsed = JSON.parse(await handle.readFile("utf8"));
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof AuthProfileFileError) {
      throw error;
    }
    parsed = undefined;
  }
  const result = BrowserStorageStateFileSchema.safeParse(parsed);
  if (!result.success) {
    throw new AuthProfileFileError("auth profile is not a valid browser storage state file");
  }
  return result.data;
}
