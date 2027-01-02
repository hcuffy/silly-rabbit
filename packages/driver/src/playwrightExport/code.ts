import { redactUrlCredentials } from "@silly-rabbit/shared";
import type { SpecSource } from "./types.js";

const ENVIRONMENT_PLACEHOLDER = /\{\{ env\.(\w+) \}\}/;
const USERINFO_PATTERN = /^([a-z][a-z\d+.-]*:\/\/)[^/?#]*@/i;
const ORIGIN_BOUNDARY_PATTERN = /^(?:$|[/?#])/;

const REQUIRE_ENVIRONMENT_HELPER = `function requireEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error(\`set the \${name} environment variable before running this test\`);
  }
  return value;
}`;

const FIND_RECORDED_HELPER = `async function findRecorded<Candidate extends { count(): Promise<number> }>(...tiers: Candidate[]): Promise<Candidate> {
  const startedAt = performance.now();
  let found: Candidate | undefined;
  await expect
    .poll(
      async () => {
        const trusted = performance.now() - startedAt < 1000 ? tiers.slice(0, 1) : tiers;
        for (const tier of trusted) {
          if ((await tier.count()) > 0) {
            found = tier;
            return true;
          }
        }
        return false;
      },
      { timeout: 10_000, message: "no element matches the recorded target" },
    )
    .toBe(true);
  return found!;
}`;

const OWN_TEXT_SELECTOR_HELPER = `function ownTextSelector(value: string): string {
  const quoted = value
    .replace(/\\s+/g, " ")
    .trim()
    .split("'")
    .map((part) => "'" + part + "'")
    .join(", \\"'\\", ");
  return "xpath=//*[text()[normalize-space()=concat('', " + quoted + ")]]";
}`;

export function environmentValue(name: string): string {
  return `requireEnvironment(${JSON.stringify(name)})`;
}

export function literal(text: string): string {
  const parts = text
    .split(ENVIRONMENT_PLACEHOLDER)
    .map((part, index) => (index % 2 === 1 ? environmentValue(part) : part && JSON.stringify(part)))
    .filter(Boolean);
  return parts.join(" + ") || '""';
}

export function withoutCredentials(url: string): string {
  return redactUrlCredentials(url).replace(USERINFO_PATTERN, "$1");
}

export function isOnOrigin(url: string, origin: string): boolean {
  return url.startsWith(origin) && ORIGIN_BOUNDARY_PATTERN.test(url.slice(origin.length));
}

export function urlExpression(url: string, baseOrigin: string): string {
  const safeUrl = withoutCredentials(url);
  if (!isOnOrigin(safeUrl, baseOrigin)) {
    return literal(safeUrl);
  }
  const path = safeUrl.slice(baseOrigin.length);
  return `resolveUrl(${literal(path.startsWith("/") ? path : `/${path}`)})`;
}

const RECORD_ID_KINDS = ["\\d+", "[0-9a-fA-F]{24}", "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"];
const URL_DELIMITERS = /([/?#=&])/;

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function recordIdPattern(segment: string): string | undefined {
  return RECORD_ID_KINDS.find((kind) => new RegExp(`^${kind}$`).test(segment));
}

export function urlMatcherExpression(url: string, baseOrigin: string): string {
  const safeUrl = withoutCredentials(url);
  if (!URL.canParse(safeUrl) || ENVIRONMENT_PLACEHOLDER.test(safeUrl)) {
    return urlExpression(url, baseOrigin);
  }
  const { origin, pathname, search, hash } = new URL(safeUrl);
  const parts = `${pathname}${search}${hash}`.split(URL_DELIMITERS);
  if (!parts.some((part) => recordIdPattern(part) !== undefined)) {
    return urlExpression(url, baseOrigin);
  }
  const pattern = parts.map((part) => recordIdPattern(part) ?? escapePattern(part)).join("");
  const expectedOrigin = isOnOrigin(safeUrl, baseOrigin) ? 'new URL(resolveUrl("/")).origin' : literal(origin);
  const matches = `new RegExp(${JSON.stringify(`^${pattern}$`)}).test(url.pathname + url.search + url.hash)`;
  return `(url) => url.origin === ${expectedOrigin} && ${matches}`;
}

export function helperBlocks(body: string[], baseOrigin: string, use?: string): string[] {
  const steps = body.join("\n");
  const helpers = [
    ...(steps.includes("findRecorded(") ? [FIND_RECORDED_HELPER] : []),
    ...(steps.includes("ownTextSelector(") ? [OWN_TEXT_SELECTOR_HELPER] : []),
  ];
  const code = [...helpers, steps].join("\n");
  const baseDeclaration = code.includes("resolveUrl(") ? `const baseUrl = process.env.BASE_URL ?? ${literal(baseOrigin)};` : "";
  const blocks: string[] = [];
  if (`${code}${baseDeclaration}${use ?? ""}`.includes("requireEnvironment(")) {
    blocks.push(REQUIRE_ENVIRONMENT_HELPER);
  }
  if (baseDeclaration) {
    blocks.push(`${baseDeclaration}\nconst resolveUrl = (path: string): string => new URL(path, baseUrl).href;`);
  }
  return [...blocks, ...helpers, ...(use === undefined ? [] : [use])];
}

export function renderSpec(source: SpecSource): string {
  const { title, baseOrigin, fixtures, body, use, declarations = [] } = source;
  const helpers = helperBlocks(body, baseOrigin, use);
  const imports = [...helpers, ...body].join("\n").includes("expect") ? "expect, test" : "test";
  const indented = body.map((line) => `  ${line}`).join("\n");
  const blocks = [`import { ${imports} } from "@playwright/test";`, ...helpers, ...declarations];
  blocks.push(`test(${literal(title)}, async ({ ${fixtures.join(", ")} }) => {\n${indented}\n});`);
  return `${blocks.join("\n\n")}\n`;
}
