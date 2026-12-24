import { describe, expect, it, vi } from "vitest";
import { createOpenAiCompatibleClient } from "../openAiCompatibleClient.js";
import { ProviderRequestError, ProviderSafetyCheckError } from "../providerErrors.js";

const KEY = "sk-test-redaction-fixture";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const OK_BODY = { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };

function clientFor(fetchImplementation: typeof fetch) {
  return createOpenAiCompatibleClient({ providerId: "openai", baseUrl: "https://api.example.test/v1", apiKey: KEY, fetchImplementation });
}

function sentBody(fetchImplementation: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const [, init] = fetchImplementation.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

describe("createOpenAiCompatibleClient — video input", () => {
  it("sends video blocks as video_url data URLs alongside text", async () => {
    const fetchImplementation = vi.fn(() => Promise.resolve(jsonResponse(OK_BODY)));
    await clientFor(fetchImplementation).messages.create({
      model: "gpt-6.3-astra",
      max_tokens: 10,
      messages: [
        {
          role: "user",
          content: [
            { type: "video", source: { type: "base64", media_type: "video/webm", data: "AAAA" } },
            { type: "text", text: "judge this" },
          ],
        },
      ],
    });

    const messages = sentBody(fetchImplementation).messages as Array<{ content: unknown }>;
    expect(messages[0]?.content).toEqual([
      { type: "video_url", video_url: { url: "data:video/webm;base64,AAAA" } },
      { type: "text", text: "judge this" },
    ]);
  });

  it("exposes the HTTP status on request errors so the judge can tell a rejected video from an outage", async () => {
    const fetchImplementation = vi.fn(() => Promise.resolve(jsonResponse({ error: { message: "payload too large" } }, 413)));
    const failure = await clientFor(fetchImplementation)
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderRequestError);
    expect((failure as ProviderRequestError).httpStatus).toBe(413);
  });

  it("leaves httpStatus undefined for network failures", async () => {
    const fetchImplementation = vi.fn(() => Promise.reject(new Error("socket hang up")));
    const failure = await clientFor(fetchImplementation as unknown as typeof fetch)
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect((failure as ProviderRequestError).httpStatus).toBeUndefined();
  });
});

describe("createOpenAiCompatibleClient — provider safety checks", () => {
  const CHECKS = [{ id: "sc_1", code: "malicious_instructions", message: "Page contains instructions aimed at the agent." }];

  it.each([
    ["root", { ...OK_BODY, pending_safety_checks: CHECKS }],
    ["choice", { ...OK_BODY, choices: [{ message: { content: "ok" }, pending_safety_checks: CHECKS }] }],
    ["message", { ...OK_BODY, choices: [{ message: { content: "ok", pending_safety_checks: CHECKS } }] }],
    ["output", { ...OK_BODY, output: [{ pending_safety_checks: CHECKS }] }],
  ])("raises ProviderSafetyCheckError with the details when checks arrive on the %s", async (_location, body) => {
    const failure = await clientFor(vi.fn(() => Promise.resolve(jsonResponse(body))))
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderSafetyCheckError);
    expect((failure as ProviderSafetyCheckError).checks).toEqual(CHECKS);
    expect((failure as ProviderSafetyCheckError).model).toBe("gpt-6.3-astra");
    expect((failure as ProviderSafetyCheckError).providerId).toBe("openai");
  });

  it("raises the safety check even when the rest of the body does not match the chat completion shape", async () => {
    const failure = await clientFor(vi.fn(() => Promise.resolve(jsonResponse({ pending_safety_checks: CHECKS }))))
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderSafetyCheckError);
  });

  it("sends acknowledged_safety_checks with ids only, and omits the field when none are acknowledged", async () => {
    const acknowledgedFetch = vi.fn(() => Promise.resolve(jsonResponse(OK_BODY)));
    await clientFor(acknowledgedFetch).messages.create({
      model: "gpt-6.3-astra",
      max_tokens: 10,
      messages: [{ role: "user", content: "x" }],
      acknowledgedSafetyChecks: [{ id: "sc_1" }, { id: "sc_2" }],
    });
    expect(sentBody(acknowledgedFetch).acknowledged_safety_checks).toEqual([{ id: "sc_1" }, { id: "sc_2" }]);

    const plainFetch = vi.fn(() => Promise.resolve(jsonResponse(OK_BODY)));
    await clientFor(plainFetch).messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(sentBody(plainFetch)).not.toHaveProperty("acknowledged_safety_checks");
  });
});

describe("createOpenAiCompatibleClient — billed usage on a safety-check turn", () => {
  const CHECKS = [{ id: "sc_1", message: "m" }];

  it("carries the billed token usage on the error so it can be accounted for", async () => {
    const body = { pending_safety_checks: CHECKS, usage: { prompt_tokens: 900, completion_tokens: 40 } };
    const failure = await clientFor(vi.fn(() => Promise.resolve(jsonResponse(body))))
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderSafetyCheckError);
    expect((failure as ProviderSafetyCheckError).usage).toEqual({ input_tokens: 900, output_tokens: 40 });
  });

  it("leaves usage undefined when the provider reports none", async () => {
    const failure = await clientFor(vi.fn(() => Promise.resolve(jsonResponse({ pending_safety_checks: CHECKS }))))
      .messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect((failure as ProviderSafetyCheckError).usage).toBeUndefined();
  });
});
