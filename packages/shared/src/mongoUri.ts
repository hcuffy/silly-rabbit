export const DEFAULT_MONGO_URI = "mongodb://localhost:27017/silly-rabbit";

export function readConfiguredMongoUri(environment: Record<string, string | undefined>): string | undefined {
  return environment.MONGO_URI || environment.MONGODB_URI || undefined;
}

export function resolveMongoUri(environment: Record<string, string | undefined>): string {
  return readConfiguredMongoUri(environment) ?? DEFAULT_MONGO_URI;
}
