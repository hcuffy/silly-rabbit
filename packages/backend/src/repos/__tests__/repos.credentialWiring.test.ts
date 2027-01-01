import type { Db } from "mongodb";
import { describe, expect, it } from "vitest";
import { ActiveCycleRepo } from "../activeCycleRepo.js";
import { ActiveTargetProfileRepo } from "../activeTargetProfileRepo.js";
import { AppMapRepo } from "../appMapRepo.js";
import { BaselineRepo } from "../baselineRepo.js";
import { CycleRepo } from "../cycleRepo.js";
import { FeatureDocumentRepo } from "../featureDocumentRepo.js";
import { FindingRepo } from "../findingRepo.js";
import { LearningRepo } from "../learningRepo.js";
import { NavMapRepo } from "../navMapRepo.js";
import { RunRepo } from "../runRepo.js";
import { SessionRecordingRepo } from "../sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../sessionReplayRunRepo.js";
import { TargetProfileRepo } from "../targetProfileRepo.js";
import { TestRunRepo } from "../testRunRepo.js";

interface RecordingCollection {
  insertOne(document: unknown): void;
}

const credentialUrl = "https://fake-user:fake-pass@host.example.com/";

const repositories: [string, (db: Db) => object][] = [
  ["activeCycle", (db) => new ActiveCycleRepo(db)],
  ["activeTargetProfile", (db) => new ActiveTargetProfileRepo(db)],
  ["appMap", (db) => new AppMapRepo(db)],
  ["baseline", (db) => new BaselineRepo(db)],
  ["cycle", (db) => new CycleRepo(db)],
  ["featureDocument", (db) => new FeatureDocumentRepo(db)],
  ["finding", (db) => new FindingRepo(db)],
  ["learning", (db) => new LearningRepo(db)],
  ["navMap", (db) => new NavMapRepo(db)],
  ["run", (db) => new RunRepo(db)],
  ["sessionRecording", (db) => new SessionRecordingRepo(db)],
  ["sessionReplayRun", (db) => new SessionReplayRunRepo(db)],
  ["targetProfile", (db) => new TargetProfileRepo(db, "unused")],
  ["testRun", (db) => new TestRunRepo(db)],
];

describe("every repo writes through the credential-free collection", () => {
  it.each(repositories)("%s", (_, build) => {
    const written: unknown[] = [];
    const raw: RecordingCollection = { insertOne: (document) => void written.push(document) };
    const repo = build({ collection: () => raw } as unknown as Db);

    (Reflect.get(repo, "collection") as RecordingCollection).insertOne({ note: credentialUrl });

    expect(written).toEqual([{ note: "https://host.example.com/" }]);
  });
});
