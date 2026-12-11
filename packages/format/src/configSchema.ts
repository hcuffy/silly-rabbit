import { z } from "zod";
import { hostMatchesAnyDomainPattern } from "./domainMatching.js";
import { NonEmptyText } from "./stepSchemas.js";

const EnvironmentVariableName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, { error: "expected the NAME of an environment variable, not its value" });
const DomainPattern = z
  .string()
  .regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i, {
    error: "expected a bare domain such as example.com or *.example.com",
  })
  .refine((pattern) => !pattern.startsWith("*.") || pattern.slice(2).includes("."), {
    error: "a wildcard must sit under a registrable domain such as *.example.com, not a top-level domain",
  });
const HttpUrl = z.url({ protocol: /^https?$/ });
const Price = z.number().finite().min(0);

export const PROVIDER_KINDS = ["anthropic", "openai", "openai-compatible"] as const;

const ProviderSchema = z
  .strictObject({
    kind: z.enum(PROVIDER_KINDS),
    apiKeyEnv: EnvironmentVariableName.optional(),
    baseUrl: HttpUrl.optional(),
    tiers: z.strictObject({ fast: NonEmptyText, medium: NonEmptyText }),
    prices: z.record(z.string(), z.strictObject({ input: Price, output: Price })).optional(),
  })
  .superRefine((provider, context) => {
    if (provider.kind === "openai-compatible" && provider.baseUrl === undefined) {
      context.addIssue({ code: "custom", path: ["baseUrl"], message: 'missing required field "baseUrl" for kind openai-compatible' });
    }
    if (provider.kind !== "openai-compatible" && provider.apiKeyEnv === undefined) {
      context.addIssue({ code: "custom", path: ["apiKeyEnv"], message: `missing required field "apiKeyEnv" for kind ${provider.kind}` });
    }
  });

const BudgetSchema = z.strictObject({
  maxUsdPerRun: z.number().finite().positive().optional(),
  maxLlmCalls: z.number().int().positive().optional(),
  maxSteps: z.number().int().positive().optional(),
});

export const ConfigSchema = z
  .strictObject({
    baseUrl: HttpUrl.optional(),
    allowedDomains: z.array(DomainPattern).min(1),
    provider: NonEmptyText.optional(),
    providers: z.record(z.string(), ProviderSchema).optional(),
    budget: BudgetSchema.optional(),
  })
  .superRefine((config, context) => {
    if (config.provider !== undefined && !Object.hasOwn(config.providers ?? {}, config.provider)) {
      context.addIssue({ code: "custom", path: ["provider"], message: `provider "${config.provider}" is not defined under providers` });
    }
    const baseHost = config.baseUrl !== undefined && URL.canParse(config.baseUrl) ? new URL(config.baseUrl).hostname : undefined;
    if (baseHost !== undefined && !hostMatchesAnyDomainPattern(baseHost, config.allowedDomains)) {
      context.addIssue({ code: "custom", path: ["baseUrl"], message: `baseUrl host "${baseHost}" is not covered by allowedDomains` });
    }
  });

export type RabbitConfig = z.infer<typeof ConfigSchema>;
