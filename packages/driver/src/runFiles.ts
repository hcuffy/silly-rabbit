import { describeFormatError, parseRabbitRun, peekRabbitFileType, resolveRunFile, RUN_FILE_TYPE } from "@silly-rabbit/format";
import type { FormatError, ResolvedRunRequest } from "@silly-rabbit/format";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";

export const RUN_FILE_SUFFIX = ".rabbit.yaml";
export const MAX_RUN_FILE_BYTES = 256 * 1024;
const RUN_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class RunFileError extends Error {
  readonly formatErrors: FormatError[];

  constructor(message: string, formatErrors: FormatError[] = []) {
    super(message);
    this.name = "RunFileError";
    this.formatErrors = formatErrors;
  }
}

export interface LoadedRunFile {
  file: string;
  name: string;
  requests: ResolvedRunRequest[];
}

export interface DiscoveredRunFile {
  name: string;
  file: string;
}

async function readRunFileSource(file: string, displayName: string): Promise<string> {
  const fileStats = await stat(file).catch(() => undefined);
  if (!fileStats?.isFile()) {
    throw new RunFileError(`run file not found: ${displayName}`);
  }
  if (fileStats.size > MAX_RUN_FILE_BYTES) {
    throw new RunFileError(`run file is larger than ${MAX_RUN_FILE_BYTES} bytes: ${displayName}`);
  }
  return readFile(file, "utf8");
}

async function loadRunFile(file: string, displayName: string): Promise<LoadedRunFile> {
  const source = await readRunFileSource(file, displayName);
  const parsed = parseRabbitRun({ file: displayName, source });
  if (!parsed.ok) {
    throw new RunFileError(parsed.errors.map(describeFormatError).join("\n"), parsed.errors);
  }
  return { file, name: parsed.value.name, requests: resolveRunFile(parsed.value) };
}

export async function loadRunFileAtPath(file: string): Promise<LoadedRunFile> {
  const resolvedFile = resolve(file);
  return loadRunFile(resolvedFile, resolvedFile);
}

export async function loadRunFileByName(name: string, directory: string): Promise<LoadedRunFile> {
  if (!RUN_FILE_NAME_PATTERN.test(name) || name.includes("..")) {
    throw new RunFileError(`invalid run file name "${name}": use letters, digits, ".", "_" and "-" only`);
  }
  const displayName = `${name}${RUN_FILE_SUFFIX}`;
  const [realDirectory, realFile] = await Promise.all([realpath(directory), realpath(join(directory, displayName))]).catch(() => {
    throw new RunFileError(`run file not found: ${displayName}`);
  });
  if (!realFile.startsWith(`${realDirectory}${sep}`)) {
    throw new RunFileError(`run file "${name}" resolves outside the run file directory`);
  }
  return loadRunFile(realFile, displayName);
}

export async function discoverRunFiles(directory: string): Promise<DiscoveredRunFile[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const candidates = entries.filter((entry) => entry.isFile() && entry.name.endsWith(RUN_FILE_SUFFIX));
  const discovered: DiscoveredRunFile[] = [];
  for (const candidate of candidates) {
    const file = join(directory, candidate.name);
    const source = await readRunFileSource(file, candidate.name).catch(() => undefined);
    if (source !== undefined && peekRabbitFileType(source) === RUN_FILE_TYPE) {
      discovered.push({ name: basename(candidate.name, RUN_FILE_SUFFIX), file });
    }
  }
  return discovered.sort((left, right) => left.name.localeCompare(right.name));
}

export async function loadRunFileByReference(reference: string, directory: string): Promise<LoadedRunFile> {
  const looksLikePath = reference.includes("/") || reference.includes("\\") || reference.endsWith(".yaml");
  return looksLikePath ? loadRunFileAtPath(resolve(directory, reference)) : loadRunFileByName(reference, directory);
}
