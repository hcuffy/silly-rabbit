import { AuthProfileNameSchema, StorageStateMetadataSchema, type StorageStateMetadata } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { BrowserContext } from "playwright";
import { z } from "zod";

export type BrowserStorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export const STORAGE_STATE_DIRECTORY_ENVIRONMENT_VARIABLE = "STORAGE_STATE_DIR";

const STORAGE_STATE_DIRECTORY_NAME = "storage-states";
const STORAGE_STATE_FILE_VERSION = 1;
const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
export const MAX_AUTH_PROFILE_FILE_BYTES = 5 * 1024 * 1024;

const ProfileIdSchema = z.string().uuid();

const StoredCookieSchema = z.looseObject({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.number(),
  httpOnly: z.boolean(),
  secure: z.boolean(),
  sameSite: z.enum(["Strict", "Lax", "None"]),
});

const StoredOriginSchema = z.looseObject({
  origin: z.string(),
  localStorage: z.array(z.object({ name: z.string(), value: z.string() })),
});

const StoredLoginStateFileSchema = z.object({
  version: z.literal(STORAGE_STATE_FILE_VERSION),
  profileId: ProfileIdSchema,
  capturedAt: z.string().datetime(),
  targetOrigin: z.string(),
  capturedFromOrigin: z.string(),
  storageState: z.object({
    cookies: z.array(StoredCookieSchema),
    origins: z.array(StoredOriginSchema),
  }),
});

export interface StoredLoginState {
  profileId: string;
  capturedAt: Date;
  targetOrigin: string;
  capturedFromOrigin: string;
  storageState: BrowserStorageState;
}

export interface SaveLoginStateInput {
  targetOrigin: string;
  capturedFromOrigin: string;
  storageState: BrowserStorageState;
}

export class StoredLoginStateError extends Error {
  constructor(profileId: string, cause: unknown) {
    super(`stored login state for profile ${profileId} is unreadable — capture it again`, { cause });
    this.name = "StoredLoginStateError";
  }
}

export class AuthProfileTooLargeError extends Error {
  constructor(name: string) {
    super(`captured login "${name}" exceeds the ${MAX_AUTH_PROFILE_FILE_BYTES} byte limit and could not be restored`);
    this.name = "AuthProfileTooLargeError";
  }
}

export function resolveStorageStateDirectory(environment: NodeJS.ProcessEnv = process.env, homeDirectory: string = homedir()): string {
  const configured = environment[STORAGE_STATE_DIRECTORY_ENVIRONMENT_VARIABLE];
  return configured && configured.length > 0 ? configured : join(homeDirectory, ".silly-rabbit", STORAGE_STATE_DIRECTORY_NAME);
}

export function storageStatePathForProfile(directory: string, profileId: string): string {
  return join(directory, `${ProfileIdSchema.parse(profileId)}.json`);
}

export interface LoginStateSummarySource {
  profileId: string;
  authProfile?: string;
  capturedAt: Date;
  targetOrigin?: string;
  capturedFromOrigin?: string;
  storageState: BrowserStorageState;
}

export function summarizeLoginState(state: LoginStateSummarySource): StorageStateMetadata {
  return StorageStateMetadataSchema.parse({
    profileId: state.profileId,
    authProfile: state.authProfile,
    capturedAt: state.capturedAt.toISOString(),
    targetOrigin: state.targetOrigin,
    capturedFromOrigin: state.capturedFromOrigin,
    cookieCount: state.storageState.cookies.length,
    cookieDomains: [...new Set(state.storageState.cookies.map((cookie) => cookie.domain))].sort(),
    localStorageOrigins: [...new Set(state.storageState.origins.map((origin) => origin.origin))].sort(),
  });
}

function hostnameOf(host: string): string {
  return new URL(`http://${host}`).hostname.toLowerCase();
}

function cookieAppliesToAllowedHost(cookieDomain: string, allowedHostnames: readonly string[]): boolean {
  const domain = cookieDomain.replace(/^\./, "").toLowerCase();
  return allowedHostnames.some((hostname) => hostname === domain || hostname.endsWith(`.${domain}`));
}

