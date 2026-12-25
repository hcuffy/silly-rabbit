import { AuthProfileCaptureRequestSchema, AuthProfileNameSchema, type AuthProfileCaptureView, type AuthProfileList } from "@silly-rabbit/shared";
import { AuthProfileTooLargeError, LoginCaptureLaunchError } from "@silly-rabbit/driver";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AppDeps } from "./app.js";
import { AuthProfileError, deleteAuthProfile, listAuthProfileNames } from "./authProfileStore.js";
import {
  AuthProfileExistsError,
  authProfileCaptureKey,
  cancelProfileLoginCapture,
  confirmProfileLoginCapture,
  getProfileLoginCapture,
  isAuthProfileCaptureActive,
  LoginCaptureConflictError,
  LoginCaptureNotFoundError,
  startProfileLoginCapture,
  type LoginCaptureView,
} from "./loginCaptureRegistry.js";
import { savedLoginExists, unlinkSavedLogin } from "./profileLoginRemoval.js";
import { assertAllowedUrl, assertNotProductionUrl, SafetyViolation } from "./safety.js";
import { withActiveProfileOverrides } from "./targetProfileResolution.js";

type AuthProfileRouteDeps = Pick<
  AppDeps,
  "storageStateDirectory" | "allowedDomains" | "productionUrlPatterns" | "loginCaptureHeadless" | "targetProfileRepo" | "activeTargetProfileRepo"
>;

interface CaptureParameters {
  name: string;
  captureId: string;
}

function toCaptureView(view: LoginCaptureView, name: string): AuthProfileCaptureView {
  return {
    captureId: view.captureId,
    name,
    status: view.status,
    loginUrl: view.loginUrl,
    ...(view.warning ? { warning: view.warning } : {}),
  };
}

function sendKnownError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof LoginCaptureNotFoundError) {
    return reply.status(404).send({ error: error.message });
  }
  if (error instanceof AuthProfileExistsError) {
    return reply.status(409).send({ error: error.message, code: error.code });
  }
  if (error instanceof LoginCaptureConflictError) {
    return reply.status(409).send({ error: error.message });
  }
  if (error instanceof AuthProfileTooLargeError) {
    return reply.status(413).send({ error: error.message });
  }
  if (error instanceof LoginCaptureLaunchError) {
    return reply.status(503).send({ error: error.message });
  }
  if (error instanceof SafetyViolation) {
    return reply.status(403).send({ error: error.message });
  }
  throw error;
}

async function runCaptureAction(
  reply: FastifyReply,
  parameters: CaptureParameters,
  action: (name: string, captureId: string) => Promise<unknown>,
): Promise<unknown> {
  const name = AuthProfileNameSchema.safeParse(parameters.name);
  if (!name.success) {
    return reply.status(400).send({ error: "auth profile name is not valid" });
  }
  try {
    return await action(name.data, parameters.captureId);
  } catch (error) {
    return sendKnownError(reply, error);
  }
}

export function registerAuthProfileRoutes(app: FastifyInstance, deps: AuthProfileRouteDeps): void {
  const { storageStateDirectory } = deps;

  app.get("/auth-profiles", async (): Promise<AuthProfileList> => {
    return { names: storageStateDirectory ? await listAuthProfileNames(storageStateDirectory) : [] };
  });

  if (!storageStateDirectory) {
    return;
  }

  app.post("/auth-profiles/capture", async (request, reply) => {
    const parsed = AuthProfileCaptureRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid capture request." });
    }
    const { name, targetUrl, overwrite } = parsed.data;
    try {
      const { allowedDomains } = await withActiveProfileOverrides(deps);
      assertAllowedUrl(targetUrl, allowedDomains);
      assertNotProductionUrl(targetUrl, deps.productionUrlPatterns);
      const replacesExistingLogin = await savedLoginExists(storageStateDirectory, name);
      const capture = await startProfileLoginCapture({
        authProfileName: name,
        loginUrl: targetUrl,
        allowedDomains,
        overwrite,
        targetOrigin: new URL(targetUrl).origin,
        productionUrlPatterns: deps.productionUrlPatterns,
        storageStateDirectory,
        headless: deps.loginCaptureHeadless,
      });
      if (!replacesExistingLogin && deps.targetProfileRepo) {
        await unlinkSavedLogin(name, deps.targetProfileRepo);
      }
      return reply.status(202).send(toCaptureView(capture, name));
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });

  app.delete<{ Params: { name: string } }>("/auth-profiles/:name", async (request, reply) => {
    const name = AuthProfileNameSchema.safeParse(request.params.name);
    if (!name.success) {
      return reply.status(400).send({ error: "auth profile name is not valid" });
    }
    if (isAuthProfileCaptureActive(name.data)) {
      return reply.status(409).send({ error: `a login capture is in progress for ${name.data}` });
    }
    if (deps.targetProfileRepo) {
      await unlinkSavedLogin(name.data, deps.targetProfileRepo);
    }
    try {
      await deleteAuthProfile(storageStateDirectory, name.data);
    } catch (error) {
      if (error instanceof AuthProfileError) {
        return reply.status(404).send({ error: error.message });
      }
      throw error;
    }
    return reply.status(204).send();
  });

  app.get<{ Params: CaptureParameters }>("/auth-profiles/:name/capture/:captureId", (request, reply) =>
    runCaptureAction(reply, request.params, (name, captureId) =>
      Promise.resolve(toCaptureView(getProfileLoginCapture(authProfileCaptureKey(name), captureId), name)),
    ),
  );

  app.post<{ Params: CaptureParameters }>("/auth-profiles/:name/capture/:captureId/confirm", (request, reply) =>
    runCaptureAction(reply, request.params, async (name, captureId) =>
      toCaptureView(await confirmProfileLoginCapture(authProfileCaptureKey(name), captureId), name),
    ),
  );

  app.delete<{ Params: CaptureParameters }>("/auth-profiles/:name/capture/:captureId", (request, reply) =>
    runCaptureAction(reply, request.params, async (name, captureId) => {
      await cancelProfileLoginCapture(authProfileCaptureKey(name), captureId);
      return reply.status(204).send();
    }),
  );
}
