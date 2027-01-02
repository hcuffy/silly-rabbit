import type { FastifyInstance } from "fastify";

export const DEFAULT_BIND_HOST = "127.0.0.1";

export function resolveBindHost(environment: NodeJS.ProcessEnv): string {
  return environment.HOST?.trim() || DEFAULT_BIND_HOST;
}

export async function listenOnConfiguredHost(app: FastifyInstance, port: number): Promise<string> {
  return app.listen({ port, host: resolveBindHost(process.env) });
}