export function filterStorageStateToDomains(storageState: BrowserStorageState, allowedDomains: readonly string[]): BrowserStorageState {
  const allowedHosts = new Set(allowedDomains.map((domain) => domain.toLowerCase()));
  const allowedHostnames = allowedDomains.map(hostnameOf);
  return {
    ...storageState,
    cookies: storageState.cookies.filter((cookie) => cookieAppliesToAllowedHost(cookie.domain, allowedHostnames)),
    origins: storageState.origins.filter((origin) => allowedHosts.has(new URL(origin.origin).host.toLowerCase())),
  };
}

async function writePrivateFileAtomically(directory: string, finalPath: string, contents: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  await chmod(directory, DIRECTORY_MODE);
  const temporaryPath = `${finalPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { mode: FILE_MODE, flag: "wx" });
    await chmod(temporaryPath, FILE_MODE);
    await rename(temporaryPath, finalPath);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

export function storageStatePathForAuthProfile(directory: string, name: string): string {
  const parsedName = AuthProfileNameSchema.parse(name);
  const root = resolve(directory);
  const candidate = resolve(root, `${parsedName}.json`);
  if (!candidate.startsWith(`${root}${sep}`)) {
    throw new Error("auth profile path escapes the storage state directory");
  }
  return candidate;
}

export function assertAuthProfileFits(name: string, storageState: BrowserStorageState): string {
  const contents = JSON.stringify(storageState);
  if (Buffer.byteLength(contents) > MAX_AUTH_PROFILE_FILE_BYTES) {
    throw new AuthProfileTooLargeError(name);
  }
  return contents;
}

export async function saveAuthProfileStorageState(directory: string, name: string, storageState: BrowserStorageState): Promise<void> {
  const contents = assertAuthProfileFits(name, storageState);
  await writePrivateFileAtomically(directory, storageStatePathForAuthProfile(directory, name), contents);
}

export async function saveLoginState(directory: string, profileId: string, input: SaveLoginStateInput): Promise<StorageStateMetadata> {
  const finalPath = storageStatePathForProfile(directory, profileId);
  const state: StoredLoginState = { profileId, capturedAt: new Date(), ...input };
  const file = {
    version: STORAGE_STATE_FILE_VERSION,
    profileId,
    capturedAt: state.capturedAt.toISOString(),
    targetOrigin: input.targetOrigin,
    capturedFromOrigin: input.capturedFromOrigin,
    storageState: input.storageState,
  };
  StoredLoginStateFileSchema.parse(file);

  await writePrivateFileAtomically(directory, finalPath, JSON.stringify(file));
  return summarizeLoginState(state);
}

export async function loadLoginState(directory: string, profileId: string): Promise<StoredLoginState | undefined> {
  const path = storageStatePathForProfile(directory, profileId);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }

  try {
    const parsed = StoredLoginStateFileSchema.parse(JSON.parse(raw));
    if (parsed.profileId !== profileId) {
      throw new Error("stored login state belongs to a different profile");
    }
    return {
      profileId: parsed.profileId,
      capturedAt: new Date(parsed.capturedAt),
      targetOrigin: parsed.targetOrigin,
      capturedFromOrigin: parsed.capturedFromOrigin,
      storageState: parsed.storageState,
    };
  } catch (error) {
    throw new StoredLoginStateError(profileId, error);
  }
}

export async function readLoginStateMetadata(directory: string, profileId: string): Promise<StorageStateMetadata | undefined> {
  const state = await loadLoginState(directory, profileId);
  return state ? summarizeLoginState(state) : undefined;
}

export async function deleteLoginState(directory: string, profileId: string): Promise<boolean> {
  const path = storageStatePathForProfile(directory, profileId);
  const existed = await access(path).then(
    () => true,
    () => false,
  );
  await rm(path, { force: true });
  return existed;
}
