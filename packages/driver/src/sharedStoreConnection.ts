import { connectMongo, type RunStoreConnection } from "./runStore.js";

const DEFAULT_MONGO_URI = "mongodb://localhost:27017/silly-rabbit";
const DEFAULT_PROBE_TIMEOUT_MS = 2000;

export async function connectSharedStore(environment: NodeJS.ProcessEnv): Promise<RunStoreConnection | undefined> {
  const configuredUri = environment.MONGO_URI || environment.MONGODB_URI;
  if (configuredUri) {
    return connectMongo(configuredUri);
  }
  try {
    return await connectMongo(DEFAULT_MONGO_URI, { serverSelectionTimeoutMS: DEFAULT_PROBE_TIMEOUT_MS });
  } catch {
    console.warn("No shared store configured or reachable: results are kept in the local state file and will not show in the dashboard.");
    return undefined;
  }
}
