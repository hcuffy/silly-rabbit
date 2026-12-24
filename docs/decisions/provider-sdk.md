# Provider SDK choice: Vercel AI SDK vs thin clients (HEN-162)

Status: **proposed, pending Henry's sign-off.** The proof script has not been run against live providers (see "Not verified").

## Decision

Use **thin clients**: the official `@anthropic-ai/sdk` for the `anthropic` driver, and plain OpenAI Chat Completions requests for the `openai` and `openai-compatible` drivers (the official `openai` package or `fetch`, to be settled in HEN-164). Do not depend on the Vercel AI SDK (`ai`).

## Why

1. **One call shape.** The `providers` package needs a single operation: `resolveTarget` returns a Zod-validated `{ role, name, scope?, action, value? }`. Three small drivers cover it. The AI SDK's main value (agents, streaming UI, tool loops, many providers) is mostly unused here.
2. **Existing code already uses the thin pattern.** `packages/engine/src/judge.ts` calls `@anthropic-ai/sdk` tool-use behind the `AnthropicLike` interface. The Anthropic driver is a move, not a rewrite.
3. **Cost safety needs per-call usage with no silent default.** HEN-159 and HEN-164 require "unknown price or missing usage stops the run". With thin clients each driver reads the raw provider `usage` block and fails if it is absent (the proof script does this). The AI SDK also exposes `usage` (documented), but it normalizes across providers, and that hides endpoints that omit it.
4. **Upgrade churn.** `ai` stable majors landed on 2025-07-31 (v5), 2025-12-22 (v6) and 2026-06-25 (v7): about 5 to 6 months apart, though v4 to v5 took about 8 (stable-release dates from the npm registry). Official migration guides: 94 KB / 39 sections (5.0), 26 KB / 22 sections (6.0), 66 KB / 21 sections (7.0). A tool whose users pin their own provider keys should not inherit a major migration twice a year.
5. **Install size.** Registry `dist.unpackedSize` on 2026-12-09: `ai` 8.8 MB plus `@ai-sdk/anthropic` 2.8 MB, `@ai-sdk/openai` 4.2 MB, `@ai-sdk/openai-compatible` 0.5 MB. The thin path adds `@anthropic-ai/sdk` (already a dependency) and, optionally, `openai` (24.8 MB unpacked). Size is not a strong argument either way.

## What the AI SDK would have given us (the case against this decision)

- Structured output with a Zod schema through one API: `generateText` with `Output.object({ schema })`. Errors carry `usage` (`NoObjectGeneratedError`).
- Image parts in prompts, normalized across providers.
- `createOpenAICompatible` for Ollama, OpenRouter, vLLM and Gemini's OpenAI endpoint.
- Apache-2.0 licence (same as the thin clients). Zod peer range `^3.25.76 || ^4.1.8`, compatible with this repo's `zod ^4.4.3`.

Limits found in the AI SDK docs that remove some of that advantage:

- `createOpenAICompatible` requires `supportsStructuredOutputs: true` to be set manually per endpoint. Multimodal input is described as "provider-dependent". `includeUsage` is a streaming setting (default off).
- The OpenAI-compatible endpoints are where the real variance lives (does the endpoint honour `json_schema`, does it return `usage`). The SDK does not remove that variance. A thin driver has to handle it too.

## Questions from the issue

| Question                                                             | Answer                                                                                                                                                               | Evidence                                                                  |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Structured output with Zod for Anthropic, OpenAI, OpenAI-compatible? | AI SDK: yes through `Output.object`, with the per-endpoint caveat above. Thin: yes, Anthropic via forced tool-use, OpenAI-shaped via `response_format: json_schema`. | AI SDK structured-data and openai-compatible docs; proof script (not run) |
| Token usage per call?                                                | Both expose it. Thin clients make a missing block an explicit error.                                                                                                 | AI SDK generating-text docs (`usage`); proof script                       |
| Image input later?                                                   | AI SDK documents image parts. Thin: Anthropic and OpenAI both accept image content in messages (not re-verified this spike).                                         | AI SDK prompts docs                                                       |
| Licence, size, breakage?                                             | All Apache-2.0. Sizes and major cadence above.                                                                                                                       | npm registry, 2026-12-09                                                  |
| Versus thin clients on `@anthropic-ai/sdk` and `openai`?             | Thin clients recommended, reasons above.                                                                                                                             | n/a                                                                       |

## Not verified (decide with this in mind)

- **The proof script was not run.** It needs API keys and models for each kind. It typechecks under an ad hoc `tsc --noEmit` run only, because `packages/engine/tsconfig.json` includes `src` alone and eslint ignores `scripts/`. Run it with `ANTHROPIC_API_KEY`, `PROOF_ANTHROPIC_MODEL`, `OPENAI_API_KEY`, `PROOF_OPENAI_MODEL`, `PROOF_COMPATIBLE_BASE_URL`, `PROOF_COMPATIBLE_API_KEY`, `PROOF_COMPATIBLE_MODEL`. The issue's acceptance criterion for the script is therefore **not met yet**.
- Whether Ollama, OpenRouter or Gemini's OpenAI endpoint honour `response_format: json_schema` and return `usage`. Not tested. If an endpoint does not, the fallback is `json_object` mode plus Zod validation, with a bounded retry.
- Anthropic structured output through the AI SDK, and the deprecation status of `generateObject` in v7. Search results were inconsistent and one source was secondary, so I make no claim.
- The repo pins `@anthropic-ai/sdk ^0.105.0`. The registry latest on 2026-12-09 is 1.19.0, so a caret range will not pick it up. Whether to move to 1.x is a separate decision, not covered here.
- Whether Anthropic's `input_schema` and OpenAI strict mode accept the `$schema` key; the script strips it before sending, untested live. `strict: true` may also be rejected by some OpenAI-compatible endpoints.
- The proof script uses `fetch` for the two OpenAI-shaped kinds, so it does not exercise the official `openai` package.

## Sources (accessed 2026-12-09)

- npm registry, via `npm view`: `ai` 7.1.4, `@ai-sdk/anthropic` 4.0.119, `@ai-sdk/openai` 4.0.133, `@ai-sdk/openai-compatible` 3.0.103, `@anthropic-ai/sdk` 1.19.0, `openai` 7.71.0, `zod` 4.6.7.
- [AI SDK: Generating Structured Data](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)
- [AI SDK: OpenAI Compatible Providers](https://ai-sdk.dev/providers/openai-compatible-providers)
- [AI SDK: Generating Text](https://ai-sdk.dev/docs/ai-sdk-core/generating-text)
- [AI SDK: Prompts](https://ai-sdk.dev/docs/ai-sdk-core/prompts)
- Migration guides: [5.0](https://ai-sdk.dev/docs/migration-guides/migration-guide-5-0), [6.0](https://ai-sdk.dev/docs/migration-guides/migration-guide-6-0), [7.0](https://ai-sdk.dev/docs/migration-guides/migration-guide-7-0)

## Proof script

`packages/engine/scripts/providerSdkProof.ts`. Resolves `role` + `name` for "add the Blue Mug to the cart" from a fixed snapshot through the three driver kinds and prints usage per call.
