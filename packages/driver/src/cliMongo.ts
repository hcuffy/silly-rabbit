import { MongoClient } from "mongodb";
import type { RunStoreConnection } from "./runStore.js";

const MONGO_SELECTION_TIMEOUT_MS = 3000;

export async function connectCliMongo(uri: string): Promise<RunStoreConnection> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: MONGO_SELECTION_TIMEOUT_MS });
  try {
    await client.connect();
  } catch (error) {
    await client.close();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot reach MongoDB (${reason}). Start it with "pnpm db:up" or point MONGO_URI at a running server.`, { cause: error });
  }
  return { client, db: client.db() };
}
