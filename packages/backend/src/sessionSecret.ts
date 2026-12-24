import { resolvePersistedSecret } from "@silly-rabbit/shared/node";

const SESSION_SECRET_BYTES = 32;

export async function resolveSessionSecret(environment: NodeJS.ProcessEnv, path: string): Promise<string> {
  return environment.SESSION_SECRET || resolvePersistedSecret(path, SESSION_SECRET_BYTES);
}
