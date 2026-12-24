import type { ProviderId } from "@silly-rabbit/shared";
import { z } from "zod";
import type { AnthropicMediaContentBlock, AnthropicMediaLike, AnthropicMessageResponse } from "../judge.js";
import { parseJsonSafely } from "./parseJsonSafely.js";
import { ProviderRequestError, ProviderSafetyCheckError, type ProviderTokenUsage } from "./providerErrors.js";
import { extractPendingSafetyChecks } from "./providerSafetyChecks.js";
import { redactSecrets } from "./secretRedaction.js";

export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const MINIMUM_COMPLETION_TOKENS = 4096;

export interface OpenAiCompatibleOptions {
  providerId: Extract<ProviderId, "openai" | "xai">;
  baseUrl: string;
  apiKey: string;
  fetchImplementation?: typeof fetch;
  timeoutMs?: number;
}

type CreateParameters = Parameters<AnthropicMediaLike["messages"]["create"]>[0];

const ChatCompletionResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(z.object({ function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
        }),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }),
});

const UsageEnvelopeSchema = z.object({ usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }) });

function extractBilledUsage(rawBody: unknown): ProviderTokenUsage | undefined {
  const parsed = UsageEnvelopeSchema.safeParse(rawBody);
  return parsed.success ? { input_tokens: parsed.data.usage.prompt_tokens, output_tokens: parsed.data.usage.completion_tokens } : undefined;
}

const ErrorBodySchema = z.object({ error: z.object({ message: z.string() }).optional() });

function toContent(content: string | AnthropicMediaContentBlock[]): string | Array<Record<string, unknown>> {
  if (typeof content === "string") {
    return content;
  }
  return content.map((block) => {
    switch (block.type) {
      case "text":
        return { type: "text", text: block.text };
      case "image":
        return { type: "image_url", image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } };
      case "video":
        return { type: "video_url", video_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } };
    }
  });
}

function buildRequestBody(parameters: CreateParameters): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: parameters.model,
    max_completion_tokens: Math.max(parameters.max_tokens, MINIMUM_COMPLETION_TOKENS),
    messages: parameters.messages.map((message) => ({ role: message.role, content: toContent(message.content) })),
  };
  if (parameters.tools) {
    body.tools = parameters.tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
    }));
  }
  if (parameters.tool_choice) {
    body.tool_choice = { type: "function", function: { name: parameters.tool_choice.name } };
  }
  if (parameters.acknowledgedSafetyChecks && parameters.acknowledgedSafetyChecks.length > 0) {
    body.acknowledged_safety_checks = parameters.acknowledgedSafetyChecks.map((check) => ({ id: check.id }));
  }
  return body;
}

function toAnthropicResponse(raw: z.infer<typeof ChatCompletionResponseSchema>): AnthropicMessageResponse {
  const message = raw.choices[0]?.message;
  const content: AnthropicMessageResponse["content"] = [];
  for (const toolCall of message?.tool_calls ?? []) {
    content.push({ type: "tool_use", name: toolCall.function.name, input: parseJsonSafely(toolCall.function.arguments) });
  }
  if (message?.content) {
    content.push({ type: "text", text: message.content });
  }
  return { content, usage: { input_tokens: raw.usage.prompt_tokens, output_tokens: raw.usage.completion_tokens } };
}

async function describeFailure(response: Response, secrets: readonly string[]): Promise<string> {
  const parsed = ErrorBodySchema.safeParse(await response.json().catch(() => undefined));
  const detail = parsed.success && parsed.data.error ? `: ${parsed.data.error.message}` : "";
  return redactSecrets(`request failed with HTTP ${response.status}${detail}`, secrets);
}

export function createOpenAiCompatibleClient(options: OpenAiCompatibleOptions): AnthropicMediaLike {
  const { providerId, baseUrl, apiKey } = options;
  const send = options.fetchImplementation ?? fetch;
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

  return {
    messages: {
      create: async (parameters) => {
        const response = await send(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(buildRequestBody(parameters)),
          signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
        }).catch((error: unknown) => {
          throw new ProviderRequestError(providerId, redactSecrets(error instanceof Error ? error.message : String(error), [apiKey]));
        });
        if (!response.ok) {
          throw new ProviderRequestError(providerId, await describeFailure(response, [apiKey]), response.status);
        }
        const rawBody: unknown = await response.json().catch(() => undefined);
        const safetyChecks = extractPendingSafetyChecks(rawBody);
        if (safetyChecks.length > 0) {
          throw new ProviderSafetyCheckError(providerId, parameters.model, { checks: safetyChecks, usage: extractBilledUsage(rawBody) });
        }
        const parsed = ChatCompletionResponseSchema.safeParse(rawBody);
        if (!parsed.success) {
          throw new ProviderRequestError(providerId, "response did not match the expected chat completion shape");
        }
        return toAnthropicResponse(parsed.data);
      },
    },
  };
}
