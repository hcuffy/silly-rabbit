import type { AuthProfileList } from "@silly-rabbit/shared";
import type { FastifyInstance } from "fastify";
import { listAuthProfileNames } from "./authProfileStore.js";

interface AuthProfileRouteDeps {
  storageStateDirectory?: string;
}

export function registerAuthProfileRoutes(app: FastifyInstance, deps: AuthProfileRouteDeps): void {
  app.get("/auth-profiles", async (): Promise<AuthProfileList> => {
    const { storageStateDirectory } = deps;
    return { names: storageStateDirectory ? await listAuthProfileNames(storageStateDirectory) : [] };
  });
}
