import type { AuthOutcome } from "@silly-rabbit/shared";
import { access, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { type InjectOptions, type LightMyRequestResponse } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeAllLoginCaptures } from "../loginCaptureRegistry.js";
import { startLoginStateHarness, type LoginStateHarness, type CaptureResponseBody } from "./loginStateHarness.js";

describe("login-state routes — interactive capture and verify", () => {
  let harness: LoginStateHarness;
  let app: LoginStateHarness["app"];
  let target: LoginStateHarness["target"];
  let storageStateDirectory: string;
  let injectAuthed: LoginStateHarness["injectAuthed"];
  let createProfile: LoginStateHarness["createProfile"];
  let captureAndConfirm: LoginStateHarness["captureAndConfirm"];

  async function linkedLoginPath(profileId: string): Promise<string> {
    const profile = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}` });
    return join(storageStateDirectory, `${profile.json<{ authProfile: string }>().authProfile}.json`);
  }

  beforeAll(async () => {
    harness = await startLoginStateHarness();
    ({ app, target, storageStateDirectory, injectAuthed, createProfile, captureAndConfirm } = harness);
  }, 30_000);

  afterEach(async () => {
    await closeAllLoginCaptures();
  });

  afterAll(async () => {
    await harness.close();
  });

  it("requires the dashboard session like every other route", async () => {
    const response = await app.inject({ method: "GET", url: `/target-profiles/${crypto.randomUUID()}/login-state` });
    expect(response.statusCode).toBe(401);
  });

  it("404s for a profile that does not exist, on every route", async () => {
    const missing = crypto.randomUUID();
    const calls: InjectOptions[] = [
      { method: "GET", url: `/target-profiles/${missing}/login-state` },
      { method: "DELETE", url: `/target-profiles/${missing}/login-state` },
      { method: "POST", url: `/target-profiles/${missing}/login-state/verify` },
      { method: "POST", url: `/target-profiles/${missing}/login-state/capture` },
    ];
    for (const call of calls) {
      expect((await injectAuthed(call)).statusCode).toBe(404);
    }
  });

  it("reports not configured when no login has been captured", async () => {
    const profileId = await createProfile();

    const response = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ configured: false, metadata: null });
  });

  it("capture → confirm persists the login with 0600 permissions, records origin metadata, and never returns a cookie value", async () => {
    const profileId = await createProfile();

    const started = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(started.statusCode).toBe(202);
    const { captureId, status } = started.json<CaptureResponseBody>();
    expect(status).toBe("AWAITING_LOGIN");

    const polled = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state/capture/${captureId}` });
    expect(polled.json<CaptureResponseBody>().status).toBe("AWAITING_LOGIN");

    const confirmed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
    expect(confirmed.statusCode).toBe(200);
    const body = confirmed.json<CaptureResponseBody>();
    expect(body.status).toBe("SAVED");
    expect(body.metadata).toMatchObject({
      profileId,
      targetOrigin: target.baseUrl,
      capturedFromOrigin: target.baseUrl,
      cookieCount: 1,
      localStorageOrigins: [target.baseUrl],
    });

    const filePath = await linkedLoginPath(profileId);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    const file = JSON.parse(await readFile(filePath, "utf8")) as { cookies: { value: string }[] };
    const cookieValue = file.cookies[0]?.value ?? "";
    expect(cookieValue.length).toBeGreaterThan(8);

    const state = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(state.json()).toMatchObject({ configured: true });
    for (const response of [started, polled, confirmed, state]) {
      expect(response.body).not.toContain(cookieValue);
      expect(response.body).not.toContain("local-storage-token");
    }
  }, 30_000);

  it("a second capture while one is open is a 409; cancelling frees it and a cancelled capture cannot be confirmed", async () => {
    const profileId = await createProfile();
    const first = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    const { captureId } = first.json<CaptureResponseBody>();

    const second = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(second.statusCode).toBe(409);

    const cancelled = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}/login-state/capture/${captureId}` });
    expect(cancelled.statusCode).toBe(204);
    const confirmAfterCancel = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
    expect(confirmAfterCancel.statusCode).toBe(409);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).rejects.toThrow();

    const retry = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(retry.statusCode).toBe(202);
  }, 30_000);

  it("two simultaneous capture requests for one profile open exactly one browser: one 202, one 409", async () => {
    const profileId = await createProfile();
    const start = (): Promise<LightMyRequestResponse> => injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    const responses = await Promise.all([start(), start()]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([202, 409]);
  }, 30_000);

  it("a capture that fails to launch frees the profile for a retry", async () => {
    const profileId = await createProfile({ loginUrl: "http://127.0.0.1:1/unreachable", allowedDomains: ["127.0.0.1:1"] });
    const failed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(failed.statusCode).toBe(500);

    await injectAuthed({
      method: "PUT",
      url: `/target-profiles/${profileId}`,
      payload: { loginUrl: `${target.baseUrl}/sso`, allowedDomains: [target.host] },
    });
    const retry = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    expect(retry.statusCode).toBe(202);
  }, 30_000);

  it("confirming an unknown capture id is a 404", async () => {
    const profileId = await createProfile();

    const response = await injectAuthed({
      method: "POST",
      url: `/target-profiles/${profileId}/login-state/capture/${crypto.randomUUID()}/confirm`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("refuses to open a capture window on a login URL outside the profile's allowed domains", async () => {
    const profileId = await createProfile({ loginUrl: "https://idp.example.com/login" });

    const response = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    expect(response.statusCode).toBe(403);
  });

  it("verify: no stored login → not_configured; stored login → authenticated; after the session dies → expired", async () => {
    const profileId = await createProfile();

    const none = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(none.json<AuthOutcome>()).toMatchObject({ loginStatus: "not_configured", method: "none" });

    await captureAndConfirm(profileId);
    const valid = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(valid.statusCode).toBe(200);
    expect(valid.json<AuthOutcome>()).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });

    target.revokeSessions();
    const expired = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(expired.statusCode).toBe(200);
    expect(expired.json<AuthOutcome>()).toMatchObject({ loginStatus: "expired", method: "storage_state" });
  }, 60_000);
});
