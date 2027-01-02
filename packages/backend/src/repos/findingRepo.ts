import { credentialFreeCollection, FindingSchema, findingRunIds, type Finding } from "@silly-rabbit/shared";
import { MongoServerError, type Collection, type Db, type Filter } from "mongodb";
import { stripUndefinedKeys } from "./mongoDocument.js";

type FindingDocument = Omit<Finding, "id"> & { _id: string };

function toDocument(finding: Finding): FindingDocument {
  const { id, ...rest } = finding;
  return stripUndefinedKeys({ _id: id, ...rest });
}

function fromDocument(document: FindingDocument): Finding {
  const { _id, ...rest } = document;
  return FindingSchema.parse({ id: _id, ...rest });
}

const SEVERITY_ORDER: NonNullable<Finding["severity"]>[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "WARNING"];

function noveltyRank(finding: Finding): number {
  if (finding.status === "DISMISSED" || finding.status === "RESOLVED") {
    return 3;
  }
  if (finding.verdict === "KNOWN" || finding.humanVerdict === "intended_behavior") {
    return 2;
  }
  return finding.status === "NEW" ? 0 : 1;
}

function severityRank(finding: Finding): number {
  return finding.severity ? SEVERITY_ORDER.indexOf(finding.severity) : SEVERITY_ORDER.length;
}

function regressionRank(finding: Finding): number {
  return finding.verdict === "REGRESSION" ? 0 : 1;
}

function byTriagePriority(first: Finding, second: Finding): number {
  return noveltyRank(first) - noveltyRank(second) || severityRank(first) - severityRank(second) || regressionRank(first) - regressionRank(second);
}

const DUPLICATE_KEY_ERROR_CODE = 11_000;
const DEDUP_KEY_INDEX_NAME = "dedupKey_1";

function occurrenceFilter(runIds: string[]): Filter<FindingDocument> {
  return { $or: [{ runId: { $in: runIds } }, { runIds: { $in: runIds } }] };
}

export class FindingRepo {
  private readonly collection: Collection<FindingDocument>;

  constructor(db: Db) {
    this.collection = credentialFreeCollection(db.collection<FindingDocument>("findings"));
  }

  async ensureIndexes(): Promise<void> {
    await this.ensureUniqueDedupKeyIndex();
    await this.collection.createIndex({ runIds: 1 });
    await this.collection.createIndex({ runId: 1 });
    await this.collection.createIndex({ screenId: 1 });
    await this.collection.createIndex({ type: 1, "audit.origin": 1 });
  }

