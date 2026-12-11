import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

const ResolvedTargetSchema = z.object({
  role: z.string(),
  name: z.string(),
  action: z.enum(["click", "type", "select", "hover"]),
});

type ResolvedTarget = z.infer<typeof ResolvedTargetSchema>;

interface DriverResult {
  target: ResolvedTarget;
  inputTokens: number;
  outputTokens: number;
}

interface DriverRun {
  kind: string;
  run: () => Promise<DriverResult>;
}

const SNAPSHOT = [
  '- heading "Products" [level=1]',
  "- list:",
  '  - listitem: "Blue Mug"',
  '    - button "Add to cart"',
  '  - listitem: "Red Plate"',
  '    - button "Add to cart"',
  '- link "Checkout"',
].join("\n");

const STEP = "add the Blue Mug to the cart";

const PROMPT = [
  "Resolve the test step to one element in the accessibility snapshot.",
  `Step: ${STEP}`,
  "Snapshot:",
  SNAPSHOT,
  "Answer with the role and accessible name of the element and the action to perform.",
].join("\n\n");

const { $schema: _ignoredSchemaKey, ...JSON_SCHEMA } = z.toJSONSchema(ResolvedTargetSchema);

function requireEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`missing environment variable ${name}`);
  }
  return value;
}

async function runAnthropic(): Promise<DriverResult> {
  const client = new Anthropic({ apiKey: requireEnvironment("ANTHROPIC_API_KEY") });
  const response = await client.messages.create({
    model: requireEnvironment("PROOF_ANTHROPIC_MODEL"),
    max_tokens: 512,
    tools: [{ name: "resolve_target", description: "Return the resolved target.", input_schema: { ...JSON_SCHEMA, type: "object" as const } }],
    tool_choice: { type: "tool", name: "resolve_target" },
    messages: [{ role: "user", content: PROMPT }],
  });
  const toolUse = response.content.find((block) => block.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("anthropic: no tool_use block returned");
  }
  return {
    target: ResolvedTargetSchema.parse(toolUse.input),
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}

interface ChatCompletionResponse {
  choices: Array<{ message: { content: string | null } }>;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

interface ChatCompletionOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  responseFormat: unknown;
}

async function postChatCompletion(options: ChatCompletionOptions): Promise<DriverResult> {
  const { baseUrl, apiKey, model, responseFormat } = options;
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: [{ role: "user", content: PROMPT }], response_format: responseFormat }),
  });
  if (!response.ok) {
    throw new Error(`chat completion failed: HTTP ${response.status} ${await response.text()}`);
  }
  const body = (await response.json()) as ChatCompletionResponse;
  const content = body.choices[0]?.message.content;
  if (!content) {
    throw new Error("chat completion returned no content");
  }
  if (!body.usage) {
    throw new Error("chat completion returned no usage block");
  }
  return {
    target: ResolvedTargetSchema.parse(JSON.parse(content)),
    inputTokens: body.usage.prompt_tokens,
    outputTokens: body.usage.completion_tokens,
  };
}

function runOpenAi(): Promise<DriverResult> {
  return postChatCompletion({
    baseUrl: "https://api.openai.com/v1",
    apiKey: requireEnvironment("OPENAI_API_KEY"),
    model: requireEnvironment("PROOF_OPENAI_MODEL"),
    responseFormat: { type: "json_schema", json_schema: { name: "resolve_target", strict: true, schema: JSON_SCHEMA } },
  });
}

function runOpenAiCompatible(): Promise<DriverResult> {
  return postChatCompletion({
    baseUrl: requireEnvironment("PROOF_COMPATIBLE_BASE_URL"),
    apiKey: requireEnvironment("PROOF_COMPATIBLE_API_KEY"),
    model: requireEnvironment("PROOF_COMPATIBLE_MODEL"),
    responseFormat: { type: "json_schema", json_schema: { name: "resolve_target", strict: true, schema: JSON_SCHEMA } },
  });
}

const DRIVERS: DriverRun[] = [
  { kind: "anthropic", run: runAnthropic },
  { kind: "openai", run: runOpenAi },
  { kind: "openai-compatible", run: runOpenAiCompatible },
];

async function main(): Promise<void> {
  let failures = 0;
  for (const driver of DRIVERS) {
    try {
      const result = await driver.run();
      const expected = result.target.role === "button" && result.target.name === "Add to cart";
      console.log(`${driver.kind}: ${JSON.stringify(result)} ${expected ? "PASS" : "RESOLVED-BUT-AMBIGUOUS (scope missing)"}`);
    } catch (error) {
      failures += 1;
      console.error(`${driver.kind}: FAIL ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  process.exitCode = failures === 0 ? 0 : 1;
}

void main();
