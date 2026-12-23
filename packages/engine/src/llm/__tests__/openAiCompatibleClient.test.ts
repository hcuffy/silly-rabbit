import { describe, expect, it, vi } from "vitest";
import { createOpenAiCompatibleClient } from "../openAiCompatibleClient.js";
import { ProviderRequestError } from "../providerErrors.js";

const SECRET_KEY = "sk-test-redaction-fixture";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const TOOL = { name: "submit_verdict", description: "d", input_schema: { type: "object" as const, properties: { verdict: { type: "string" } } } };

describe("createOpenAiCompatibleClient", () => {
  it("translates a forced tool call into the Anthropic-shaped response", async () => {
    const fetchImplementation = vi.fn(() =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { content: null, tool_calls: [{ function: { name: "submit_verdict", arguments: '{"verdict":"ok"}' } }] } }],
          usage: { prompt_tokens: 12, completion_tokens: 4 },
        }),
      ),
    );
    const client = createOpenAiCompatibleClient({
      providerId: "openai",
      baseUrl: "https://api.example.test/v1/",
      apiKey: SECRET_KEY,
      fetchImplementation,
    });

    const response = await client.messages.create({
      model: "gpt-5-mini",
      max_tokens: 256,
      tools: [TOOL],
      tool_choice: { type: "tool", name: "submit_verdict" },
      messages: [{ role: "user", content: "hello" }],
    });

    expect(response.content).toEqual([{ type: "tool_use", name: "submit_verdict", input: { verdict: "ok" } }]);
    expect(response.usage).toEqual({ input_tokens: 12, output_tokens: 4 });
    const [url, init] = fetchImplementation.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/v1/chat/completions");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.tool_choice).toEqual({ type: "function", function: { name: "submit_verdict" } });
    expect(body.max_completion_tokens).toBeGreaterThanOrEqual(4096);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET_KEY}`);
  });

  it("sends image blocks as data URLs", async () => {
    const fetchImplementation = vi.fn(() =>
      Promise.resolve(jsonResponse({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })),
    );
    const client = createOpenAiCompatibleClient({ providerId: "xai", baseUrl: "https://x.test", apiKey: SECRET_KEY, fetchImplementation });
    await client.messages.create({
      model: "grok-4",
      max_tokens: 10,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
          ],
        },
      ],
    });
    const init = (fetchImplementation.mock.calls[0] as unknown as [string, RequestInit])[1];
    const body = JSON.parse(init.body as string) as { messages: Array<{ content: Array<Record<string, unknown>> }> };
    expect(body.messages[0]?.content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
  });

  it("never leaks the api key in a failure message", async () => {
    const fetchImplementation = vi.fn(() => Promise.resolve(jsonResponse({ error: { message: `Incorrect API key provided: ${SECRET_KEY}` } }, 401)));
    const client = createOpenAiCompatibleClient({ providerId: "openai", baseUrl: "https://x.test", apiKey: SECRET_KEY, fetchImplementation });

    const failure = await client.messages
      .create({ model: "gpt-5-mini", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderRequestError);
    expect((failure as Error).message).toContain("HTTP 401");
    expect((failure as Error).message).not.toContain(SECRET_KEY);
  });

  it("never leaks the api key when the network call itself throws", async () => {
    const fetchImplementation = vi.fn(() => Promise.reject(new Error(`connect failed for token ${SECRET_KEY}`)));
    const client = createOpenAiCompatibleClient({ providerId: "openai", baseUrl: "https://x.test", apiKey: SECRET_KEY, fetchImplementation });
    const failure = await client.messages
      .create({ model: "gpt-5-mini", max_tokens: 10, messages: [{ role: "user", content: "x" }] })
      .catch((error: unknown) => error);
    expect((failure as Error).message).not.toContain(SECRET_KEY);
  });

  it("rejects a response that does not match the expected shape", async () => {
    const fetchImplementation = vi.fn(() => Promise.resolve(jsonResponse({ unexpected: true })));
    const client = createOpenAiCompatibleClient({ providerId: "openai", baseUrl: "https://x.test", apiKey: SECRET_KEY, fetchImplementation });
    await expect(client.messages.create({ model: "gpt-5-mini", max_tokens: 10, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(
      /expected chat completion shape/,
    );
  });

  it("surfaces unparseable tool arguments as an undefined input instead of throwing", async () => {
    const fetchImplementation = vi.fn(() =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { tool_calls: [{ function: { name: "submit_verdict", arguments: "{not json" } }] } }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      ),
    );
    const client = createOpenAiCompatibleClient({ providerId: "openai", baseUrl: "https://x.test", apiKey: SECRET_KEY, fetchImplementation });
    const response = await client.messages.create({ model: "gpt-5-mini", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(response.content[0]?.input).toBeUndefined();
  });
});
