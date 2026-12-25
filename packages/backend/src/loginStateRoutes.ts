import {
  AuthenticationFailedError,
  AuthProfileTooLargeError,
  buildNotConfiguredOutcome,
  establishAuthenticatedSession,
  installNavigationGuard,
  launchChromium,
  LoginCaptureLaunchError,
  readProfileLoginMetadata,
  resolveProfileLoginName,
} from "@silly-rabbit/driver";
import { AuthProfileNameSchema, type AuthOutcome, type TargetProfile } from "@silly-rabbit/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppDeps } from "./app.js";
import {
  AuthProfileExistsError,
  cancelProfileLoginCapture,
  confirmProfileLoginCapture,
  getProfileLoginCapture,
  LoginCaptureConflictError,
  LoginCaptureNotFoundError,
  startProfileLoginCapture,
} from "./loginCaptureRegistry.js";
import { resolveLoginState } from "./profileAuthentication.js";
import { linkProfileLogin, removeProfileLogin, savedLoginExists } from "./profileLoginRemoval.js";
import { RunCapacityError, reserveRunSlot } from "./orchestrator.js";
import type { TargetProfileRepo } from "./repos/targetProfileRepo.js";
import { assertAllowedUrl, assertNotProductionUrl, buildNavigationAllowedCheck, SafetyViolation } from "./safety.js";

interface LoginStateRouteDeps extends AppDeps {
  targetProfileRepo: TargetProfileRepo;
  storageStateDirectory: string;
}

const ProfileCaptureBodySchema = z.object({ authProfileName: AuthProfileNameSchema.optional(), overwrite: z.boolean().optional() }).default({});

interface ProfileParameters {
  id: string;
}

interface CaptureParameters extends ProfileParameters {
  captureId: string;
}

async function verifyStoredLogin(profile: TargetProfile, deps: LoginStateRouteDeps): Promise<AuthOutcome> {
  const { id: profileId, authProfile, allowedDomains } = profile;
  const loginState = await resolveLoginState({ profileId, authProfile, allowedDomains, storageStateDirectory: deps.storageStateDirectory });
  if (!loginState) {
    return buildNotConfiguredOutcome();
  }

  assertAllowedUrl(profile.baseUrl, profile.allowedDomains);
  assertNotProductionUrl(profile.baseUrl, deps.productionUrlPatterns);

  const releaseSlot = reserveRunSlot(deps.maxConcurrentRuns);
  try {
    const browser = await launchChromium();
    try {
      const context = await browser.newContext({ storageState: loginState.storageState });
      const page = await context.newPage();
      await installNavigationGuard(page, { isNavigationAllowed: buildNavigationAllowedCheck(profile.allowedDomains, deps.productionUrlPatterns) });
      return await establishAuthenticatedSession({ page, targetUrl: profile.baseUrl, loginUrl: profile.loginUrl, storedLogin: loginState });
    } finally {
      await browser.close();
    }
  } catch (error) {
    if (error instanceof AuthenticationFailedError) {
      return error.authOutcome;
    }
    throw error;
  } finally {
    releaseSlot();
  }
}

function sendKnownError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof LoginCaptureNotFoundError) {
    return reply.status(404).send({ error: error.message });
  }
  if (error instanceof AuthProfileExistsError) {
    return reply.status(409).send({ error: error.message, code: error.code });
  }
  if (error instanceof AuthProfileTooLargeError) {
    return reply.status(413).send({ error: error.message });
  }
  if (error instanceof LoginCaptureConflictError) {
    return reply.status(409).send({ error: error.message });
  }
  if (error instanceof LoginCaptureLaunchError) {
    return reply.status(503).send({ error: error.message });
  }
  if (error instanceof RunCapacityError) {
    return reply.status(429).send({ error: error.message });
  }
  if (error instanceof SafetyViolation) {
    return reply.status(403).send({ error: error.message });
  }
  throw error;
}

