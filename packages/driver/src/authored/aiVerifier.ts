import { delimitUntrustedContent, redactReadableSnapshot, UNTRUSTED_CONTENT_NOTICE } from "@silly-rabbit/engine";
import { z } from "zod";
import { createDefaultLlmRuntime } from "../llmRuntime.js";
import { AuthoredTestError } from "./errors.js";
import type { AiAssertionVerifier } from "./types.js";

const VERDICT_TOOL_NAME = "submit_assertion_verdict";
const VERDICT_MAX_TOKENS = 500;
const VerdictSchema = z.object({ passed: z.boolean(), reason: z.string() });

export const MISSING_PROVIDER_MESSAGE =
  "assert.ai needs an AI provider: set ANTHROPIC_API_KEY, OPENAI_API_KEY or XAI_API_KEY, or set CLAUDE_CLI_ENABLED=true";

export function createAiVerifier(environment: NodeJS.ProcessEnv): AiAssertionVerifier {
  return async ({ assertion, url, ariaSnapshot }) => {
    const routed = await createDefaultLlmRuntime(environment).createRouted();
    const selection = routed.router.select({ purpose: "judgment" });
    if (!selection) {
      throw new AuthoredTestError(MISSING_PROVIDER_MESSAGE);
    }
    const page = delimitUntrustedContent(`URL: ${url}\n${redactReadableSnapshot(ariaSnapshot)}`);
    const response = await routed.clientFactory().messages.create({
      model: selection.model,
      max_tokens: VERDICT_MAX_TOKENS,
      tools: [
        {
          name: VERDICT_TOOL_NAME,
          description: "Submit whether the assertion holds on the page.",
          input_schema: {
            type: "object",
            properties: { passed: { type: "boolean" }, reason: { type: "string" } },
            required: ["passed", "reason"],
            additionalProperties: false,
          },
        },
      ],
      tool_choice: { type: "tool", name: VERDICT_TOOL_NAME },
      messages: [{ role: "user", content: `Decide whether this assertion holds: ${assertion}\n\n${UNTRUSTED_CONTENT_NOTICE}\n\n${page}` }],
    });
    const verdict = VerdictSchema.safeParse(response.content.find((block) => block.type === "tool_use")?.input);
    if (!verdict.success) {
      throw new AuthoredTestError("assert.ai got no usable verdict from the AI provider");
    }
    return verdict.data;
  };
}
