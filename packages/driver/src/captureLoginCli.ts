import { parseProductionUrlPatterns } from "@silly-rabbit/shared";
import { resolveCredentialEncryptionKey } from "@silly-rabbit/shared/node";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { captureLoginForProfile, type CaptureConfirmation } from "./captureLogin.js";
import type { LoginCaptureSession } from "./loginCapture.js";
import { closeMongo, connectMongo } from "./runStore.js";
import { resolveStorageStateDirectory } from "./storageStateStore.js";
import { linkTargetProfileLogin, resolveTargetProfileByNameOrId } from "./targetProfileStore.js";

const DEFAULT_MONGO_URI = "mongodb://localhost:27017/silly-rabbit";
const DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH = "../../.silly-rabbit/credential-encryption-key";

const USAGE = 'usage: capture-login --profile "<name-or-id>"';

async function waitForEnterOrClose(session: LoginCaptureSession): Promise<CaptureConfirmation> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("[capture-login] sign in in the browser window (SSO / MFA included), then press Enter here to save the login.");
    const confirmed = readline.question("").then((): CaptureConfirmation => "confirmed");
    const closed = session.closed.then((): CaptureConfirmation => "closed");
    return await Promise.race([confirmed, closed]);
  } finally {
    readline.close();
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { profile: { type: "string" } } });
  if (!values.profile) {
    throw new Error(USAGE);
  }

  const mongoConnection = await connectMongo(process.env.MONGO_URI ?? DEFAULT_MONGO_URI);
  try {
    const credentialEncryptionKey = await resolveCredentialEncryptionKey(
      process.env,
      process.env.CREDENTIAL_ENCRYPTION_KEY_PATH || DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH,
    );
    const profile = await resolveTargetProfileByNameOrId(mongoConnection.db, values.profile, credentialEncryptionKey);
    if (!profile) {
      throw new Error(`target profile not found: "${values.profile}"`);
    }

    const metadata = await captureLoginForProfile({
      profile,
      storageStateDirectory: resolveStorageStateDirectory(process.env),
      productionUrlPatterns: parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS),
      waitForConfirmation: waitForEnterOrClose,
      linkProfile: (authProfile) => linkTargetProfileLogin(mongoConnection.db, profile.id, authProfile),
    });
    const { authProfile, cookieCount, capturedAt } = metadata;
    console.log(`[capture-login] saved login "${authProfile}" for profile ${profile.id}: ${cookieCount} cookie(s), captured ${capturedAt}.`);
  } finally {
    await closeMongo(mongoConnection);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
