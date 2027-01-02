import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { runAuthoredTests } from "../authored/testCommand.js";
import { connectCliMongo } from "../cliMongo.js";
import { closeMongo } from "../runStore.js";
import { SessionRecordingStore } from "../sessionRecordingStore.js";
import { exportSessionToPlaywrightSpec } from "./sessionSpec.js";
import { exportTestToPlaywrightSpec } from "./testSpec.js";
import { exportRunToPlaywrightSpec, type ExportableRun } from "./runSpec.js";
import { ExportableSessionSchema } from "./types.js";

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPEC_FILE_PATTERN = /\.ts$/i;
const DEFAULT_MONGO_URI = "mongodb://localhost:27017/silly-rabbit";

export interface ExportCommandOptions {
  source: string;
  out: string;
  workingDirectory: string;
  environment?: NodeJS.ProcessEnv;
}

interface GeneratedSpec {
  name: string;
  content: string;
}

type StoredSource = { session: unknown } | { run: ExportableRun };

async function loadStoredSource(id: string, mongoUri: string): Promise<StoredSource> {
  const mongoConnection = await connectCliMongo(mongoUri);
  try {
    const session = await new SessionRecordingStore(mongoConnection.db).findById(id);
    if (session) {
      return { session };
    }
    const run = await mongoConnection.db.collection<ExportableRun & { _id: string }>("runs").findOne({ _id: id });
    if (!run) {
      throw new Error(`no session recording or run with id ${id}`);
    }
    const failedChecks = await mongoConnection.db
      .collection("findings")
      .countDocuments({ $or: [{ runId: id }, { runIds: id }], type: "BEHAVIOR_CHECK_FAILED" });
    return { run: { ...run, id, hasFailedChecks: failedChecks > 0 } };
  } finally {
    await closeMongo(mongoConnection);
  }
}

async function generateSpecs(options: ExportCommandOptions): Promise<GeneratedSpec[]> {
  const { source, workingDirectory, environment = process.env } = options;
  if (SESSION_ID_PATTERN.test(source)) {
    const stored = await loadStoredSource(source, environment.MONGO_URI ?? DEFAULT_MONGO_URI);
    if ("run" in stored) {
      return [{ name: `run-${source}`, content: exportRunToPlaywrightSpec(stored.run) }];
    }
    return [{ name: `session-${source}`, content: exportSessionToPlaywrightSpec(ExportableSessionSchema.parse(stored.session)) }];
  }
  if (extname(source) === ".json") {
    const session = JSON.parse(await readFile(resolve(workingDirectory, source), "utf8")) as unknown;
    return [{ name: basename(source, ".json"), content: exportSessionToPlaywrightSpec(ExportableSessionSchema.parse(session)) }];
  }
  if (!environment.TARGET_BASE_URL?.trim()) {
    throw new Error("--export-playwright needs TARGET_BASE_URL for YAML tests, because the bundled mock target only exists inside Silly Rabbit");
  }
  const results = await runAuthoredTests({ path: source, workingDirectory, environment });
  return results.map((result) => ({ name: basename(result.file, extname(result.file)), content: exportTestToPlaywrightSpec(result) }));
}

function specPaths(specs: GeneratedSpec[], out: string): string[] {
  if (SPEC_FILE_PATTERN.test(out)) {
    if (specs.length > 1) {
      throw new Error(`--out must be a directory when exporting ${specs.length} tests`);
    }
    return [out];
  }
  const used = new Set<string>();
  return specs.map(({ name }) => {
    let candidate = name;
    for (let suffix = 2; used.has(candidate.toLowerCase()); suffix++) {
      candidate = `${name}-${suffix}`;
    }
    used.add(candidate.toLowerCase());
    return join(out, `${candidate}.spec.ts`);
  });
}

export async function runExportCommand(options: ExportCommandOptions): Promise<string[]> {
  const specs = await generateSpecs(options);
  const paths = specPaths(specs, resolve(options.workingDirectory, options.out));
  for (const [index, path] of paths.entries()) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, specs[index]?.content ?? "");
  }
  return paths;
}