export function registerLoginStateRoutes(app: FastifyInstance, deps: LoginStateRouteDeps): void {
  const { targetProfileRepo, storageStateDirectory } = deps;

  app.get<{ Params: ProfileParameters }>("/target-profiles/:id/login-state", async (request, reply) => {
    const profile = await targetProfileRepo.get(request.params.id);
    if (!profile) {
      return reply.status(404).send({ error: "target profile not found" });
    }
    const { id: profileId, authProfile, allowedDomains } = profile;
    const metadata = await readProfileLoginMetadata(storageStateDirectory, { profileId, authProfile, allowedDomains });
    return { configured: metadata !== undefined, metadata: metadata ?? null };
  });

  app.delete<{ Params: ProfileParameters }>("/target-profiles/:id/login-state", async (request, reply) => {
    const profile = await targetProfileRepo.get(request.params.id);
    if (!profile) {
      return reply.status(404).send({ error: "target profile not found" });
    }
    await removeProfileLogin(profile, { targetProfileRepo, storageStateDirectory });
    await targetProfileRepo.update(profile.id, { authProfile: null });
    return reply.status(204).send();
  });

  app.post<{ Params: ProfileParameters }>("/target-profiles/:id/login-state/verify", async (request, reply) => {
    const profile = await targetProfileRepo.get(request.params.id);
    if (!profile) {
      return reply.status(404).send({ error: "target profile not found" });
    }
    try {
      return await verifyStoredLogin(profile, deps);
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });

  app.post<{ Params: ProfileParameters }>("/target-profiles/:id/login-state/capture", async (request, reply) => {
    const profile = await targetProfileRepo.get(request.params.id);
    if (!profile) {
      return reply.status(404).send({ error: "target profile not found" });
    }

    const body = ProfileCaptureBodySchema.safeParse(request.body ?? undefined);
    if (!body.success) {
      return reply.status(400).send({ error: body.error.issues[0]?.message ?? "Invalid capture request." });
    }

    const loginUrl = profile.loginUrl ?? profile.baseUrl;
    try {
      assertAllowedUrl(loginUrl, profile.allowedDomains);
      assertNotProductionUrl(loginUrl, deps.productionUrlPatterns);
      const requestedName = body.data.authProfileName;
      const authProfileName = requestedName ?? (await resolveProfileLoginName(storageStateDirectory, profile));
      const recapturesLinkedLogin =
        !requestedName && profile.authProfile !== undefined && (await savedLoginExists(storageStateDirectory, profile.authProfile));
      const capture = await startProfileLoginCapture({
        profileId: profile.id,
        authProfileName,
        overwrite: body.data.overwrite ?? recapturesLinkedLogin,
        onSaved: () => linkProfileLogin(profile.id, authProfileName, { targetProfileRepo, storageStateDirectory }),
        loginUrl,
        allowedDomains: profile.allowedDomains,
        targetOrigin: new URL(profile.baseUrl).origin,
        productionUrlPatterns: deps.productionUrlPatterns,
        storageStateDirectory,
        headless: deps.loginCaptureHeadless,
      });
      return reply.status(202).send(capture);
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });

  app.get<{ Params: CaptureParameters }>("/target-profiles/:id/login-state/capture/:captureId", async (request, reply) => {
    try {
      return getProfileLoginCapture(request.params.id, request.params.captureId);
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });

  app.post<{ Params: CaptureParameters }>("/target-profiles/:id/login-state/capture/:captureId/confirm", async (request, reply) => {
    try {
      return await confirmProfileLoginCapture(request.params.id, request.params.captureId);
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });

  app.delete<{ Params: CaptureParameters }>("/target-profiles/:id/login-state/capture/:captureId", async (request, reply) => {
    try {
      await cancelProfileLoginCapture(request.params.id, request.params.captureId);
      return reply.status(204).send();
    } catch (error) {
      return sendKnownError(reply, error);
    }
  });
}
