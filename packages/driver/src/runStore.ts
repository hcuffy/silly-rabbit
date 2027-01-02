import { credentialFreeCollection, RunSchema, type Run } from "@silly-rabbit/shared";
import { MongoClient, type Collection, type Db, type MongoClientOptions } from "mongodb";
import { z } from "zod";
import { currentProcess, type OwnerProcess } from "./ownerProcess.js";

type RunDocument = Omit<Run, "id"> & { _id: string; ownerProcess?: OwnerProcess };

const RunPatchSchema = RunSchema.omit({ id: true, charter: true, mode: true, targetBaseUrl: true, startedAt: true }).partial();
export type RunPatch = z.infer<typeof RunPatchSchema>;

export function stripUndefinedKeys<T extends object>(document: T): T {
  for (const key of Object.keys(document) as (keyof T)[]) {
    if (document[key] === undefined) {
      delete document[key];
    }
  }
  return document;
}

const ACTIVE_STATUSES: Run["status"][] = ["PENDING", "RUNNING", "AWAITING_SAFETY_CONFIRMATION"];

function toDocument(run: Run): RunDocument {
  const { id, ...rest } = run;
  return stripUndefinedKeys({ _id: id, ...rest });
}

export interface RunStoreConnection {
  client: MongoClient;
  db: Db;
}

export async function connectMongo(uri: string, options: MongoClientOptions = {}): Promise<RunStoreConnection> {
  const client = new MongoClient(uri, options);
  await client.connect();
  return { client, db: client.db() };
}

export async function closeMongo(connection: RunStoreConnection): Promise<void> {
  await connection.client.close();
}

export class RunStore {
  private readonly collection: Collection<RunDocument>;

  constructor(db: Db) {
    this.collection = credentialFreeCollection(db.collection<RunDocument>("runs"));
  }

  async create(run: Run): Promise<void> {
    await this.collection.insertOne({ ...toDocument(RunSchema.parse(run)), ownerProcess: currentProcess() });
  }

  async updateStatus(id: string, patch: RunPatch): Promise<void> {
    const parsed = stripUndefinedKeys(RunPatchSchema.parse(patch));
    const filter = parsed.status ? { _id: id, status: { $in: ACTIVE_STATUSES } } : { _id: id };
    await this.collection.updateOne(filter, { $set: parsed });
  }
}
