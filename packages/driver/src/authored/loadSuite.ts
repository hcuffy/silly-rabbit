import {
  describeFormatError,
  MODULE_FILE_TYPE,
  parseRabbitModule,
  parseRabbitTest,
  peekRabbitFileType,
  TEST_FILE_TYPE,
  type EnvironmentVariables,
  type ParseResult,
} from "@silly-rabbit/format";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { AuthoredTestError } from "./errors.js";
import type { TestSuite } from "./types.js";

const YAML_FILE_PATTERN = /\.ya?ml$/i;
const NON_TEST_FILE_TYPES: ReadonlySet<string> = new Set(["silly-rabbit/run/v1", "silly-rabbit/config/v1"]);
const MAX_TEST_FILE_BYTES = 256 * 1024;

export interface LoadSuiteOptions {
  path: string;
  workingDirectory: string;
  environment: EnvironmentVariables;
}

async function listYamlFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => !entry.isDirectory() && YAML_FILE_PATTERN.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !file.split(sep).includes("node_modules"))
    .sort();
}

function unwrap<Value>(result: ParseResult<Value>): Value {
  if (!result.ok) {
    throw new AuthoredTestError(result.errors.map(describeFormatError).join("\n"));
  }
  return result.value;
}

function placeholdersFor(variableNames: string[]): EnvironmentVariables {
  return Object.fromEntries(variableNames.map((name) => [name, `{{ env.${name} }}`]));
}

async function addFile(suite: TestSuite, file: string, options: LoadSuiteOptions & { isSelected: boolean }): Promise<void> {
  if ((await stat(file)).size > MAX_TEST_FILE_BYTES) {
    throw new AuthoredTestError(`file is larger than ${MAX_TEST_FILE_BYTES} bytes: ${file}`);
  }
  const source = await readFile(file, "utf8");
  const input = { file, source, env: options.environment };
  const fileType = peekRabbitFileType(source);
  let variableNames: string[] = [];
  if (fileType === MODULE_FILE_TYPE) {
    const parsed = unwrap(parseRabbitModule(input));
    const existing = suite.modules.get(parsed.module.name);
    if (existing) {
      throw new AuthoredTestError(`module "${parsed.module.name}" is defined twice: ${existing.file} and ${file}`);
    }
    const templated = parseRabbitModule({ ...input, env: placeholdersFor(parsed.variableNames) });
    suite.modules.set(parsed.module.name, { file, module: parsed.module, template: templated.ok ? templated.value.module : undefined });
    variableNames = parsed.variableNames;
  } else if (options.isSelected && !NON_TEST_FILE_TYPES.has(fileType ?? "")) {
    const parsed = unwrap(parseRabbitTest(input));
    const templated = parseRabbitTest({ ...input, env: placeholdersFor(parsed.variableNames) });
    suite.tests.push({ file, test: parsed.test, template: templated.ok ? templated.value.test : undefined });
    variableNames = parsed.variableNames;
  }
  for (const name of variableNames) {
    suite.secrets.set(name, options.environment[name] ?? "");
  }
}

export async function loadSuite(options: LoadSuiteOptions): Promise<TestSuite> {
  const target = resolve(options.workingDirectory, options.path);
  const targetStats = await stat(target).catch(() => {
    throw new AuthoredTestError(`test path not found: ${options.path}`);
  });
  const defaultRoot = resolve(options.workingDirectory, "tests");
  const ownRoot = targetStats.isDirectory() ? target : resolve(target, "..");
  const root = target.startsWith(`${defaultRoot}${sep}`) ? defaultRoot : ownRoot;

  const suite: TestSuite = { tests: [], modules: new Map(), secrets: new Map() };
  for (const file of await listYamlFiles(root)) {
    const isSelected = file === target || (targetStats.isDirectory() && file.startsWith(`${target}${sep}`));
    const isModule = isSelected || peekRabbitFileType(await readFile(file, "utf8")) === MODULE_FILE_TYPE;
    if (isModule) {
      await addFile(suite, file, { ...options, isSelected });
    }
  }
  if (suite.tests.length === 0) {
    throw new AuthoredTestError(`no test files (fileType: ${TEST_FILE_TYPE}) found at ${options.path}`);
  }
  return suite;
}
