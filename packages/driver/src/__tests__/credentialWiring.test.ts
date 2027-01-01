import type { Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { incrementAndGetRunNumber, resolveCycleByNameOrId } from "../cycleStore.js";
import { RunStore } from "../runStore.js";
import { SessionRecordingStore } from "../sessionRecordingStore.js";
import { linkTargetProfileLogin, resolveTargetProfileByNameOrId } from "../targetProfileStore.js";

const credentialUrl = "https://fake-user:fake-pass@host.example.com/";

interface FakeDatabase {
  db: Db;
  received: unknown[];
}

function fakeDatabase(): FakeDatabase {
  const received: unknown[] = [];
  const record = (...parameters: unknown[]): Promise<null> => {
    received.push(parameters);
    return Promise.resolve(null);
  };
  const collection = { insertOne: record, findOne: record, updateOne: record, findOneAndUpdate: record };
  return { db: { collection: () => collection } as unknown as Db, received };
}

async function insertThroughStore(store: object): Promise<void> {
  await (Reflect.get(store, "collection") as { insertOne(document: unknown): Promise<null> }).insertOne({ note: credentialUrl });
}

const writes: [string, (db: Db) => Promise<unknown>][] = [
  ["run store", (db) => insertThroughStore(new RunStore(db))],
  ["session recording store", (db) => insertThroughStore(new SessionRecordingStore(db))],
  ["cycle lookup", (db) => resolveCycleByNameOrId(db, credentialUrl)],
  ["cycle run number", (db) => incrementAndGetRunNumber(db, credentialUrl)],
  ["target profile lookup", (db) => resolveTargetProfileByNameOrId(db, credentialUrl, "unused")],
  ["target profile login link", (db) => linkTargetProfileLogin(db, credentialUrl, "profile")],
];

describe("every driver store goes through the credential-free collection", () => {
  it.each(writes)("%s", async (_, write) => {
    const { db, received } = fakeDatabase();

    await write(db);

    expect(received.length).toBeGreaterThan(0);
    expect(JSON.stringify(received)).not.toContain("fake-");
  });

  it("keeps the session recording target base URL", async () => {
    const { db, received } = fakeDatabase();

    await new SessionRecordingStore(db).create({
      sessionId: randomUUID(),
      targetBaseUrl: credentialUrl,
      recordedAt: new Date(),
      steps: [],
      networkCaptures: [],
    });

    expect(JSON.stringify(received)).toContain(credentialUrl);
  });
});