  private async ensureUniqueDedupKeyIndex(): Promise<void> {
    const indexes = await this.collection.indexes().catch(() => []);
    const existing = indexes.find((index) => index.name === DEDUP_KEY_INDEX_NAME);
    if (existing?.unique) {
      return;
    }
    if (existing) {
      await this.collection.dropIndex(DEDUP_KEY_INDEX_NAME);
    }
    try {
      await this.collection.createIndex({ dedupKey: 1 }, { unique: true });
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== DUPLICATE_KEY_ERROR_CODE) {
        throw error;
      }
      console.warn("findingRepo: duplicate dedupKey documents exist, keeping the dedupKey index non-unique");
      await this.collection.createIndex({ dedupKey: 1 });
    }
  }

  async findByDedupKeys(keys: string[]): Promise<Finding[]> {
    if (keys.length === 0) {
      return [];
    }
    const documents = await this.collection.find({ dedupKey: { $in: keys } }).toArray();
    return documents.map(fromDocument);
  }

  async findByScreenIds(screenIds: string[]): Promise<Finding[]> {
    if (screenIds.length === 0) {
      return [];
    }
    const documents = await this.collection.find({ screenId: { $in: screenIds } }).toArray();
    return documents.map(fromDocument);
  }

  async findForScreensAndAuditOrigins(screenIds: string[], origins: string[]): Promise<Finding[]> {
    const documents = await this.collection
      .find({
        $or: [{ screenId: { $in: screenIds } }, { type: { $in: ["SECURITY", "PERFORMANCE", "ACCESSIBILITY"] }, "audit.origin": { $in: origins } }],
      })
      .toArray();
    return documents.map(fromDocument);
  }

  async findByRunIds(runIds: string[]): Promise<Finding[]> {
    if (runIds.length === 0) {
      return [];
    }
    const documents = await this.collection.find(occurrenceFilter(runIds)).toArray();
    return documents.map(fromDocument).toSorted(byTriagePriority);
  }

  async upsert(finding: Finding): Promise<Finding> {
    const { _id, runId, runIds, createdAt, status, dedupKey, ...mutable } = toDocument(FindingSchema.parse(finding));
    const isReopening =
      mutable.type === "ACCESSIBILITY" && status === "NEW" && mutable.verdict === "REGRESSION" && mutable.humanVerdict === undefined;
    const supersedesTriage = { $and: [{ $literal: isReopening }, { $lt: ["$updatedAt", { $literal: mutable.updatedAt }] }] };
    const sightedRunId = { $literal: findingRunIds({ runId, runIds }).at(-1) };
    const storedRunIds = { $ifNull: ["$runIds", []] };
    const replacements = Object.fromEntries(Object.entries(mutable).map(([key, value]) => [key, { $literal: value }]));
    const document = await this.collection.findOneAndUpdate(
      { dedupKey },
      [
        {
          $set: {
            ...replacements,
            _id: { $ifNull: ["$_id", { $literal: _id }] },
            createdAt: { $ifNull: ["$createdAt", { $literal: createdAt }] },
            runId: { $ifNull: ["$runId", sightedRunId] },
            runIds: { $cond: [{ $in: [sightedRunId, storedRunIds] }, storedRunIds, { $concatArrays: [storedRunIds, [sightedRunId]] }] },
            status: {
              $cond: [{ $and: [{ $eq: ["$status", "DISMISSED"] }, { $not: [supersedesTriage] }] }, "DISMISSED", { $literal: status }],
            },
            ...(mutable.humanVerdict === undefined ? { humanVerdict: { $cond: [supersedesTriage, "$$REMOVE", "$humanVerdict"] } } : {}),
          },
        },
      ],
      { upsert: true, returnDocument: "after" },
    );
    if (!document) {
      throw new Error(`finding upsert returned no document for dedupKey ${dedupKey}`);
    }
    return fromDocument(document);
  }

  async listByRun(runId: string): Promise<Finding[]> {
    return this.findByRunIds([runId]);
  }

  async get(id: string): Promise<Finding | null> {
    const document = await this.collection.findOne({ _id: id });
    return document ? fromDocument(document) : null;
  }

  async restoreTriage(id: string, triage: Pick<Finding, "status" | "humanVerdict">): Promise<void> {
    const { status, humanVerdict } = triage;
    const update = humanVerdict
      ? { $set: { status, humanVerdict, updatedAt: new Date() } }
      : { $set: { status, updatedAt: new Date() }, $unset: { humanVerdict: "" as const } };
    await this.collection.updateOne({ _id: id }, update);
  }

  async hardDelete(id: string): Promise<void> {
    await this.collection.deleteOne({ _id: id });
  }

  async releaseRuns(runIds: string[]): Promise<Finding[]> {
    if (runIds.length === 0) {
      return [];
    }
    const affected = await this.collection.find(occurrenceFilter(runIds), { projection: { _id: 1 } }).toArray();
    const ids = affected.map((document) => document._id);
    const known = { $ifNull: ["$runIds", []] };
    const occurrences = { $cond: [{ $in: ["$runId", known] }, known, { $concatArrays: [["$runId"], known] }] };
    await this.collection.updateMany({ _id: { $in: ids } }, [
      { $set: { runIds: { $filter: { input: occurrences, cond: { $not: [{ $in: ["$$this", runIds] }] } } } } },
      { $set: { runId: { $cond: [{ $in: ["$runId", runIds] }, { $ifNull: [{ $first: "$runIds" }, "$runId"] }, "$runId"] } } },
    ]);
    const orphaned = await Promise.all(ids.map((id) => this.collection.findOneAndDelete({ _id: id, runIds: { $size: 0 } })));
    return orphaned.flatMap((document) => (document ? [fromDocument(document)] : []));
  }
}
