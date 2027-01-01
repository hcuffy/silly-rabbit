import { credentialFreeCollection, TargetProfileSchema, type TargetProfile } from "@silly-rabbit/shared";
import { decryptCredential, encryptCredential } from "@silly-rabbit/shared/node";
import type { Collection, Db } from "mongodb";
import { z } from "zod";
import { stripUndefinedKeys } from "./mongoDocument.js";

type TargetProfileDocument = Omit<TargetProfile, "id"> & { _id: string };

const TargetProfilePatchSchema = z.object({
  ...TargetProfileSchema.omit({ id: true, createdAt: true }).partial().shape,
  loginUrl: TargetProfileSchema.shape.loginUrl.nullable(),
  email: TargetProfileSchema.shape.email.nullable(),
  password: TargetProfileSchema.shape.password.nullable(),
  emailSelector: TargetProfileSchema.shape.emailSelector.nullable(),
  passwordSelector: TargetProfileSchema.shape.passwordSelector.nullable(),
  submitSelector: TargetProfileSchema.shape.submitSelector.nullable(),
  nextSelector: TargetProfileSchema.shape.nextSelector.nullable(),
  timeoutMs: TargetProfileSchema.shape.timeoutMs.nullable(),
  loginReadyTimeoutMs: TargetProfileSchema.shape.loginReadyTimeoutMs.nullable(),
  locationsPath: TargetProfileSchema.shape.locationsPath.nullable(),
  authProfile: TargetProfileSchema.shape.authProfile.nullable(),
});
export type TargetProfilePatch = z.infer<typeof TargetProfilePatchSchema>;

/**
 * Encryption/decryption happens ONLY here — every caller above this repo (routes,
 * profile-resolution, any future settings UI) sees and sends plain strings, same as any
 * other field. See @silly-rabbit/shared's credentialCrypto.ts for the algorithm and the
 * key's non-recoverable-loss caveat.
 */
export class TargetProfileRepo {
  private readonly collection: Collection<TargetProfileDocument>;
  private readonly credentialEncryptionKey: string;

  constructor(db: Db, credentialEncryptionKey: string) {
    this.collection = credentialFreeCollection(db.collection<TargetProfileDocument>("targetProfiles"), ["baseUrl", "loginUrl"]);
    this.credentialEncryptionKey = credentialEncryptionKey;
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ name: 1 });
  }

  async create(profile: TargetProfile): Promise<void> {
    await this.collection.insertOne(this.toDocument(TargetProfileSchema.parse(profile)));
  }

  async get(id: string): Promise<TargetProfile | null> {
    const document = await this.collection.findOne({ _id: id });
    return document ? this.fromDocument(document) : null;
  }

  async list(): Promise<TargetProfile[]> {
    const documents = await this.collection.find().sort({ name: 1 }).toArray();
    return documents.map((document) => this.fromDocument(document));
  }

  async update(id: string, patch: TargetProfilePatch): Promise<void> {
    const parsed = TargetProfilePatchSchema.parse(patch);
    const { email, password, ...rest } = parsed;
    const changes = Object.entries({
      ...rest,
      email: typeof email === "string" ? encryptCredential(email, this.credentialEncryptionKey) : email,
      password: typeof password === "string" ? encryptCredential(password, this.credentialEncryptionKey) : password,
      updatedAt: new Date(),
    }).filter(([, value]) => value !== undefined);
    const set = Object.fromEntries(changes.filter(([, value]) => value !== null));
    const unset = Object.fromEntries(changes.filter(([, value]) => value === null).map(([field]) => [field, "" as const]));
    await this.collection.updateOne({ _id: id }, { $set: set, ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}) });
  }

  async delete(id: string): Promise<void> {
    await this.collection.deleteOne({ _id: id });
  }

  private toDocument(profile: TargetProfile): TargetProfileDocument {
    const { id, email, password, ...rest } = profile;
    return stripUndefinedKeys({
      _id: id,
      ...rest,
      email: email !== undefined ? encryptCredential(email, this.credentialEncryptionKey) : undefined,
      password: password !== undefined ? encryptCredential(password, this.credentialEncryptionKey) : undefined,
    });
  }

  private fromDocument(document: TargetProfileDocument): TargetProfile {
    const { _id, email, password, ...rest } = document;
    return TargetProfileSchema.parse({
      id: _id,
      ...rest,
      email: email !== undefined ? decryptCredential(email, this.credentialEncryptionKey) : undefined,
      password: password !== undefined ? decryptCredential(password, this.credentialEncryptionKey) : undefined,
    });
  }
}
