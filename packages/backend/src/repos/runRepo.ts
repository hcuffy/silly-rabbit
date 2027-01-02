import { credentialFreeCollection, RunSchema, type Run, type RunStep, type SafetyPause, type SafetyPauseResolution } from "@silly-rabbit/shared";
import type { Collection, Db } from "mongodb";
import { z } from "zod";
import { stripUndefinedKeys } from "./mongoDocument.js";
import { isOwnerGone } from "./staleOwner.js";
import { currentProcess, type OwnerProcess } from "@silly-rabbit/driver";

type RunDocument = Omit<Run, "id"> & { _id: string; ownerProcess?: OwnerProcess };

const CANCELLABLE_STATUSES: Run["status"][] = ["PENDING", "RUNNING", "AWAITING_SAFETY_CONFIRMATION"];

const RunPatchSchema = RunSchema.omit({ id: true, charter: true, mode: true, targetBaseUrl: true, startedAt: true, steps: true }).partial();
export type RunPatch = z.infer<typeof RunPatchSchema>;

function toDocument(run: Run): RunDocument {
  const { id, ...rest } = run;
  return stripUndefinedKeys({ _id: id, ...rest });
}

function fromDocument(document: RunDocument): Run {
  const { _id, ...rest } = document;
  return RunSchema.parse({ id: _id, ...rest });
}

export class RunRepo {
  private readonly collection: Collection<RunDocument>;

  constructor(db: Db) {
    this.collection = credentialFreeCollection(db.collection<RunDocument>("runs"));
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ startedAt: -1 });
    await this.collection.createIndex({ targetBaseUrl: 1, startedAt: -1 });
  }

  async create(run: Run): Promise<void> {
    await this.collection.insertOne({ ...toDocument(RunSchema.parse(run)), ownerProcess: currentProcess() });
  }

  async get(id: string): Promise<Run | null> {
    const document = await this.collection.findOne({ _id: id });
    return document ? fromDocument(document) : null;
  }

  async list(pagination: { limit: number; offset: number; cycleId?: string }): Promise<{ runs: Run[]; total: number }> {
    const filter = pagination.cycleId ? { cycleId: pagination.cycleId } : {};
    const [documents, total] = await Promise.all([
      this.collection
        .find(filter, { projection: { steps: 0, recordedSteps: 0 } })
        .sort({ startedAt: -1 })
        .skip(pagination.offset)
        .limit(pagination.limit)
        .toArray(),
      this.collection.countDocuments(filter),
    ]);
    return { runs: documents.map(fromDocument), total };
  }

  async findIdsByCycleId(cycleId: string): Promise<string[]> {
    const documents = await this.collection.find({ cycleId }, { projection: { _id: 1 } }).toArray();
    return documents.map((document) => document._id);
  }

  async updateStatus(id: string, patch: RunPatch): Promise<void> {
    const parsed = RunPatchSchema.parse(patch);
    const filter = parsed.status ? { _id: id, status: { $in: CANCELLABLE_STATUSES } } : { _id: id };
    await this.collection.updateOne(filter, { $set: stripUndefinedKeys(parsed) });
  }

  async markRunning(id: string): Promise<void> {
    await this.collection.updateOne({ _id: id, status: "PENDING" }, { $set: { status: "RUNNING" } });
  }

  async appendStep(id: string, step: RunStep): Promise<void> {
    await this.collection.updateOne({ _id: id, status: "RUNNING" }, { $push: { steps: step }, $set: { stepsUsed: step.index + 1 } });
  }

  async markAwaitingSafetyConfirmation(id: string, pause: SafetyPause): Promise<boolean> {
    const result = await this.collection.updateOne(
      { _id: id, status: "RUNNING" },
      { $set: { status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: stripUndefinedKeys({ ...pause }) } },
    );
    return result.modifiedCount > 0;
  }

  async resolveSafetyPause(id: string, resolution: SafetyPauseResolution): Promise<boolean> {
    const result = await this.collection.updateOne(
      { _id: id, status: "AWAITING_SAFETY_CONFIRMATION" },
      { $set: { status: "RUNNING", "safetyPause.resolution": resolution, "safetyPause.resolvedAt": new Date() } },
    );
    return result.modifiedCount > 0;
  }

  async cancel(id: string): Promise<boolean> {
    const result = await this.collection.updateOne(
      { _id: id, status: { $in: CANCELLABLE_STATUSES } },
      { $set: { status: "CANCELLED", finishedAt: new Date() } },
    );
    if (result.modifiedCount === 0) {
      return false;
    }
    await this.collection.updateOne(
      { _id: id, safetyPause: { $exists: true }, "safetyPause.resolution": { $exists: false } },
      { $set: { "safetyPause.resolution": "cancelled", "safetyPause.resolvedAt": new Date() } },
    );
    return true;
  }

  async failStale(error: string): Promise<number> {
    const active = await this.collection.find({ status: { $in: CANCELLABLE_STATUSES } }, { projection: { steps: 0 } }).toArray();
    const stale = active.filter((document) => isOwnerGone(document.ownerProcess)).map((document) => document._id);
    const result = await this.collection.updateMany(
      { _id: { $in: stale }, status: { $in: CANCELLABLE_STATUSES } },
      { $set: { status: "FAILED", finishedAt: new Date(), error } },
    );
    return result.modifiedCount;
  }

  async delete(id: string): Promise<void> {
    await this.collection.deleteOne({ _id: id });
  }

  async findIdsByTargetBaseUrl(targetBaseUrl: string): Promise<string[]> {
    const documents = await this.collection.find({ targetBaseUrl }, { projection: { _id: 1 } }).toArray();
    return documents.map((document) => document._id);
  }
}
